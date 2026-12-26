package application

import (
	"context"

	"github.com/peers-labs/peers-touch/station/app/subserver/dashboard/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/dashboard/infrastructure"
)

// AuditService owns dashboard audit-log recording and pagination. It is the
// single audit seam used by every handler; identity is supplied by the auth
// wrapper's claims (platform actor PTID as Username).
type AuditService struct {
	auditRepo infrastructure.AuditRepository
}

// NewAuditService constructs an AuditService bound to the audit repository.
func NewAuditService(auditRepo infrastructure.AuditRepository) *AuditService {
	return &AuditService{auditRepo: auditRepo}
}

// GetAuditLogs retrieves audit logs with pagination.
func (s *AuditService) GetAuditLogs(ctx context.Context, page, pageSize int) ([]domain.DashboardAuditLog, int64, error) {
	return s.auditRepo.ListPaginated(ctx, page, pageSize)
}

// RecordAudit persists an audit event. Repository failures are intentionally
// swallowed by the repository boundary so audit writes never break the primary
// mutation path; the repository records the error through its own logging.
func (s *AuditService) RecordAudit(ctx context.Context, adminID uint64, username, action, resource, detail, ip, userAgent string) {
	s.auditRepo.Record(ctx, adminID, username, action, resource, detail, ip, userAgent)
}
