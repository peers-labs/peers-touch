package service

import (
	"context"
	"strings"

	runtimev1 "github.com/peers-labs/peers-touch/packages/sdk/go/runtime/v1"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
)

func nativeHookInvocationID(request *runtimev1.NativeHookRequest) (string, error) {
	key, err := runtimev1.NativeRPCRequestIdentity(request.GetId())
	if err != nil {
		return "", err
	}
	return "native-hook-" + hashString(request.ExecutionRequestId + "\x00" + key)[:48], nil
}

func nativeAgentHookPayload(config *TurnConfig, request *runtimev1.NativeHookRequest) (*model.AgentHookPayload, string, error) {
	invocation, err := nativeHookInvocationID(request)
	if err != nil {
		return nil, "", err
	}
	source, err := protojson.Marshal(request)
	if err != nil {
		return nil, "", err
	}
	payload := agentTurnHookPayload(config, request.Event, "native:"+config.AttemptID+":"+invocation)
	payload.ToolCallId, payload.ToolName = request.ItemId, request.ToolName
	payload.ArgumentsJson = append([]byte(nil), request.ArgumentsJson...)
	payload.ResultJson = append([]byte(nil), request.ResultJson...)
	payload.ErrorCode, payload.SubSessionId = request.ErrorCode, request.SubSessionId
	payload.NativeExtensionJson = source
	return payload, invocation, nil
}

func (s *TurnService) verifyNativeHookPayloadTx(tx *gorm.DB, config *TurnConfig, payload *model.AgentHookPayload, invocation string) error {
	if strings.HasPrefix(invocation, "native-item-") {
		return s.verifyNativeItemHookPayloadTx(tx, config, payload, invocation)
	}
	if !isNativeCLISnapshot(config.reviewRuntimeSnapshot) || invocation == "" {
		return hookConflict("native Hook has no admitted executor")
	}
	var record persistence.AgentProvider
	if err := tx.First(&record, "id = ?", config.ExecutionSelection.GetRecordId()).Error; err != nil {
		return err
	}
	adapter, ok := runtimeAdapters.resolve(record.Protocol)
	request := &runtimev1.NativeHookRequest{}
	if protojson.Unmarshal(payload.NativeExtensionJson, request) != nil {
		return hookConflict("native Hook callback has no original source")
	}
	var descriptor *runtimev1.DescribeResponse
	if ok {
		descriptor = adapter.descriptor
	} else {
		catalog := providerCatalog(&record)
		if catalog == nil || !cli.NativeHookSupported(catalog.CLIArgv, request.Event) ||
			request.ExecutionRequestId != config.AttemptID {
			return hookConflict("native Hook has no admitted original invocation")
		}
		original, err := cli.DecodeNativeHookRequest(config.AttemptID, request.NativeParams)
		if err != nil || !proto.Equal(original, request) {
			return hookConflict("native Hook changed its original MCP source")
		}
		descriptor = &runtimev1.DescribeResponse{
			NativeHookEvents: []string{request.Event},
		}
		if agentHookCanBlock(request.Event) {
			descriptor.NativeBlockingHookEvents = []string{request.Event}
		}
	}
	if runtimev1.ValidateNativeHookRequest(request, descriptor) != nil ||
		!runtimev1.NativeHookSupported(descriptor, request.Event, agentHookCanBlock(request.Event)) {
		return hookConflict("native Hook callback is outside the declared event protocol")
	}
	if !ok {
		if _, err := s.nativeArtifactAuthorityTx(tx.Statement.Context, tx, config,
			&cli.NativeItemObservation{ThreadID: request.ThreadId, TurnID: request.TurnId, ItemID: request.ItemId}); err != nil {
			return err
		}
	}
	var conversation persistence.Conversation
	if err := tx.Where("id = ? AND actor_ptid = ? AND agent_id = ? AND status <> ?",
		config.ConversationID, config.ActorID, config.AgentID, "deleted").First(&conversation).Error; err != nil {
		return hookConflict("native Hook lost its original Conversation")
	}
	binding, err := persistence.UnmarshalConversationRuntimeBinding(conversation.RuntimeBinding)
	if err != nil || binding.GetExternalSessionId() != request.ThreadId {
		return hookConflict("native Hook belongs to another original session")
	}
	expected, originalInvocation, err := nativeAgentHookPayload(config, request)
	if err != nil || originalInvocation != invocation || !proto.Equal(expected, payload) {
		return hookConflict("native Hook changed its original common payload")
	}
	return nil
}

// This handler returns a judgement to the executor's actual waiting callback.
// It never executes a native tool or substitutes the original permission owner.
func (s *TurnService) dispatchExternalRuntimeHook(ctx context.Context, config *TurnConfig,
	request *runtimev1.NativeHookRequest,
) (*runtimev1.NativeHookDecision, error) {
	if request == nil || config == nil {
		return nil, hookRequestError("native Hook requires its active original execution")
	}
	if err := s.validatePinnedRuntimeAuthority(ctx, config); err != nil {
		return nil, err
	}
	payload, invocation, err := nativeAgentHookPayload(config, request)
	if err != nil {
		return nil, err
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	if err := db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := lockAgentHookEventTurnTx(tx, config); err != nil {
			return err
		}
		return s.verifyNativeHookPayloadTx(tx, config, payload, invocation)
	}); err != nil {
		return nil, err
	}
	outcome, err := s.dispatchAgentHookEventAtNativeInvocation(ctx, config, payload, invocation)
	if err != nil {
		return nil, err
	}
	return &runtimev1.NativeHookDecision{Id: append([]byte(nil), request.Id...),
		Decision: outcome.Decision, Reason: outcome.Reason, AdditionalContext: outcome.AdditionalContext}, nil
}
