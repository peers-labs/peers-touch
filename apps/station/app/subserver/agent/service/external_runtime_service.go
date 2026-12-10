package service

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"sync"
	"time"

	runtimev1 "github.com/peers-labs/peers-touch/packages/sdk/go/runtime/v1"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	providercli "github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/externalruntime"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"
)

type externalRuntimeManager interface {
	Available() bool
	Execute(
		context.Context,
		externalruntime.ExecuteRequest,
		externalruntime.DeltaSink,
		externalruntime.SessionSink,
		externalruntime.ActivitySink,
	) (*externalruntime.ExecuteResult, error)
	Cleanup(context.Context, externalruntime.CleanupRequest) error
}

const nativeCleanupUnconfirmed = "NATIVE_CLEANUP_UNCONFIRMED"

type ExternalRuntimeService struct {
	db                   *gorm.DB
	manager              externalRuntimeManager
	evidence             *RuntimeEvidenceService
	conversations        *ConversationService
	now                  func() time.Time
	resetLocksMu         sync.Mutex
	resetLocks           map[string]*externalRuntimeResetLock
	cliExecutor          *providercli.Executor
	cliAdmission         *RuntimeAdmissionResolver
	reviewWorkspaceOwner *TurnService
}

// SetCLIExecutor reuses the managed binary, private environment and process
// owner. It does not create another provider configuration or session store.
func (s *ExternalRuntimeService) SetCLIExecutor(executor *providercli.Executor, admission *RuntimeAdmissionResolver) {
	s.cliExecutor, s.cliAdmission = executor, admission
	if manager, ok := s.manager.(*externalruntime.Manager); ok {
		if manager == nil {
			s.manager = externalruntime.NewNativeManager(executor)
		} else {
			manager.SetCLIExecutor(executor)
		}
	} else if s.manager == nil {
		s.manager = externalruntime.NewNativeManager(executor)
	}
}

func (s *ExternalRuntimeService) SetWorkspaceStream(owner externalruntime.WorkspaceStreamOwner) {
	if manager, ok := s.manager.(*externalruntime.Manager); ok && manager != nil {
		manager.SetWorkspaceStream(owner)
	}
}

type externalRuntimeResetLock struct {
	mu   sync.Mutex
	refs int
}

type ExternalRuntimeTurnRequest struct {
	ActorPTID        string
	AgentID          string
	ConversationID   string
	AttemptID        string
	TurnID           string
	RuntimeProfileID string
	SystemPrompt     string
	UserInput        string
	Snapshot         *model.RuntimeSnapshot
	Skills           []*runtimev1.SkillPackage
	ContextInputs    []*runtimev1.ContextInput
	InputFiles       []*runtimev1.InputFile
	Workspace        *externalruntime.WorkspaceExecution
	BeforeLaunch     func(context.Context) error
	SessionStarted   func(context.Context, string) error
	SessionInput     func(context.Context, string) ([]*runtimev1.ContextInput, error)
	ToolDefinitions  []*domain.ToolDefinition
	MaxToolCalls     int
	ToolDispatch     func(context.Context, string, string, json.RawMessage) (*domain.ToolResult, error)
	ApprovalDispatch providercli.NativeApprovalHandler
	HookDispatch     runtimev1.NativeHookHandler
}

type externalRuntimeBindingTuple struct {
	RuntimeProfileID string
	SessionID        string
	SessionEpoch     uint64
	RuntimeHomeRef   string
	Selection        *model.ExecutionSelection
	NativeBindingKey string
	ConfigHash       string
}

func NewExternalRuntimeService(
	db *gorm.DB,
	manager externalRuntimeManager,
	evidence *RuntimeEvidenceService,
	conversations *ConversationService,
) *ExternalRuntimeService {
	return &ExternalRuntimeService{
		db:            db,
		manager:       manager,
		evidence:      evidence,
		conversations: conversations,
		now:           func() time.Time { return time.Now().UTC() },
		resetLocks:    make(map[string]*externalRuntimeResetLock),
	}
}

func (s *ExternalRuntimeService) acquireResetLock(
	actorPTID string,
	idempotencyKey string,
) func() {
	key := strings.TrimSpace(actorPTID) + "\x00" +
		strings.TrimSpace(idempotencyKey)
	s.resetLocksMu.Lock()
	entry := s.resetLocks[key]
	if entry == nil {
		entry = &externalRuntimeResetLock{}
		s.resetLocks[key] = entry
	}
	entry.refs++
	s.resetLocksMu.Unlock()

	entry.mu.Lock()
	return func() {
		entry.mu.Unlock()
		s.resetLocksMu.Lock()
		entry.refs--
		if entry.refs == 0 {
			delete(s.resetLocks, key)
		}
		s.resetLocksMu.Unlock()
	}
}

func (s *ExternalRuntimeService) Available() bool {
	return s != nil && s.db != nil && s.manager != nil && s.manager.Available()
}

func (s *ExternalRuntimeService) LegacyAvailable() bool {
	if !s.Available() {
		return false
	}
	if manager, ok := s.manager.(interface{ LegacyAvailable() bool }); ok {
		return manager.LegacyAvailable()
	}
	return s.manager.Available()
}

func (s *ExternalRuntimeService) ValidateTurnAdmission(
	ctx context.Context,
	actorPTID string,
	conversationID string,
	runtimeKind model.RuntimeKind,
	selection *model.ExecutionSelection,
	configVersion string,
) error {
	if runtimeKind != model.RuntimeKind_RUNTIME_KIND_EXTERNAL_AGENT ||
		strings.TrimSpace(conversationID) == "" {
		return nil
	}
	if !s.Available() {
		return errcode.NewRuntimeUnavailable("external_agent", "adapter_unavailable")
	}
	var row persistence.Conversation
	err := s.db.WithContext(ctx).
		Select("runtime_binding").
		Where("id = ? AND actor_ptid = ?", conversationID, actorPTID).
		Take(&row).Error
	if err == gorm.ErrRecordNotFound {
		return nil
	}
	if err != nil {
		return errcode.New(
			errcode.AgentInternal,
			http.StatusInternalServerError,
			"load external runtime admission state",
			err,
		)
	}
	binding, err := persistence.UnmarshalConversationRuntimeBinding(row.RuntimeBinding)
	if err != nil {
		return errcode.New(
			errcode.AgentInvalidSourceState,
			http.StatusConflict,
			"external runtime binding is invalid",
			err,
		)
	}
	if binding == nil {
		return nil
	}
	if isNativeCLISelection(selection) {
		if err := rejectNativeBindingDeletionFenceTx(s.db.WithContext(ctx), conversationID); err != nil {
			return err
		}
		key, err := nativeBindingKey(&model.RuntimeSnapshot{
			RuntimeKind: runtimeKind, ProviderRuntimeKind: providerRuntimeCLI,
			ProviderRecordId: selection.GetRecordId(), ProviderConfigVersion: configVersion,
			ExecutionSelection: selection,
		})
		if err != nil {
			return err
		}
		if slot := nativeBindingSlot(binding, key); slot != nil {
			projected, err := projectNativeBinding(slot)
			if err != nil {
				return err
			}
			return externalBindingAdmissionError(projected)
		}
		if !proto.Equal(binding.GetExecutionSelection(), selection) {
			return nil
		}
	}
	if binding.GetRuntimeKind() != model.RuntimeKind_RUNTIME_KIND_EXTERNAL_AGENT {
		return errcode.New(
			errcode.AgentVersionConflict,
			http.StatusConflict,
			"conversation is bound to a different runtime",
			nil,
		)
	}
	return externalBindingAdmissionError(binding)
}

func (s *ExternalRuntimeService) ExecuteTurn(
	ctx context.Context,
	request ExternalRuntimeTurnRequest,
	deltaSink externalruntime.DeltaSink,
) (output *externalruntime.ExecuteResult, resultErr error) {
	if !s.Available() {
		return nil, errcode.NewRuntimeUnavailable("external_agent", "adapter_unavailable")
	}
	binding, err := s.loadExecutionBinding(ctx, request)
	if err != nil {
		return nil, err
	}
	prompt := strings.TrimSpace(request.UserInput)
	if !isNativeCLISnapshot(request.Snapshot) && binding.SessionID == "" && strings.TrimSpace(request.SystemPrompt) != "" {
		prompt = strings.TrimSpace(request.SystemPrompt) + "\n\nUser:\n" + prompt
	}
	var native *providercli.NativeTaskRequest
	var plugin *externalruntime.PluginTask
	// executionCtx starts from the admitted Turn context. When the invocation
	// owns a tool transport, it is additionally canceled when that transport
	// lifetime ends (Close), while remaining visibly derived from ctx.
	executionCtx, cancelExecution := context.WithCancel(ctx)
	defer cancelExecution()
	if isNativeCLISnapshot(request.Snapshot) {
		if err := s.validateNativeSkillLedger(ctx, request); err != nil {
			return nil, err
		}
		if err := s.validateNativeInputsLedger(ctx, request); err != nil {
			return nil, err
		}
		native, err = s.nativeTaskForSnapshot(ctx, request.ActorPTID, request.Snapshot)
		if err != nil {
			return nil, err
		}
		native.AgentID, native.ConversationID = request.AgentID, request.ConversationID
		if request.ApprovalDispatch != nil && providercli.NativeApprovalSupported(native.Command) {
			native.Interactive, native.Approval = true, request.ApprovalDispatch
		}
		plugin, err = s.pluginTaskForSnapshot(ctx, request.ActorPTID, request.AgentID,
			request.ConversationID, request.TurnID, request.AttemptID, binding.SessionEpoch, request.Snapshot, native)
		if err != nil {
			return nil, err
		}
		if plugin != nil && request.ApprovalDispatch != nil &&
			runtimev1.HasCapability(plugin.Descriptor, "native_approval") {
			native.Interactive, native.Approval = true, request.ApprovalDispatch
		}
		if plugin != nil && request.HookDispatch != nil && len(plugin.Descriptor.NativeHookEvents) != 0 {
			native.Hook = request.HookDispatch
		}
		var hook *providercli.NativeHookChannel
		if plugin == nil && request.HookDispatch != nil && native.Interactive {
			var events []string
			for _, rule := range request.Snapshot.GetHookSnapshot().GetRules() {
				event := rule.GetDefinition().GetEvent()
				if providercli.NativeHookSupported(native.Command, event) && !containsStr(events, event) {
					events = append(events, event)
				}
			}
			if len(events) != 0 {
				hook = &providercli.NativeHookChannel{
					Config:  &providercli.NativeHookConfig{InvocationID: request.AttemptID, Events: events},
					Handler: request.HookDispatch,
				}
			}
		}
		if len(request.ToolDefinitions) != 0 || hook != nil {
			if (plugin == nil && !providercli.NativeToolChannelSupported(native.Command)) ||
				(plugin != nil && !runtimev1.HasCapability(plugin.Descriptor, "tool_channel")) {
				return nil, capabilityStateError("selected CLI cannot access the required Peers tools", nil)
			}
			tools, err := providercli.StartNativeTaskToolsWithHooks(ctx, request.ToolDefinitions, request.MaxToolCalls, request.ToolDispatch, hook)
			if err != nil {
				return nil, err
			}
			defer func() {
				resultErr = errors.Join(resultErr, tools.Close(ctx))
				if resultErr != nil {
					output = nil
				}
			}()
			// Tie execution cancellation to the tool transport lifetime too;
			// tools.Context is itself a child of ctx.
			stopToolsLifetime := context.AfterFunc(tools.Context(), cancelExecution) //nolint:contextcheck // tool transport owns its internal failure lifetime
			defer stopToolsLifetime()
			native.Tools = &providercli.NativeToolConfig{URL: tools.URL, Token: tools.Token, MaxToolCalls: request.MaxToolCalls}
			if hook != nil {
				native.Tools.Hooks = hook.Config
			}
			for _, definition := range request.ToolDefinitions {
				native.Tools.Names = append(native.Tools.Names, definition.Name)
			}
		}
		if err := s.assignNativeInputs(&request, native, plugin); err != nil {
			return nil, err
		}
		if len(request.Skills) != 0 {
			if (plugin == nil && !providercli.NativeSkillsSupported(native.Command)) ||
				(plugin != nil && !runtimev1.HasCapability(plugin.Descriptor, "skill_packages")) {
				return nil, capabilityStateError("selected CLI cannot deliver complete Skill packages", nil)
			}
			if err := runtimev1.ValidateSkillPackages(request.Skills); err != nil {
				return nil, capabilityStateError("native Skill resource integrity is invalid", err)
			}
			for _, pack := range request.Skills {
				if plugin == nil {
					native.Skills = append(native.Skills, proto.Clone(pack).(*runtimev1.SkillPackage))
				} else {
					plugin.Request.Skills = append(plugin.Request.Skills, proto.Clone(pack).(*runtimev1.SkillPackage))
				}
			}
		}
		if request.BeforeLaunch != nil {
			providerCheck := native.BeforeLaunch
			native.BeforeLaunch = func(checkCtx context.Context) error {
				if err := providerCheck(checkCtx); err != nil {
					return err
				}
				if err := s.validateNativeSkillLedger(checkCtx, request); err != nil {
					return err
				}
				if err := s.validateNativeInputsLedger(checkCtx, request); err != nil {
					return err
				}
				return request.BeforeLaunch(checkCtx)
			}
		}
		if plugin == nil {
			native.Recovery, err = s.registerNativeRecovery(ctx, request.ActorPTID, request.AgentID,
				request.ConversationID, request.TurnID, request.AttemptID,
				binding.RuntimeHomeRef, request.Snapshot, false)
			if err != nil {
				return nil, err
			}
		}
	}
	var sessionMu sync.Mutex
	var observedSession string
	observeSession := func(sessionCtx context.Context, sessionID string) error {
		sessionMu.Lock()
		defer sessionMu.Unlock()
		if observedSession != "" {
			if observedSession != sessionID {
				return capabilityStateError("native input replaced its original session", nil)
			}
			return nil
		}
		if err := s.persistCreatedSession(sessionCtx, request, binding, sessionID); err != nil {
			return err
		}
		binding.SessionID = sessionID
		if request.SessionStarted != nil {
			if err := request.SessionStarted(sessionCtx, sessionID); err != nil {
				return err
			}
		}
		observedSession = sessionID
		return nil
	}
	if native != nil && native.SessionInputRequired {
		inputOwner := native.SessionInput
		native.SessionInput = func(inputCtx context.Context, sessionID string) ([]*runtimev1.ContextInput, error) {
			if err := observeSession(inputCtx, sessionID); err != nil {
				return nil, err
			}
			return inputOwner(inputCtx, sessionID)
		}
	}
	result, err := s.manager.Execute(
		executionCtx,
		externalruntime.ExecuteRequest{
			ActorPTID:        request.ActorPTID,
			AgentID:          request.AgentID,
			ConversationID:   request.ConversationID,
			RuntimeProfileID: request.RuntimeProfileID,
			RuntimeHomeRef:   binding.RuntimeHomeRef,
			SessionID:        binding.SessionID,
			SessionEpoch:     binding.SessionEpoch,
			Prompt:           prompt,
			Native:           native,
			Plugin:           plugin,
			Workspace:        request.Workspace,
		},
		deltaSink,
		observeSession,
		func(activity externalruntime.ActivityKind) {
			s.recordActivity(request.ActorPTID, activity)
		},
	)
	if native != nil && !externalruntime.IsFailureKind(err, externalruntime.FailureCleanup) {
		if completeErr := s.completeNativeRecovery(context.WithoutCancel(ctx), native.Recovery); completeErr != nil {
			return nil, errors.Join(err, completeErr)
		}
	}
	if err == nil {
		return result, nil
	}
	if native != nil && externalruntime.IsFailureKind(err, externalruntime.FailureCleanup) {
		if persistErr := s.persistBindingUnavailable(context.WithoutCancel(ctx), request.ActorPTID,
			request.ConversationID, binding, nativeCleanupUnconfirmed); persistErr != nil {
			return nil, errors.Join(err, persistErr)
		}
	}
	if externalruntime.IsFailureKind(err, externalruntime.FailureResumeUnavailable) {
		if persistErr := s.persistBindingUnavailable(
			context.WithoutCancel(ctx),
			request.ActorPTID,
			request.ConversationID,
			binding,
			string(errcode.AgentRuntimeResumeUnavailable),
		); persistErr != nil {
			return nil, errors.Join(err, persistErr)
		}
		return nil, errcode.NewRuntimeResumeUnavailable(
			request.RuntimeProfileID,
			"session_not_found",
		)
	}
	return nil, errcode.NewRuntimeUnavailable(
		"external_agent",
		externalRuntimeFailureReason(err),
	)
}

func (s *ExternalRuntimeService) loadExecutionBinding(
	ctx context.Context,
	request ExternalRuntimeTurnRequest,
) (externalRuntimeBindingTuple, error) {
	if strings.TrimSpace(request.ActorPTID) == "" ||
		strings.TrimSpace(request.AgentID) == "" ||
		strings.TrimSpace(request.ConversationID) == "" ||
		strings.TrimSpace(request.AttemptID) == "" ||
		strings.TrimSpace(request.RuntimeProfileID) == "" ||
		strings.TrimSpace(request.UserInput) == "" {
		return externalRuntimeBindingTuple{}, errcode.New(
			errcode.AgentInvalidRequest,
			http.StatusBadRequest,
			"external runtime execution request is incomplete",
			nil,
		)
	}
	var row persistence.Conversation
	if err := s.db.WithContext(ctx).
		Where(
			"id = ? AND actor_ptid = ? AND agent_id = ?",
			request.ConversationID,
			request.ActorPTID,
			request.AgentID,
		).
		First(&row).Error; err != nil {
		return externalRuntimeBindingTuple{}, errcode.New(
			errcode.AgentInvalidSourceState,
			http.StatusConflict,
			"external runtime conversation binding is unavailable",
			err,
		)
	}
	binding, err := persistence.UnmarshalConversationRuntimeBinding(row.RuntimeBinding)
	if err != nil || binding == nil {
		return externalRuntimeBindingTuple{}, errcode.New(
			errcode.AgentInvalidSourceState,
			http.StatusConflict,
			"external runtime conversation binding is invalid",
			err,
		)
	}
	if err := validateExternalBindingReady(binding, request.RuntimeProfileID); err != nil {
		return externalRuntimeBindingTuple{}, err
	}
	if request.Snapshot != nil {
		if err := s.validatePinnedBinding(ctx, request.ActorPTID, request.ConversationID, request.Snapshot); err != nil {
			return externalRuntimeBindingTuple{}, err
		}
		if isNativeCLISnapshot(request.Snapshot) {
			var attempt persistence.TurnAttempt
			if err := s.db.WithContext(ctx).Where("id = ? AND turn_id IN (?)", request.AttemptID,
				s.db.Model(&persistence.AgentTurn{}).Select("id").
					Where("conversation_id = ? AND agent_id = ?", request.ConversationID, request.AgentID)).
				First(&attempt).Error; err != nil {
				return externalRuntimeBindingTuple{}, invalidModelSelection("native attempt is unavailable", err)
			}
			pinned, err := persistence.UnmarshalRuntimeSnapshot(attempt.RuntimeSnapshot)
			if request.TurnID != "" && attempt.TurnID != request.TurnID {
				return externalRuntimeBindingTuple{}, invalidModelSelection("native turn differs from its persisted attempt", nil)
			}
			if err != nil || !proto.Equal(pinned, request.Snapshot) {
				return externalRuntimeBindingTuple{}, invalidModelSelection("native execution differs from its persisted attempt", err)
			}
			hash, err := runtimeSnapshotHash(pinned)
			if err != nil || hash != attempt.RuntimeSnapshotHash {
				return externalRuntimeBindingTuple{}, invalidModelSelection("native attempt integrity check failed", err)
			}
			if err := validateNativeAttemptLocation(binding, &attempt, request.Workspace); err != nil {
				return externalRuntimeBindingTuple{}, err
			}
		}
	}
	return bindingTuple(binding), nil
}

func (s *ExternalRuntimeService) validatePinnedBinding(
	ctx context.Context,
	actorPTID string,
	conversationID string,
	snapshot *model.RuntimeSnapshot,
) error {
	return s.validatePinnedBindingWithDB(ctx, s.db, actorPTID, conversationID, snapshot)
}

func (s *ExternalRuntimeService) validatePinnedBindingWithDB(
	ctx context.Context, db *gorm.DB, actorPTID, conversationID string,
	snapshot *model.RuntimeSnapshot,
) error {
	if !s.Available() || snapshot == nil {
		return errcode.NewRuntimeUnavailable("external_agent", "adapter_unavailable")
	}
	var row persistence.Conversation
	if err := db.WithContext(ctx).
		Select("runtime_binding", "agent_id").
		Where("id = ? AND actor_ptid = ? AND status <> ?", conversationID, actorPTID, "deleted").
		Take(&row).Error; err != nil {
		return errcode.New(
			errcode.AgentInvalidSourceState,
			http.StatusConflict,
			"external runtime binding is unavailable",
			err,
		)
	}
	binding, err := persistence.UnmarshalConversationRuntimeBinding(row.RuntimeBinding)
	if err != nil || binding == nil {
		return errcode.New(
			errcode.AgentInvalidSourceState,
			http.StatusConflict,
			"external runtime binding is invalid",
			err,
		)
	}
	if err := validateExternalBindingReady(
		binding,
		snapshot.GetRuntimeProfileId(),
	); err != nil {
		return err
	}
	if isNativeCLISnapshot(snapshot) {
		if err := validateNativeBindingProjection(binding); err != nil {
			return err
		}
		if binding.GetActiveNativeBindingKey() != "" {
			if err := verifyNativeBindingSourceTx(db.WithContext(ctx), &TurnConfig{
				ActorID: actorPTID, AgentID: row.AgentID, ConversationID: conversationID,
			}, nativeBindingSlot(binding, binding.GetActiveNativeBindingKey())); err != nil {
				return err
			}
		}
		matches, err := runtimeSnapshotMatchesBinding(snapshot, binding)
		if err != nil || !matches {
			return invalidModelSelection("native snapshot differs from its activated configuration", err)
		}
	}
	if binding.GetProviderId() != snapshot.GetProviderId() ||
		binding.GetModelId() != snapshot.GetModelId() ||
		binding.GetExternalSessionId() != snapshot.GetExternalSessionId() ||
		binding.GetExternalSessionEpoch() != snapshot.GetExternalSessionEpoch() ||
		!proto.Equal(binding.GetExecutionSelection(), snapshot.GetExecutionSelection()) {
		return errcode.New(
			errcode.AgentVersionConflict,
			http.StatusConflict,
			"external runtime snapshot differs from its conversation binding",
			nil,
		)
	}
	return nil
}

func (s *ExternalRuntimeService) persistCreatedSession(
	ctx context.Context,
	request ExternalRuntimeTurnRequest,
	expected externalRuntimeBindingTuple,
	sessionID string,
) error {
	sessionID = strings.TrimSpace(sessionID)
	if sessionID == "" {
		return errcode.New(
			errcode.AgentInvalidSourceState,
			http.StatusConflict,
			"external runtime returned an empty session",
			nil,
		)
	}
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		conversation, binding, err := loadExternalBindingForUpdate(
			tx,
			request.ActorPTID,
			request.ConversationID,
		)
		if err != nil {
			return err
		}
		comparison := expected
		if expected.SessionID == "" && binding.GetExternalSessionId() == sessionID {
			comparison.SessionID = sessionID
		}
		if err := validateExternalBindingTuple(binding, comparison); err != nil {
			return err
		}

		var attempt persistence.TurnAttempt
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where(
				"id = ? AND turn_id IN (?)",
				request.AttemptID,
				tx.Model(&persistence.AgentTurn{}).
					Select("id").
					Where("conversation_id = ?", request.ConversationID),
			).
			First(&attempt).Error; err != nil {
			return errcode.New(
				errcode.AgentInvalidSourceState,
				http.StatusConflict,
				"external runtime attempt is unavailable",
				err,
			)
		}
		snapshot, err := persistence.UnmarshalRuntimeSnapshot(attempt.RuntimeSnapshot)
		if err != nil || snapshot == nil ||
			snapshot.GetRuntimeKind() != model.RuntimeKind_RUNTIME_KIND_EXTERNAL_AGENT ||
			snapshot.GetExternalSessionEpoch() != expected.SessionEpoch {
			return errcode.New(
				errcode.AgentInvalidSourceState,
				http.StatusConflict,
				"external runtime attempt snapshot is invalid",
				err,
			)
		}
		if isNativeCLISnapshot(snapshot) {
			if request.TurnID != "" && request.TurnID != attempt.TurnID {
				return invalidModelSelection("native session receipt belongs to another Turn", nil)
			}
			if _, err := checkedAttemptRuntimeSnapshot(&attempt); err != nil {
				return err
			}
			if err := validateNativeAttemptLocation(binding, &attempt, request.Workspace); err != nil {
				return err
			}
			if !proto.Equal(snapshot.GetExecutionSelection(), expected.Selection) ||
				snapshot.GetRuntimeProfileId() != expected.RuntimeProfileID ||
				(attempt.Status != "running" && binding.GetExternalSessionId() != sessionID) {
				return invalidModelSelection("native session receipt differs from its original running attempt", nil)
			}
		}
		if binding.GetExternalSessionId() != "" {
			if binding.GetExternalSessionId() == sessionID && snapshot.GetExternalSessionId() == sessionID {
				return nil
			}
			return invalidModelSelection("external runtime session changed during creation", nil)
		}

		now := s.now()
		binding.ExternalSessionId = sessionID
		binding.LastErrorCode = ""
		binding.UpdatedAt = timestamppb.New(now)
		if err := syncActiveNativeBinding(binding); err != nil {
			return err
		}
		encodedBinding, err := persistence.MarshalConversationRuntimeBinding(binding)
		if err != nil {
			return err
		}
		snapshot.ExternalSessionId = sessionID
		encodedSnapshot, err := persistence.MarshalRuntimeSnapshot(snapshot)
		if err != nil {
			return err
		}
		snapshotHash, err := runtimeSnapshotHash(snapshot)
		if err != nil {
			return err
		}
		if err := tx.Model(&persistence.TurnAttempt{}).
			Where("id = ?", attempt.ID).
			Updates(map[string]interface{}{
				"runtime_snapshot":      encodedSnapshot,
				"runtime_snapshot_hash": snapshotHash,
			}).Error; err != nil {
			return err
		}
		result := tx.Model(&persistence.Conversation{}).
			Where("id = ? AND actor_ptid = ?", conversation.ID, request.ActorPTID).
			Updates(map[string]interface{}{
				"runtime_binding": encodedBinding,
				"updated_at":      now,
				"version":         gorm.Expr("version + 1"),
			})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return errcode.New(
				errcode.AgentVersionConflict,
				http.StatusConflict,
				"external runtime session binding changed during creation",
				nil,
			)
		}
		return nil
	})
}

func (s *ExternalRuntimeService) persistBindingUnavailable(
	ctx context.Context,
	actorPTID string,
	conversationID string,
	expected externalRuntimeBindingTuple,
	reason string,
) error {
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		conversation, binding, err := loadExternalBindingForUpdate(
			tx,
			actorPTID,
			conversationID,
		)
		if err != nil {
			return err
		}
		if err := validateExternalBindingTuple(binding, expected); err != nil {
			return err
		}
		now := s.now()
		binding.State = model.ExternalRuntimeBindingState_EXTERNAL_RUNTIME_BINDING_STATE_RESUME_UNAVAILABLE
		binding.LastErrorCode = reason
		binding.UpdatedAt = timestamppb.New(now)
		if err := syncActiveNativeBinding(binding); err != nil {
			return err
		}
		encoded, err := persistence.MarshalConversationRuntimeBinding(binding)
		if err != nil {
			return err
		}
		result := tx.Model(&persistence.Conversation{}).
			Where("id = ? AND actor_ptid = ?", conversation.ID, actorPTID).
			Updates(map[string]interface{}{
				"runtime_binding": encoded,
				"updated_at":      now,
				"version":         gorm.Expr("version + 1"),
			})
		return result.Error
	})
}

func loadExternalBindingForUpdate(
	tx *gorm.DB,
	actorPTID string,
	conversationID string,
) (*persistence.Conversation, *model.ConversationRuntimeBinding, error) {
	var conversation persistence.Conversation
	if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
		Where("id = ? AND actor_ptid = ?", conversationID, actorPTID).
		First(&conversation).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			return nil, nil, errcode.New(
				errcode.AgentNotFound,
				http.StatusNotFound,
				"conversation not found",
				err,
			)
		}
		return nil, nil, errcode.New(
			errcode.AgentInternal,
			http.StatusInternalServerError,
			"load external runtime conversation",
			err,
		)
	}
	binding, err := persistence.UnmarshalConversationRuntimeBinding(
		conversation.RuntimeBinding,
	)
	if err != nil || binding == nil {
		return nil, nil, errcode.New(
			errcode.AgentInvalidSourceState,
			http.StatusConflict,
			"external runtime binding is unavailable",
			err,
		)
	}
	return &conversation, binding, nil
}

func validateExternalBindingReady(
	binding *model.ConversationRuntimeBinding,
	runtimeProfileID string,
) error {
	if binding.GetRuntimeKind() != model.RuntimeKind_RUNTIME_KIND_EXTERNAL_AGENT ||
		binding.GetRuntimeProfileId() != strings.TrimSpace(runtimeProfileID) ||
		binding.GetExternalSessionEpoch() == 0 ||
		strings.TrimSpace(binding.GetRuntimeHomeRef()) == "" {
		return errcode.New(
			errcode.AgentInvalidSourceState,
			http.StatusConflict,
			"external runtime binding is incomplete",
			nil,
		)
	}
	return externalBindingAdmissionError(binding)
}

func externalBindingAdmissionError(
	binding *model.ConversationRuntimeBinding,
) error {
	switch binding.GetState() {
	case model.ExternalRuntimeBindingState_EXTERNAL_RUNTIME_BINDING_STATE_READY:
		return nil
	case model.ExternalRuntimeBindingState_EXTERNAL_RUNTIME_BINDING_STATE_RESUME_UNAVAILABLE:
		if binding.GetLastErrorCode() == nativeLegacySourceUnavailable {
			return errcode.NewRuntimeResumeUnavailable(binding.GetRuntimeProfileId(), "native_binding_source_unavailable")
		}
		return errcode.NewRuntimeResumeUnavailable(
			binding.GetRuntimeProfileId(),
			"reset_required",
		)
	case model.ExternalRuntimeBindingState_EXTERNAL_RUNTIME_BINDING_STATE_RESET_PREPARED:
		return errcode.NewRuntimeUnavailable("external_agent", "reset_in_progress")
	case model.ExternalRuntimeBindingState_EXTERNAL_RUNTIME_BINDING_STATE_CLEANUP_FAILED:
		return errcode.NewRuntimeUnavailable("external_agent", "cleanup_retry_required")
	default:
		return errcode.New(
			errcode.AgentInvalidSourceState,
			http.StatusConflict,
			"external runtime binding state is invalid",
			nil,
		)
	}
}

func validateExternalBindingTuple(
	binding *model.ConversationRuntimeBinding,
	expected externalRuntimeBindingTuple,
) error {
	if binding.GetRuntimeKind() != model.RuntimeKind_RUNTIME_KIND_EXTERNAL_AGENT ||
		(expected.NativeBindingKey != "" && binding.GetActiveNativeBindingKey() != expected.NativeBindingKey) ||
		(expected.ConfigHash != "" && binding.GetConfigSnapshotHash() != expected.ConfigHash) ||
		(expected.RuntimeProfileID != "" &&
			binding.GetRuntimeProfileId() != expected.RuntimeProfileID) ||
		binding.GetExternalSessionId() != expected.SessionID ||
		binding.GetExternalSessionEpoch() != expected.SessionEpoch ||
		binding.GetRuntimeHomeRef() != expected.RuntimeHomeRef ||
		!proto.Equal(binding.GetExecutionSelection(), expected.Selection) {
		return errcode.New(
			errcode.AgentVersionConflict,
			http.StatusConflict,
			"external runtime binding changed",
			nil,
		)
	}
	return nil
}

func bindingTuple(
	binding *model.ConversationRuntimeBinding,
) externalRuntimeBindingTuple {
	return externalRuntimeBindingTuple{
		RuntimeProfileID: binding.GetRuntimeProfileId(),
		SessionID:        binding.GetExternalSessionId(),
		SessionEpoch:     binding.GetExternalSessionEpoch(),
		RuntimeHomeRef:   binding.GetRuntimeHomeRef(),
		Selection:        cloneExecutionSelection(binding.GetExecutionSelection()),
		NativeBindingKey: binding.GetActiveNativeBindingKey(),
		ConfigHash:       binding.GetConfigSnapshotHash(),
	}
}

func (s *ExternalRuntimeService) recordActivity(
	actorPTID string,
	activity externalruntime.ActivityKind,
) {
	if s == nil || s.evidence == nil {
		return
	}
	var kind RuntimeActivityKind
	switch activity {
	case externalruntime.ActivityRuntimeHomeCreated:
		kind = RuntimeActivityHomeCreated
	case externalruntime.ActivityProcessStarted:
		kind = RuntimeActivityProcessStarted
	case externalruntime.ActivitySessionCreated:
		kind = RuntimeActivityExternalSessionCreated
	default:
		return
	}
	_ = s.evidence.RecordActivity(
		actorPTID,
		model.RuntimeKind_RUNTIME_KIND_EXTERNAL_AGENT,
		runtimeIDExternalAgent,
		kind,
	)
}

func (s *ExternalRuntimeService) RecordBindingCreated(actorPTID string) {
	if s == nil || s.evidence == nil {
		return
	}
	_ = s.evidence.RecordActivity(
		actorPTID,
		model.RuntimeKind_RUNTIME_KIND_EXTERNAL_AGENT,
		runtimeIDExternalAgent,
		RuntimeActivityBindingCreated,
	)
}

func externalRuntimeFailureReason(err error) string {
	for kind, reason := range map[externalruntime.FailureKind]string{
		externalruntime.FailureUnavailable:   "adapter_unavailable",
		externalruntime.FailureInvalidConfig: "adapter_invalid_config",
		externalruntime.FailureStart:         "process_start_failed",
		externalruntime.FailureOutput:        "invalid_runtime_output",
		externalruntime.FailureTimeout:       "runtime_timeout",
		externalruntime.FailureExit:          "runtime_execution_failed",
		externalruntime.FailureEmptyResponse: "runtime_empty_response",
		externalruntime.FailureCleanup:       "cleanup_failed",
	} {
		if externalruntime.IsFailureKind(err, kind) {
			return reason
		}
	}
	return "runtime_execution_failed"
}
