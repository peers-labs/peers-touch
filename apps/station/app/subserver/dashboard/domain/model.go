// Package domain contains the core domain models (aggregate roots) for the
// dashboard SubServer. These models are persistence-aware via GORM tags but
// carry no business logic themselves — that lives in the application layer.
//
// Change History:
//   - 2026-04-10: Initial implementation — DashboardAdmin, DashboardSession,
//     DashboardAuditLog aggregate roots with complete GORM mapping.
//   - 2026-04-10: Refactored from flat package to DDD domain layer.
package domain

import (
	"time"
)

// ---------------------------------------------------------------------------
// Admin roles
// ---------------------------------------------------------------------------

// AdminRole enumerates the dashboard claim roles accepted by the
// control-plane endpoint gates. Platform actor auth currently maps every
// approved owner to AdminRoleSuper; the AdminRoleAdmin value remains part of
// the claim vocabulary for read-only operator grants.
type AdminRole string

const (
	AdminRoleSuper AdminRole = "super"
	AdminRoleAdmin AdminRole = "admin"
)

// ---------------------------------------------------------------------------
// DashboardAuditLog records all operator operations for security auditing.
// ---------------------------------------------------------------------------

type DashboardAuditLog struct {
	ID        uint64    `json:"id" gorm:"primaryKey;autoIncrement"`
	AdminID   uint64    `json:"admin_id" gorm:"index;not null"`
	Username  string    `json:"username" gorm:"size:100;not null"`
	Action    string    `json:"action" gorm:"size:100;not null;index"`
	Resource  string    `json:"resource" gorm:"size:100"`
	Detail    string    `json:"detail" gorm:"type:text"`
	IPAddress string    `json:"ip_address" gorm:"size:50"`
	UserAgent string    `json:"user_agent" gorm:"size:500"`
	CreatedAt time.Time `json:"created_at" gorm:"not null;index"`
}

func (DashboardAuditLog) TableName() string {
	return "dashboard_audit_logs"
}
