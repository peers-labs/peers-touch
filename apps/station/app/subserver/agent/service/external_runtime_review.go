package service

import (
	"context"
	"encoding/json"
	"errors"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	providercli "github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/externalruntime"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
)

type ExternalRuntimeReviewRequest struct {
	ActorPTID, AgentID, ConversationID, TurnID, ReviewID string
	Snapshot                                             *model.RuntimeSnapshot
	Messages                                             []domain.Message
	SystemPrompt, Effort                                 string
	Definitions                                          []*domain.ToolDefinition
	MaxToolCalls                                         int
	BeforeLaunch                                         func(context.Context) error
	Dispatch                                             func(context.Context, string, string, json.RawMessage) (*domain.ToolResult, error)
}

// ExecuteReview uses the same selected native executor as the foreground,
// with an independent HOME, no resume and the original bounded tool owner.
func (s *ExternalRuntimeService) ExecuteReview(ctx context.Context, req ExternalRuntimeReviewRequest) (resultErr error) {
	if s == nil || s.cliExecutor == nil || s.cliAdmission == nil || !isNativeCLISnapshot(req.Snapshot) ||
		req.Snapshot.GetProviderRecordId() == "" || req.ActorPTID == "" || req.AgentID == "" ||
		req.ConversationID == "" || req.TurnID == "" || req.ReviewID == "" ||
		req.MaxToolCalls <= 0 || req.MaxToolCalls > 8 {
		return errors.New("CLI review frozen identity or runtime is unavailable")
	}
	reviewCtx, cancel := context.WithTimeout(ctx, reviewTimeout)
	defer cancel()
	native, err := s.nativeTaskForSnapshot(reviewCtx, req.ActorPTID, req.Snapshot)
	if err != nil {
		return err
	}
	workspace, location, sourceAttempt, err := s.nativeReviewWorkspace(reviewCtx, req)
	if err != nil {
		return err
	}
	tools, err := providercli.StartNativeTools(reviewCtx, req.Definitions, req.MaxToolCalls,
		func(callCtx context.Context, id, name string, args json.RawMessage) (*domain.ToolResult, error) {
			if _, err := s.resolveNativeSnapshot(callCtx, req.ActorPTID, req.Snapshot); err != nil {
				return nil, err
			}
			if req.Dispatch == nil {
				return nil, errors.New("native review dispatcher is unavailable")
			}
			return req.Dispatch(callCtx, id, name, args)
		})
	if err != nil {
		return err
	}
	homeRef, err := externalruntime.RuntimeHomeRef(req.ActorPTID, "review:"+req.ReviewID, 1)
	if err != nil {
		return errors.Join(err, tools.Close(reviewCtx))
	}
	defer func() {
		resultErr = errors.Join(resultErr, tools.Close(reviewCtx))
		if native.Recovery == nil && externalruntime.IsFailureKind(resultErr, externalruntime.FailureCleanup) {
			return
		}
		if s.manager != nil {
			var recoveries []*providercli.NativeRecoveryTicket
			if native.Recovery != nil {
				recoveries = []*providercli.NativeRecoveryTicket{native.Recovery}
			}
			cleanupErr := s.manager.Cleanup(context.WithoutCancel(ctx),
				externalruntime.CleanupRequest{RuntimeHomeRef: homeRef, Native: true, Ephemeral: true,
					ActorPTID: req.ActorPTID, AgentID: req.AgentID, Location: location,
					ConversationID: req.ConversationID, SourceAttemptID: sourceAttempt, Workspace: workspace,
					Recoveries: recoveries, RecoveryConfirmed: func(receiptCtx context.Context, id string) error {
						if native.Recovery == nil || id != native.Recovery.ID {
							return errors.New("native Review recovery receipt is foreign")
						}
						return s.db.WithContext(receiptCtx).Transaction(func(tx *gorm.DB) error {
							return updateNativeRecoveryEntryTx(tx, native.Recovery, false)
						})
					}})
			resultErr = errors.Join(resultErr, cleanupErr)
			if cleanupErr == nil {
				resultErr = errors.Join(resultErr, s.completeNativeRecovery(context.WithoutCancel(ctx), native.Recovery))
			}
		}
	}()
	system := req.SystemPrompt
	if native.GlobalPrompt != "" {
		system = native.GlobalPrompt + "\n\n" + system
	}
	native.AgentID, native.ConversationID, native.Effort = req.AgentID, req.ConversationID, req.Effort
	native.Review = &providercli.NativeReviewConfig{URL: tools.URL, Token: tools.Token,
		MaxToolCalls: req.MaxToolCalls, Instructions: system}
	plugin, err := s.pluginTaskForSnapshot(reviewCtx, req.ActorPTID, req.AgentID,
		req.ConversationID, req.TurnID, req.ReviewID, 1, req.Snapshot, native)
	if err != nil {
		return err
	}
	// The builtin native adapter delivers current instructions through its
	// verified developer layer. Runtime plugins consume the original complete
	// Review prompt under their declared native_review contract.
	promptSystem := ""
	if plugin != nil {
		promptSystem = system
	}
	prompt, err := s.nativeReviewPrompt(reviewCtx, req, promptSystem)
	if err != nil {
		return err
	}
	revalidate := native.BeforeLaunch
	native.BeforeLaunch = func(checkCtx context.Context) error {
		if err := revalidate(checkCtx); err != nil {
			return err
		}
		current, currentLocation, currentAttempt, err := s.nativeReviewWorkspace(checkCtx, req)
		if err != nil {
			return err
		}
		if currentAttempt != sourceAttempt || !proto.Equal(currentLocation, location) ||
			!sameNativeWorkspaceAuthority(current, workspace) {
			return errors.New("native Review original execution location changed before launch")
		}
		if req.BeforeLaunch != nil {
			return req.BeforeLaunch(checkCtx)
		}
		return nil
	}
	if s.manager == nil {
		return errors.New("native review process owner is unavailable")
	}
	if plugin == nil {
		native.Recovery, err = s.registerNativeRecovery(reviewCtx, req.ActorPTID, req.AgentID,
			req.ConversationID, req.TurnID, sourceAttempt, homeRef, req.Snapshot, true)
		if err != nil {
			return err
		}
	}
	_, err = s.manager.Execute(reviewCtx, externalruntime.ExecuteRequest{
		ActorPTID: req.ActorPTID, AgentID: req.AgentID, ConversationID: req.ConversationID,
		RuntimeProfileID: req.Snapshot.GetRuntimeProfileId(), RuntimeHomeRef: homeRef, SessionEpoch: 1,
		Prompt: prompt, Native: native, Plugin: plugin, Workspace: workspace,
	}, nil, func(context.Context, string) error { return nil }, nil)
	return err
}
