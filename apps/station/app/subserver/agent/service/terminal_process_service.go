package service

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

func (s *TerminalSessionService) SetTurnAdmissionService(admission *TurnAdmissionService) {
	s.admission = admission
	admission.terminalSessions = s
}

// registerProcessStartTx runs in the original terminal receipt transaction.
// The accepted result stays immutable; lifecycle observations update only its
// original TerminalSession resource.
func (s *TerminalSessionService) registerProcessStartTx(
	tx *gorm.DB, call *persistence.ToolCall, receipt *model.ClientCapabilityReceipt, now time.Time,
) error {
	var result struct {
		OK       bool   `json:"ok"`
		ToolName string `json:"toolName"`
		CallID   string `json:"callId"`
		Output   struct {
			Identity json.RawMessage `json:"process_identity"`
			Status   string          `json:"status"`
			PID      uint32          `json:"pid"`
		} `json:"output"`
	}
	if json.Unmarshal(receipt.GetBoundedResult(), &result) != nil || !result.OK ||
		result.ToolName != call.ToolName || result.CallID != call.ToolCallID ||
		result.Output.Status != terminalStatusRunning || result.Output.PID == 0 {
		return invalidToolRequest("background start receipt requires original running process facts")
	}
	identity := &model.TerminalProcessIdentity{}
	if protojson.Unmarshal(result.Output.Identity, identity) != nil {
		return invalidToolRequest("background start receipt identity is invalid")
	}
	var outbox persistence.ToolDispatchOutbox
	if err := tx.Where("tool_call_id = ? AND dispatch_sequence = ?", call.ToolCallID,
		call.DispatchSequence).First(&outbox).Error; err != nil {
		return internalToolError("load original process dispatch", err)
	}
	var request model.ClientCapabilityRequest
	if err := proto.Unmarshal(outbox.Envelope, &request); err != nil {
		return internalToolError("decode original process dispatch", err)
	}
	if !terminalSessionIDPattern.MatchString(identity.GetSessionId()) ||
		identity.GetExecutionId() == "" || len(identity.GetExecutionId()) > 64 ||
		identity.GetWorkerGeneration() == "" || len(identity.GetWorkerGeneration()) > 64 ||
		identity.GetConversationId() != call.ConversationID ||
		identity.GetTurnId() != call.TurnID || identity.GetAttemptId() != call.AttemptID ||
		identity.GetToolCallId() != call.ToolCallID || identity.GetRequestId() != request.GetRequestId() ||
		identity.GetDeviceId() != call.TargetDeviceID ||
		identity.GetCapabilitySessionId() != call.CapabilitySessionID ||
		identity.GetCapabilityLeaseRevision() != call.CapabilityLeaseRevision ||
		identity.GetFencingToken() != call.FencingToken ||
		identity.GetDispatchSequence() != call.DispatchSequence || len(request.GetResourceRefs()) != 1 ||
		identity.GetResourceRef() != request.GetResourceRefs()[0].GetResourceRef() {
		return unauthorizedToolRequest("process start must bind its original receipt, dispatch and resource")
	}
	encoded, err := proto.MarshalOptions{Deterministic: true}.Marshal(identity)
	if err != nil {
		return internalToolError("encode original process identity", err)
	}
	var existing persistence.TerminalSession
	err = tx.Where("id = ?", identity.GetSessionId()).First(&existing).Error
	if err == nil {
		if existing.ActorPTID != call.ActorID || existing.ProcessStartResultID != receipt.GetResultId() ||
			string(existing.ProcessIdentity) != string(encoded) {
			return invalidToolState("process resource already belongs to another execution")
		}
		return nil
	}
	if !errors.Is(err, gorm.ErrRecordNotFound) {
		return internalToolError("load process resource", err)
	}
	var args struct {
		Command string   `json:"command"`
		Args    []string `json:"args"`
	}
	if err := json.Unmarshal(call.BoundedArguments, &args); err != nil {
		return invalidToolRequest("process command arguments are invalid")
	}
	argsJSON, err := json.Marshal(args.Args)
	if err != nil {
		return internalToolError("encode process command arguments", err)
	}
	row := &persistence.TerminalSession{
		ID: identity.GetSessionId(), ConversationID: call.ConversationID,
		TurnID: call.TurnID, DeviceID: call.TargetDeviceID, ActorPTID: call.ActorID,
		Command: args.Command, ArgsJSON: string(argsJSON), PID: result.Output.PID,
		Status: terminalStatusRunning, ExecutionTarget: terminalTargetDesktop,
		ProcessIdentity: encoded, ProcessStartResultID: receipt.GetResultId(),
		ProcessDeadline: call.ExecutionDeadline, NotificationDisposition: "pending",
		CreatedAt: now, UpdatedAt: now,
	}
	return tx.Create(row).Error
}

// ObserveProcesses is invoked only after the original signed capability pull
// is accepted. It locks producing Turn -> lease -> resource and only tries the
// Conversation lock, so FIFO promotion never waits on a lock held against it.
func (s *TerminalSessionService) ObserveProcesses(
	ctx context.Context, actorID, deviceID, sessionID string,
	observations []*model.TerminalProcessObservation,
) ([]*model.TerminalProcessControl, error) {
	if len(observations) > 16 {
		return nil, invalidToolRequest("process observation batch exceeds its bound")
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	controls := make([]*model.TerminalProcessControl, 0, len(observations))
	for _, observation := range observations {
		identity := observation.GetIdentity()
		if identity == nil || identity.GetDeviceId() != deviceID ||
			identity.GetCapabilitySessionId() != sessionID || observation.GetSequence() == 0 {
			return nil, unauthorizedToolRequest("process observation must bind the authenticated device/session")
		}
		var control *model.TerminalProcessControl
		err := db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
			var row persistence.TerminalSession
			if err := tx.Where("id = ? AND actor_ptid = ?", identity.GetSessionId(), actorID).
				First(&row).Error; err != nil {
				if errors.Is(err, gorm.ErrRecordNotFound) {
					// The worker may pull before its start receipt is delivered.
					control = &model.TerminalProcessControl{Identity: identity, NotificationDisposition: "pending"}
					return nil
				}
				return err
			}
			origin, err := lockProcessOriginTx(tx, row.TurnID, row.ConversationID)
			if err != nil {
				return err
			}
			// Dispatch locks lease before resource. Use that same order here;
			// a stop dispatch must never wait on a resource holding its lease.
			_, leaseErr := loadActiveCapabilityLeaseTx(tx, actorID, sessionID, s.now())
			if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
				Where("id = ?", row.ID).First(&row).Error; err != nil {
				return err
			}
			var original model.TerminalProcessIdentity
			if proto.Unmarshal(row.ProcessIdentity, &original) != nil || !proto.Equal(&original, identity) {
				return unauthorizedToolRequest("process observation identity differs from the original start")
			}
			if err := acceptProcessObservation(&row, observation, s.now()); err != nil {
				return err
			}
			if leaseErr != nil {
				row.NotificationDisposition = "suppressed"
			}
			if row.NotificationDisposition == "pending" && (row.NotificationRetryAt == nil ||
				!row.NotificationRetryAt.After(s.now())) {
				conversation, err := tryProcessConversationTx(tx, actorID, row.ConversationID)
				if err != nil {
					return err
				}
				if conversation == nil {
					deferProcessNotification(&row, s.now())
				} else if err := s.admitProcessNotificationTx(tx, conversation, origin, &row, s.now()); err != nil {
					return err
				}
			}
			if err := tx.Save(&row).Error; err != nil {
				return err
			}
			control = processControl(&row, identity)
			return nil
		})
		if err != nil {
			return nil, err
		}
		controls = append(controls, control)
	}
	return controls, nil
}

func tryProcessConversationTx(tx *gorm.DB, actorID, conversationID string) (*persistence.Conversation, error) {
	var row persistence.Conversation
	err := tx.Clauses(clause.Locking{Strength: "UPDATE", Options: "SKIP LOCKED"}).
		Where("id = ? AND actor_ptid = ?", conversationID, actorID).First(&row).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		// FIFO promotion holds Conversation before checking its lease. Never
		// wait here while holding that lease; retain facts and retry instead.
		return nil, nil
	}
	return &row, err
}

func lockProcessOriginTx(tx *gorm.DB, turnID, conversationID string) (*persistence.AgentTurn, error) {
	var row persistence.AgentTurn
	err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
		Where("id = ? AND conversation_id = ?", turnID, conversationID).First(&row).Error
	return &row, err
}

func acceptProcessObservation(row *persistence.TerminalSession, observation *model.TerminalProcessObservation, now time.Time) error {
	status := terminalSessionStatusToString(observation.GetStatus())
	if status == "" || observation.GetObservedAt() == nil || observation.GetObservedAt().CheckValid() != nil ||
		observation.GetObservedAt().AsTime().After(now.Add(time.Minute)) ||
		(status == terminalStatusRunning && observation.ExitCode != nil) ||
		(status == terminalStatusUnknown && observation.ExitCode != nil) {
		return invalidToolRequest("process observation lifecycle facts are invalid")
	}
	var previous model.TerminalProcessObservation
	if len(row.ProcessObservation) > 0 {
		if err := proto.Unmarshal(row.ProcessObservation, &previous); err != nil {
			return err
		}
		if observation.GetSequence() < previous.GetSequence() {
			return nil
		}
		if observation.GetSequence() == previous.GetSequence() {
			if !proto.Equal(&previous, observation) {
				return invalidToolState("duplicate process observation changed original facts")
			}
			return nil
		}
		if previous.GetStatus() != model.TerminalSessionStatus_TERMINAL_SESSION_STATUS_RUNNING ||
			observation.GetOutputBytes() < previous.GetOutputBytes() ||
			(previous.GetNotificationSuppressed() && !observation.GetNotificationSuppressed()) {
			return invalidToolState("process observation regressed its original lifecycle")
		}
	}
	encoded, err := proto.MarshalOptions{Deterministic: true}.Marshal(observation)
	if err != nil {
		return err
	}
	row.ProcessObservation = encoded
	row.Status, row.OutputBytes, row.UpdatedAt = status, observation.GetOutputBytes(), now
	if observation.ExitCode != nil {
		row.ExitCode = observation.GetExitCode()
	}
	if status != terminalStatusRunning {
		row.EndedAt = &now
	}
	if observation.GetNotificationSuppressed() || status == terminalStatusKilled || status == terminalStatusUnknown {
		row.NotificationDisposition = "suppressed"
	}
	return nil
}

func processControl(row *persistence.TerminalSession, identity *model.TerminalProcessIdentity) *model.TerminalProcessControl {
	var observation model.TerminalProcessObservation
	_ = proto.Unmarshal(row.ProcessObservation, &observation)
	return &model.TerminalProcessControl{
		Identity: identity, AcceptedSequence: observation.GetSequence(),
		StopRequested: row.NotificationDisposition == "suppressed" && row.Status == terminalStatusRunning,
		Reason:        row.NotificationDisposition, NotificationDisposition: row.NotificationDisposition,
	}
}

// ReconcileProcessNotifications is a bounded substep of the existing FIFO
// worker, also used after Station restart. It skips settled history and
// respects the resource's persisted retry time.
func (s *TerminalSessionService) ReconcileProcessNotifications(ctx context.Context) error {
	db, err := s.getDB(ctx)
	if err != nil {
		return err
	}
	var rows []persistence.TerminalSession
	if err := db.Where("notification_disposition = ? AND notification_retry_at <= ?", "pending", s.now()).
		Order("notification_retry_at ASC").Limit(16).Find(&rows).Error; err != nil {
		return err
	}
	for _, candidate := range rows {
		err := db.Transaction(func(tx *gorm.DB) error {
			origin, err := lockProcessOriginTx(tx, candidate.TurnID, candidate.ConversationID)
			if err != nil {
				return err
			}
			var identity model.TerminalProcessIdentity
			if err := proto.Unmarshal(candidate.ProcessIdentity, &identity); err != nil {
				return err
			}
			// Revocation is reconciled as suppression without taking the
			// resource before a live lease lock.
			_, leaseErr := loadActiveCapabilityLeaseTx(tx, candidate.ActorPTID, identity.GetCapabilitySessionId(), s.now())
			var row persistence.TerminalSession
			if err := tx.Clauses(clause.Locking{Strength: "UPDATE", Options: "SKIP LOCKED"}).
				Where("id = ? AND notification_disposition = ? AND notification_retry_at <= ?",
					candidate.ID, "pending", s.now()).First(&row).Error; err != nil {
				if errors.Is(err, gorm.ErrRecordNotFound) {
					return nil
				}
				return err
			}
			if leaseErr != nil {
				row.NotificationDisposition = "suppressed"
				return tx.Save(&row).Error
			}
			conversation, err := tryProcessConversationTx(tx, candidate.ActorPTID, candidate.ConversationID)
			if err != nil {
				return err
			}
			if conversation == nil {
				deferProcessNotification(&row, s.now())
				return tx.Save(&row).Error
			}
			if err := s.admitProcessNotificationTx(tx, conversation, origin, &row, s.now()); err != nil {
				return err
			}
			return tx.Save(&row).Error
		})
		if err != nil {
			return err
		}
	}
	return nil
}

// suppressProcessStopTx is part of the original dispatch transaction. No
// physical stop can be delivered before this original resource fence commits.
func suppressProcessStopTx(tx *gorm.DB, call *persistence.ToolCall, now time.Time) error {
	if call.ToolName != "local_process_stop" {
		return nil
	}
	var arguments struct {
		SessionID string `json:"session_id"`
	}
	if json.Unmarshal(call.BoundedArguments, &arguments) != nil || arguments.SessionID == "" {
		return invalidToolRequest("process stop requires an original session_id")
	}
	var row persistence.TerminalSession
	if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
		Where("id = ? AND actor_ptid = ? AND conversation_id = ? AND device_id = ?",
			arguments.SessionID, call.ActorID, call.ConversationID, call.TargetDeviceID).First(&row).Error; err != nil {
		return unauthorizedToolRequest("process stop requires the original owned resource")
	}
	var identity model.TerminalProcessIdentity
	if proto.Unmarshal(row.ProcessIdentity, &identity) != nil ||
		identity.GetCapabilitySessionId() != call.CapabilitySessionID {
		return errProcessAuthority
	}
	var refs model.ClientCapabilityRequest
	if proto.Unmarshal(call.ResourceRefs, &refs) != nil || len(refs.GetResourceRefs()) != 1 ||
		refs.GetResourceRefs()[0].GetResourceRef() != identity.GetResourceRef() {
		return errProcessAuthority
	}
	return tx.Model(&row).Updates(map[string]interface{}{
		"notification_disposition": "suppressed", "notification_retry_at": nil, "updated_at": now,
	}).Error
}

// cancelSuppressedProcessTurns consumes resource disposition and invokes the
// original cancellation owner. This is a bounded substep of the FIFO worker,
// not another cancellation or queue state machine.
func (s *TerminalSessionService) cancelSuppressedProcessTurns(ctx context.Context, turns *TurnService) error {
	db, err := s.getDB(ctx)
	if err != nil {
		return err
	}
	var rows []persistence.TerminalSession
	if err := db.Table("agent_terminal_sessions AS resources").Select("resources.*").
		Joins("JOIN agent_turns turns ON turns.id = resources.notification_turn_id").
		Where("resources.notification_disposition = ? AND turns.status IN ?", "suppressed",
			[]string{"running", "waiting_local_tool"}).Limit(16).Find(&rows).Error; err != nil {
		return err
	}
	for _, row := range rows {
		if _, err := turns.RequestCancelTurn(ctx, row.ActorPTID, &model.CancelTurnRequest{TurnId: row.NotificationTurnID}); err != nil {
			return err
		}
	}
	return nil
}

func processOriginEligible(conversation *persistence.Conversation, origin *persistence.AgentTurn) bool {
	return conversation.Status == string(domain.ConversationStatusActive) &&
		origin.Status == string(domain.TurnStatusCompleted) && len(origin.ProcessSource) == 0 &&
		origin.ContextInputAnchored
}
