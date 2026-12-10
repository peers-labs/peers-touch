package service

import (
	"context"
	"errors"
	"net/http"
	"strings"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"gorm.io/gorm"
)

// HTTP and model tools read the same bounded original inventory. Reads do not
// acquire the mutation lock or create a second Mobile reminder authority.
func (s *ScheduledJobService) ListScheduledJobs(ctx context.Context, actor string, req *model.ListScheduledJobsRequest) (*model.ListScheduledJobsResponse, error) {
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	return s.listScheduledJobsWithDB(ctx, db, actor, req)
}

func (s *ScheduledJobService) listScheduledJobsWithDB(ctx context.Context, db *gorm.DB, actor string, req *model.ListScheduledJobsRequest) (*model.ListScheduledJobsResponse, error) {
	page, size, err := managementToolPage(int(req.GetPage()), int(req.GetPageSize()))
	if err != nil {
		return nil, err
	}
	query, err := s.scheduledJobsQuery(ctx, db, actor, req.GetAgentId(), req.GetIncludePaused())
	if err != nil {
		return nil, err
	}
	var rows []persistence.ScheduledJob
	if err := query.Order("next_due_at ASC NULLS LAST, created_at DESC, id ASC").
		Offset((page - 1) * size).Limit(size + 1).Find(&rows).Error; err != nil {
		return nil, errcode.New(errcode.AgentInternal, http.StatusInternalServerError, "list scheduled jobs", err)
	}
	response := &model.ListScheduledJobsResponse{}
	if len(rows) > size {
		rows = rows[:size]
		response.NextPage = int32(page + 1)
	}
	for i := range rows {
		response.Jobs = append(response.Jobs, scheduledJobModel(&rows[i]))
	}
	return response, nil
}

func (s *ScheduledJobService) GetScheduledJob(ctx context.Context, actor, id string) (*model.ScheduledJob, error) {
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	row, err := s.readOwnedScheduledJob(ctx, db, actor, id)
	if err != nil {
		return nil, err
	}
	return scheduledJobModel(row), nil
}

func (s *ScheduledJobService) readOwnedScheduledJob(ctx context.Context, db *gorm.DB, actor, id string) (*persistence.ScheduledJob, error) {
	id = strings.TrimSpace(id)
	if !boundedCapabilityIdentity(id) {
		return nil, scheduledJobInvalid("original job identity is required")
	}
	query, err := s.scheduledJobsQuery(ctx, db, actor, "", true)
	if err != nil {
		return nil, err
	}
	var row persistence.ScheduledJob
	if err := query.Where("id = ?", id).First(&row).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, scheduledJobNotFound("scheduled job not found")
		}
		return nil, errcode.New(errcode.AgentInternal, http.StatusInternalServerError, "load scheduled job", err)
	}
	return &row, nil
}

func (s *ScheduledJobService) ListScheduledJobRuns(ctx context.Context, actor string, req *model.ListScheduledJobRunsRequest) (*model.ListScheduledJobRunsResponse, error) {
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	return s.listScheduledJobRunsWithDB(ctx, db, actor, req)
}

func (s *ScheduledJobService) listScheduledJobRunsWithDB(ctx context.Context, db *gorm.DB, actor string, req *model.ListScheduledJobRunsRequest) (*model.ListScheduledJobRunsResponse, error) {
	size := int(req.GetPageSize())
	if size == 0 && req.GetLimit() > 0 {
		size = min(int(req.GetLimit()), scheduledRunsMaxLimit)
	}
	page, size, err := managementToolPage(int(req.GetPage()), size)
	if err != nil {
		return nil, err
	}
	row, err := s.readOwnedScheduledJob(ctx, db, actor, req.GetJobId())
	if err != nil {
		return nil, err
	}
	var rows []persistence.ScheduledJobRun
	// Constrain by original Agent and Conversation as well as Job identity.
	// Concurrent cancellation or owner changes cannot expose another resource.
	query := db.WithContext(ctx).Where("job_id = ? AND agent_id = ? AND conversation_id = ?", row.ID, row.AgentID, row.ConversationID).
		Where("job_id IN (?)", db.Model(&persistence.ScheduledJob{}).Select("id").
			Where("actor_ptid = ? AND agent_id IN (?)", strings.TrimSpace(actor),
				db.Model(&persistence.Agent{}).Select("id").Where("owner_actor_ptid = ?", strings.TrimSpace(actor))))
	if err := query.Order("created_at DESC, id ASC").
		Offset((page - 1) * size).Limit(size + 1).Find(&rows).Error; err != nil {
		return nil, errcode.New(errcode.AgentInternal, http.StatusInternalServerError, "list scheduled job runs", err)
	}
	response := &model.ListScheduledJobRunsResponse{}
	if len(rows) > size {
		rows = rows[:size]
		response.NextPage = int32(page + 1)
	}
	for i := range rows {
		response.Runs = append(response.Runs, scheduledJobRunModel(&rows[i]))
	}
	return response, nil
}
