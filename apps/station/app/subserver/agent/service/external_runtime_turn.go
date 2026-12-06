package service

import (
	"context"
	"encoding/json"
	"net/http"
	"time"

	runtimev1 "github.com/peers-labs/peers-touch/packages/sdk/go/runtime/v1"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/externalruntime"
)

func (s *TurnService) executeExternalRuntimeTurn(
	ctx context.Context,
	config *TurnConfig,
	turnID string,
	systemPrompt string,
	userInput string,
) (string, []domain.ProviderCallRecord, bool, error) {
	if s.externalRuntime == nil {
		return "", nil, false, errcode.NewRuntimeUnavailable(
			"external_agent",
			"adapter_unavailable",
		)
	}
	if err := s.validatePinnedRuntimeAuthority(ctx, config); err != nil {
		return "", nil, false, err
	}
	var workspace *externalruntime.WorkspaceExecution
	if isNativeCLISelection(config.ExecutionSelection) {
		var err error
		workspace, err = s.resolveExternalRuntimeWorkspace(ctx, config)
		if err != nil {
			return "", nil, false, err
		}
		if err := s.pinNativeExecutionLocation(ctx, config, workspace); err != nil {
			return "", nil, false, err
		}
	}
	if err := s.reserveProviderDispatch(ctx, config, providerDispatchContinuation); err != nil {
		return "", nil, false, err
	}

	startedAt := time.Now()
	var sessionInput func(context.Context, string) ([]*runtimev1.ContextInput, error)
	if isNativeCLISnapshot(config.reviewRuntimeSnapshot) &&
		len(config.reviewRuntimeSnapshot.GetHookSnapshot().GetRules()) != 0 {
		support, err := s.agentHookEventSupport(ctx, config)
		if err != nil {
			return "", nil, false, err
		}
		if support["UserPromptSubmit"] {
			sessionInput = func(inputCtx context.Context, sessionID string) ([]*runtimev1.ContextInput, error) {
				return s.prepareExternalRuntimeSessionInput(inputCtx, config, sessionID, userInput)
			}
		}
	}
	result, err := s.externalRuntime.ExecuteTurn(
		ctx,
		ExternalRuntimeTurnRequest{
			ActorPTID:        config.ActorID,
			AgentID:          config.AgentID,
			ConversationID:   config.ConversationID,
			AttemptID:        config.AttemptID,
			TurnID:           turnID,
			RuntimeProfileID: config.RuntimeProfileID,
			SystemPrompt:     systemPrompt,
			UserInput:        userInput,
			Snapshot:         config.reviewRuntimeSnapshot,
			Skills:           config.nativeSkills,
			ContextInputs:    config.nativeContexts,
			InputFiles:       config.nativeInputFiles,
			SessionStarted: func(sessionCtx context.Context, sessionID string) error {
				return s.startExternalRuntimeSessionHooks(sessionCtx, config, sessionID)
			},
			SessionInput:    sessionInput,
			Workspace:       workspace,
			ToolDefinitions: s.toolDefinitions(config.AvailableTools),
			MaxToolCalls:    int(config.RuntimeBudget.GetMaxToolCalls()),
			ToolDispatch: func(callCtx context.Context, id, name string, arguments json.RawMessage) (*domain.ToolResult, error) {
				return s.dispatchExternalRuntimeTool(callCtx, config, id, name, arguments)
			},
			ApprovalDispatch: func(callCtx context.Context, request cli.NativeApprovalRequest) (bool, error) {
				return s.dispatchExternalRuntimeApproval(callCtx, config, request)
			},
			HookDispatch: func(callCtx context.Context, request *runtimev1.NativeHookRequest) (*runtimev1.NativeHookDecision, error) {
				return s.dispatchExternalRuntimeHook(callCtx, config, request)
			},
			BeforeLaunch: func(checkCtx context.Context) error {
				if err := s.validatePinnedRuntimeAuthority(checkCtx, config); err != nil {
					return err
				}
				if err := s.validateExternalRuntimeSkillAuthority(checkCtx, config); err != nil {
					return err
				}
				if isNativeCLISelection(config.ExecutionSelection) {
					if err := s.validateExternalRuntimeWorkspace(checkCtx, config, workspace); err != nil {
						return err
					}
				}
				return s.validateExternalRuntimeInputAuthority(checkCtx, config)
			},
		},
		func(deltaCtx context.Context, delta externalruntime.Delta) error {
			event := TurnEvent{
				Type:  delta.Type,
				Stage: "external_runtime_delta",
				Text:  delta.Content,
			}
			if delta.Type == "external_activity" {
				event.Text = ""
				event.Result = delta.Content
				event.Stage = "external_runtime_activity"
				if delta.Activity != nil && delta.Activity.NativeItem != nil {
					original := *delta.Activity.NativeItem
					original.Outputs = nil
					if err := s.persistNativeItemResult(deltaCtx, config, &original); err != nil {
						return err
					}
					if len(delta.Activity.NativeItem.Outputs) != 0 {
						return s.persistNativeArtifacts(deltaCtx, config, delta.Activity)
					}
					item, err := cli.DecodeNativeItem(&original)
					if err != nil {
						return err
					}
					if item.Complete {
						return s.persistNativeArtifacts(deltaCtx, config, delta.Activity)
					}
				}
			}
			if delta.Type == "external_resource" {
				event.Type = "progress"
				event.Text, event.Result, event.Stage = "", delta.Content, "external_runtime_resource"
			}
			return s.emitTurnEvent(deltaCtx, config, turnID, event)
		},
	)
	call := domain.ProviderCallRecord{
		Provider: config.Provider,
		Model:    config.Model,
		Latency:  time.Since(startedAt),
	}
	if err != nil {
		return "", []domain.ProviderCallRecord{call}, false, err
	}
	if result == nil {
		return "", []domain.ProviderCallRecord{call}, false, errcode.New(
			errcode.AgentInvalidSourceState,
			http.StatusConflict,
			"external runtime returned no result",
			nil,
		)
	}
	return result.Content, []domain.ProviderCallRecord{call}, result.Streamed, nil
}
