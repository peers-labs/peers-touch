package service

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"gorm.io/gorm"
)

// PreviewAgentDeletion projects the same owners used by DeleteAgent. The hash
// binds confirmation to membership and revisions, never reset retry progress.
func (s *AgentService) PreviewAgentDeletion(ctx context.Context, actorPTID, agentID string) (*model.PreviewAgentDeletionResponse, error) {
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	var result *model.PreviewAgentDeletionResponse
	err = db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var err error
		result, err = s.previewAgentDeletionTx(ctx, tx, actorPTID, agentID)
		return err
	})
	return result, err
}

func (s *AgentService) previewAgentDeletionTx(ctx context.Context, tx *gorm.DB, actorPTID, agentID string) (*model.PreviewAgentDeletionResponse, error) {
	actorPTID = strings.TrimSpace(actorPTID)
	agent, err := getOwnedAgentWithDB(ctx, tx, actorPTID, agentID)
	if err != nil {
		return nil, err
	}
	if err := rejectBuiltinDeletion(agent); err != nil {
		return nil, err
	}
	result := &model.PreviewAgentDeletionResponse{AgentId: agent.ID}
	result.Removed = append(result.Removed, &model.AgentDeletionImpact{
		Kind: "agent", Id: agent.ID, Name: agent.Name, Revision: uint64(agent.Version),
	})
	var topics []persistence.Conversation
	if err := tx.Where("agent_id = ? AND status <> ?", agent.ID, string(domain.ConversationStatusDeleted)).
		Order("id ASC").Find(&topics).Error; err != nil {
		return nil, err
	}
	ids := make([]string, 0, len(topics))
	for _, row := range topics {
		if row.ActorPTID != actorPTID {
			// Do not disclose another account's Topic or runtime identifiers.
			return nil, errcode.New(errcode.AgentActiveDependency, http.StatusConflict,
				"another actor has conversations depending on Agent", nil)
		}
		ids = append(ids, row.ID)
		result.Removed = append(result.Removed, &model.AgentDeletionImpact{
			Kind: "topic", Id: row.ID, Name: row.Title, Revision: row.Version,
		})
		binding, err := persistence.UnmarshalConversationRuntimeBinding(row.RuntimeBinding)
		if err != nil {
			return nil, err
		}
		if binding == nil {
			continue
		}
		runtimes := make([]*model.ConversationRuntimeBinding, 0, len(binding.GetNativeBindings())+1)
		keys := make([]string, 0, cap(runtimes))
		for _, slot := range binding.GetNativeBindings() {
			projected, err := projectNativeBinding(slot)
			if err != nil {
				return nil, err
			}
			runtimes, keys = append(runtimes, projected), append(keys, slot.GetBindingKey())
		}
		if binding.GetRuntimeKind() == model.RuntimeKind_RUNTIME_KIND_EXTERNAL_AGENT && binding.GetActiveNativeBindingKey() == "" {
			runtimes, keys = append(runtimes, binding), append(keys, "")
		}
		for index, binding := range runtimes {
			result.Removed = append(result.Removed, &model.AgentDeletionImpact{
				Kind: "runtime", Id: binding.GetExternalSessionId(), ConversationId: row.ID,
				Revision: binding.GetExternalSessionEpoch(), Detail: strings.Join([]string{
					binding.GetRuntimeHomeRef(), binding.GetProviderId(), binding.GetModelId(),
					binding.GetRuntimeProfileId(), binding.GetCapabilitySnapshotHash(), binding.GetConfigSnapshotHash(),
				}, ":"),
			})
			key := deletionResetKey(ConversationDeletionTarget{ConversationID: row.ID, ExpectedVersion: row.Version})
			if keys[index] != "" {
				key += ":" + keys[index]
			}
			var command persistence.ExternalRuntimeResetCommand
			err = tx.Where("ptid = ? AND idempotency_key = ?", actorPTID,
				key).
				First(&command).Error
			if err != nil && err != gorm.ErrRecordNotFound {
				return nil, err
			}
			if command.CleanupCompletedAt != nil {
				result.CleanedSessionIds = append(result.CleanedSessionIds, binding.GetExternalSessionId())
			} else {
				result.PendingSessionIds = append(result.PendingSessionIds, binding.GetExternalSessionId())
			}
		}
	}
	// These predicates are the existing turn, queue and evaluation deletion
	// rules. Their concrete rows explain the same rejection to the caller.
	if len(ids) > 0 {
		var turns []persistence.AgentTurn
		if err := tx.Where("conversation_id IN ? AND status IN ?", ids,
			[]string{string(domain.TurnStatusRunning), string(domain.TurnStatusWaitingLocalTool)}).
			Order("id ASC").Find(&turns).Error; err != nil {
			return nil, err
		}
		for _, row := range turns {
			result.Blockers = append(result.Blockers, &model.AgentDeletionImpact{
				Kind: "turn", Id: row.ID, ConversationId: row.ConversationID, Detail: row.Status,
			})
		}
		var queued []persistence.TurnQueueEntry
		if err := tx.Where("conversation_id IN ? AND status = ?", ids, queueStatusPending).
			Order("id ASC").Find(&queued).Error; err != nil {
			return nil, err
		}
		for _, row := range queued {
			result.Blockers = append(result.Blockers, &model.AgentDeletionImpact{
				Kind: "queue", Id: row.ID, ConversationId: row.ConversationID, Detail: row.Status,
			})
		}
	}
	var evaluations []persistence.EvaluationRun
	if err := tx.Where("ptid = ? AND target_agent_id = ? AND deleted_at IS NULL AND status IN ?",
		actorPTID, agent.ID, agentDeletionEvaluationStatuses()).Order("run_id ASC").Find(&evaluations).Error; err != nil {
		return nil, err
	}
	for _, row := range evaluations {
		result.Blockers = append(result.Blockers, &model.AgentDeletionImpact{
			Kind: "evaluation", Id: row.RunID, Detail: fmt.Sprint(row.Status),
		})
	}
	var capabilities []persistence.AgentCapabilityBinding
	if err := tx.Where("agent_id = ? AND ptid = ? AND tombstoned_at IS NULL", agent.ID, actorPTID).
		Order("binding_id ASC").Find(&capabilities).Error; err != nil {
		return nil, err
	}
	for _, row := range capabilities {
		result.Removed = append(result.Removed, &model.AgentDeletionImpact{
			Kind: "capability", Id: row.BindingID, Name: row.CapabilityID, Revision: row.Revision,
			Detail: row.CapabilityVersion,
		})
	}
	var knowledge []persistence.AgentKnowledgeBinding
	if err := tx.Where("agent_id = ?", agent.ID).Order("id ASC").Find(&knowledge).Error; err != nil {
		return nil, err
	}
	for _, row := range knowledge {
		result.Removed = append(result.Removed, &model.AgentDeletionImpact{
			Kind: "knowledge", Id: row.ID, Name: row.ResourceID,
		})
	}
	var workspaces []persistence.AgentWorkspace
	if err := tx.Where("agent_id = ?", agent.ID).Order("id ASC").Find(&workspaces).Error; err != nil {
		return nil, err
	}
	for _, row := range workspaces {
		result.Removed = append(result.Removed, &model.AgentDeletionImpact{
			Kind: "workspace_record", Id: row.ID, Name: row.Name,
		})
		var files []persistence.AgentWorkspaceFile
		if err := tx.Where("workspace_id = ?", row.ID).Order("id ASC").Find(&files).Error; err != nil {
			return nil, err
		}
		for _, file := range files {
			result.Removed = append(result.Removed, &model.AgentDeletionImpact{
				Kind: "file_record", Id: file.ID, Name: file.Path, Detail: file.SHA256,
			})
		}
	}
	var artifacts []persistence.LogicalArtifact
	if err := tx.Where("agent_id = ? AND actor_ptid = ?", agent.ID, actorPTID).
		Order("id ASC").Find(&artifacts).Error; err != nil {
		return nil, err
	}
	for _, artifact := range artifacts {
		var versions []persistence.ArtifactVersion
		if err := tx.Where("artifact_id = ?", artifact.ID).Order("seq ASC").Find(&versions).Error; err != nil {
			return nil, err
		}
		for _, version := range versions {
			result.Retained = append(result.Retained, &model.AgentDeletionImpact{
				Kind: "version", Id: version.ID, Name: artifact.Name, ConversationId: artifact.ConversationID,
				Revision: uint64(version.Seq), Detail: version.SHA256,
			})
		}
	}
	// User directories are not inferred from sync records. No OS deletion is
	// performed by this owner; only managed private external runtime homes close.
	result.Retained = append(result.Retained, &model.AgentDeletionImpact{Kind: "user_files"})
	payload, err := json.Marshal(struct {
		Actor                       string
		Agent                       string
		Blockers, Removed, Retained []*model.AgentDeletionImpact
	}{actorPTID, agent.ID, result.Blockers, result.Removed, result.Retained})
	if err != nil {
		return nil, err
	}
	hash := sha256.Sum256(payload)
	result.ScopeHash = hex.EncodeToString(hash[:])
	return result, nil
}

func agentDeletionEvaluationStatuses() []int32 {
	return []int32{
		int32(model.EvaluationRunStatus_EVALUATION_RUN_STATUS_DRAFT),
		int32(model.EvaluationRunStatus_EVALUATION_RUN_STATUS_PENDING),
		int32(model.EvaluationRunStatus_EVALUATION_RUN_STATUS_RUNNING),
		int32(model.EvaluationRunStatus_EVALUATION_RUN_STATUS_CANCEL_INTENT_COMMITTED),
		int32(model.EvaluationRunStatus_EVALUATION_RUN_STATUS_CANCELLING),
	}
}
