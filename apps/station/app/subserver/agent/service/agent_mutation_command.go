package service

import (
	"context"
	"crypto/sha256"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
)

const agentMutationCommand = "mutate_agent"

var errAgentMutationReplay = errors.New("original Agent mutation already committed")

func validateAgentMutation(actor string, command *model.AgentMutationCommand) error {
	valid := strings.TrimSpace(actor) != "" && command != nil &&
		strings.TrimSpace(command.GetIdempotencyKey()) != "" && len(command.GetIdempotencyKey()) <= 160
	switch request := command.GetRequest().(type) {
	case *model.AgentMutationCommand_Update:
		valid = valid && request.Update != nil &&
			strings.TrimSpace(request.Update.GetAgentId()) != "" && request.Update.GetVersion() > 0 &&
			request.Update.GetVersion() < (1<<63-1)
	case *model.AgentMutationCommand_Delete:
		valid = valid && request.Delete != nil &&
			strings.TrimSpace(request.Delete.GetAgentId()) != "" &&
			strings.TrimSpace(request.Delete.GetExpectedScopeHash()) != ""
	case *model.AgentMutationCommand_Details:
		patch := request.Details
		valid = valid && patch != nil && strings.TrimSpace(patch.GetAgentId()) != "" &&
			patch.GetExpectedVersion() > 0 && patch.GetExpectedVersion() < (1<<63-1) &&
			(patch.Name != nil || patch.Description != nil || patch.AgentConfigPrompt != nil) &&
			(patch.Name == nil || (strings.TrimSpace(*patch.Name) != "" && len([]rune(*patch.Name)) <= 120)) &&
			(patch.Description == nil || len([]rune(*patch.Description)) <= 2000) &&
			(patch.AgentConfigPrompt == nil || len([]rune(*patch.AgentConfigPrompt)) <= 16000)
	default:
		valid = false
	}
	if !valid {
		return errcode.New(errcode.AgentInvalidRequest, http.StatusBadRequest,
			"authenticated actor, bounded command key and original CAS or reviewed deletion scope are required", nil)
	}
	return nil
}

func readAgentMutationReceipt(db *gorm.DB, actor string, command *model.AgentMutationCommand) (*model.AgentMutationReceipt, error) {
	var stored persistence.RevisionCommand
	err := db.Where("ptid = ? AND command_kind = ? AND idempotency_key = ?",
		actor, agentMutationCommand, command.GetIdempotencyKey()).First(&stored).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	input, err := proto.MarshalOptions{Deterministic: true}.Marshal(command)
	if err != nil {
		return nil, err
	}
	if stored.PayloadHash != sha256BytesHex(input) {
		return nil, errcode.New(errcode.AgentIdempotencyConflict, http.StatusConflict,
			"Agent mutation key has a different request", nil)
	}
	result := &model.AgentMutationReceipt{}
	if err := protojson.Unmarshal([]byte(stored.ResponseJSON), result); err != nil {
		return nil, err
	}
	return result, nil
}

func writeAgentMutationReceipt(tx *gorm.DB, actor string, command *model.AgentMutationCommand, receipt *model.AgentMutationReceipt) error {
	input, err := proto.MarshalOptions{Deterministic: true}.Marshal(command)
	if err != nil {
		return err
	}
	response, err := protojson.Marshal(receipt)
	if err != nil {
		return err
	}
	return tx.Create(&persistence.RevisionCommand{
		ID: generateID("revision"), Ptid: actor, CommandKind: agentMutationCommand,
		IdempotencyKey: command.GetIdempotencyKey(), PayloadHash: sha256BytesHex(input),
		ResponseJSON: string(response), CreatedAt: time.Now().UTC(),
	}).Error
}

func (s *AgentService) MutateAgentCommand(ctx context.Context, actor string, command *model.AgentMutationCommand) (*model.AgentMutationReceipt, error) {
	return s.mutateAgentCommand(ctx, actor, command, nil)
}

// The original AgentService owns all writes. The deletion owner invokes before
// twice, including after external cleanup, and persists the receipt only with
// the final visible deletion. Recovery never reconstructs a deleted object.
func (s *AgentService) mutateAgentCommand(ctx context.Context, actor string, command *model.AgentMutationCommand, guard func(*gorm.DB) error) (*model.AgentMutationReceipt, error) {
	actor = strings.TrimSpace(actor)
	if err := validateAgentMutation(actor, command); err != nil {
		return nil, err
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	result, err := readAgentMutationReceipt(db.WithContext(ctx), actor, command)
	if err != nil || result != nil {
		return result, err
	}
	before := func(tx *gorm.DB) error {
		if tx.Dialector.Name() == "postgres" {
			if err := tx.Exec("SELECT pg_advisory_xact_lock(hashtextextended(?, 0))",
				"agent-mutate:"+actor+":"+command.GetIdempotencyKey()).Error; err != nil {
				return err
			}
		}
		var err error
		result, err = readAgentMutationReceipt(tx, actor, command)
		if err != nil {
			return err
		}
		if result != nil {
			return errAgentMutationReplay
		}
		if guard != nil {
			return guard(tx)
		}
		return nil
	}
	saveUpdated := func(tx *gorm.DB, agent *domain.Agent) error {
		result = &model.AgentMutationReceipt{Result: &model.AgentMutationReceipt_Update{
			Update: &model.UpdateAgentResponse{Agent: AgentToProto(agent)},
		}}
		return writeAgentMutationReceipt(tx, actor, command, result)
	}
	switch request := command.GetRequest().(type) {
	case *model.AgentMutationCommand_Update:
		_, err = s.updateAgent(ctx, agentUpdateOptions(actor, request.Update), before,
			saveUpdated, nil)
	case *model.AgentMutationCommand_Details:
		_, err = s.updateAgent(ctx, domain.AgentUpsertOptions{
			ActorPTID: actor, AgentID: request.Details.GetAgentId(), Version: request.Details.GetExpectedVersion(),
		}, before, saveUpdated, request.Details)
	case *model.AgentMutationCommand_Delete:
		err = s.deleteAgent(ctx, actor, request.Delete.GetAgentId(), before, func(tx *gorm.DB) error {
			result = &model.AgentMutationReceipt{Result: &model.AgentMutationReceipt_Delete{
				Delete: &model.DeleteAgentResponse{Success: true},
			}}
			return writeAgentMutationReceipt(tx, actor, command, result)
		}, request.Delete.GetExpectedScopeHash())
	}
	if err != nil {
		// Read only the winning receipt after any transaction rollback.
		replay, replayErr := readAgentMutationReceipt(db.WithContext(context.WithoutCancel(ctx)), actor, command)
		if replayErr != nil {
			return nil, replayErr
		}
		if replay != nil {
			return replay, nil
		}
		return nil, err
	}
	if result.GetDelete() != nil {
		s.PublishAgentObjectEvent(ctx, domain.EventTypeAgentDeleted, &domain.Agent{
			AgentID: command.GetDelete().GetAgentId(), OwnerActorPTID: actor,
		})
	}
	return result, nil
}

func agentUpdateOptions(actor string, request *model.UpdateAgentRequest) domain.AgentUpsertOptions {
	visibility := domain.AgentVisibilityPrivate
	if request.GetVisibility() == model.AgentVisibility_AGENT_VISIBILITY_WORKSPACE {
		visibility = domain.AgentVisibilityWorkspace
	}
	return domain.AgentUpsertOptions{
		ActorPTID: actor, AgentID: request.GetAgentId(), Version: request.GetVersion(),
		Name: request.GetName(), Title: request.GetTitle(), Description: request.GetDescription(),
		ProviderID: request.GetProviderId(), ModelName: request.GetModelName(),
		Effort: request.GetEffort(), ThinkingMode: domain.ThinkingMode(request.GetThinkingMode()),
		Visibility: visibility, IdentityPrompt: request.GetIdentityPrompt(),
		AgentConfigPrompt: request.GetAgentConfigPrompt(), ConfigJSON: request.GetConfigJson(),
	}
}

func agentUpdateRequestFromRecord(record *persistence.Agent) *model.UpdateAgentRequest {
	agent := persistenceAgentToDomain(record)
	value := AgentToProto(&agent)
	return &model.UpdateAgentRequest{
		AgentId: value.AgentId, Version: value.Version, Name: value.Name, Title: value.Title,
		Description: value.Description, ProviderId: value.ProviderId, ModelName: value.ModelName,
		Effort: value.Effort, ThinkingMode: value.ThinkingMode, Visibility: value.Visibility,
		IdentityPrompt: value.IdentityPrompt, AgentConfigPrompt: value.AgentConfigPrompt, ConfigJson: value.ConfigJson,
	}
}

func lookupAgentMutationCommand(ctx context.Context, db *gorm.DB, actor string, command *model.AgentCommand) (*model.LookupAgentCommandResponse, error) {
	if err := validateAgentMutation(actor, command.GetMutate()); err != nil {
		return nil, err
	}
	if command.GetCommandId() != command.GetMutate().GetIdempotencyKey() {
		return nil, errcode.New(errcode.AgentInvalidRequest, http.StatusBadRequest, "mutation key mismatch", nil)
	}
	input, err := proto.MarshalOptions{Deterministic: true}.Marshal(command)
	if err != nil {
		return nil, err
	}
	hash := sha256.Sum256(input)
	result := &model.LookupAgentCommandResponse{
		CommandId: command.GetCommandId(), CommandPayloadSha256: hash[:],
		Command: proto.Clone(command).(*model.AgentCommand),
		State:   model.AgentCommandLookupState_AGENT_COMMAND_LOOKUP_STATE_NOT_FOUND,
	}
	receipt, err := readAgentMutationReceipt(db.WithContext(ctx), strings.TrimSpace(actor), command.GetMutate())
	if isAgentCommandConflict(err) {
		result.State = model.AgentCommandLookupState_AGENT_COMMAND_LOOKUP_STATE_CONFLICT
		return result, nil
	}
	if err != nil {
		return nil, err
	}
	if receipt != nil {
		result.State = model.AgentCommandLookupState_AGENT_COMMAND_LOOKUP_STATE_COMMITTED
		result.Receipt = &model.LookupAgentCommandResponse_Mutate{Mutate: receipt}
	}
	return result, nil
}
