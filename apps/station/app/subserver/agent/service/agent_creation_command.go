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

const agentCreateCommand = "create_agent"

func validateAgentCreation(actor string, command *model.AgentCreationCommand) error {
	if strings.TrimSpace(actor) == "" || command.GetRequest() == nil ||
		strings.TrimSpace(command.GetIdempotencyKey()) == "" || len(command.GetIdempotencyKey()) > 160 {
		return errcode.New(errcode.AgentInvalidRequest, http.StatusBadRequest,
			"authenticated actor, request and bounded idempotency key are required", nil)
	}
	return nil
}

func readAgentCreationReceipt(tx *gorm.DB, actor string, command *model.AgentCreationCommand) (*model.CreateAgentResponse, error) {
	var stored persistence.RevisionCommand
	err := tx.Where("ptid = ? AND command_kind = ? AND idempotency_key = ?",
		actor, agentCreateCommand, command.GetIdempotencyKey()).First(&stored).Error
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
			"Agent creation key has a different request", nil)
	}
	result := &model.CreateAgentResponse{}
	if err := protojson.Unmarshal([]byte(stored.ResponseJSON), result); err != nil {
		return nil, err
	}
	return result, nil
}

// CreateAgentCommand uses the original createAgentTx and RevisionCommand table.
// The created object and immutable acknowledgement commit or roll back together.
func (s *AgentService) CreateAgentCommand(ctx context.Context, actor string, command *model.AgentCreationCommand) (*model.CreateAgentResponse, error) {
	return s.createAgentCommand(ctx, actor, command, nil)
}

func (s *AgentService) createAgentCommand(ctx context.Context, actor string, command *model.AgentCreationCommand, guard func(*gorm.DB) error) (*model.CreateAgentResponse, error) {
	actor = strings.TrimSpace(actor)
	if err := validateAgentCreation(actor, command); err != nil {
		return nil, err
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	var result *model.CreateAgentResponse
	var createdAgent *domain.Agent
	err = db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		// Serialize the same actor/key even before an Agent exists. The original
		// unique receipt index remains the final arbiter on every SQL backend.
		if tx.Dialector.Name() == "postgres" {
			if err := tx.Exec("SELECT pg_advisory_xact_lock(hashtextextended(?, 0))",
				"agent-create:"+actor+":"+command.GetIdempotencyKey()).Error; err != nil {
				return err
			}
		}
		var err error
		result, err = readAgentCreationReceipt(tx, actor, command)
		if err != nil || result != nil {
			return err
		}
		if guard != nil {
			if err := guard(tx); err != nil {
				return err
			}
		}
		request := command.GetRequest()
		visibility := domain.AgentVisibilityPrivate
		if request.GetVisibility() == model.AgentVisibility_AGENT_VISIBILITY_WORKSPACE {
			visibility = domain.AgentVisibilityWorkspace
		}
		agent, err := s.createAgentTx(ctx, tx, domain.AgentUpsertOptions{
			ActorPTID: actor, Name: request.GetName(), Title: request.GetTitle(),
			Description: request.GetDescription(), ProviderID: request.GetProviderId(),
			ModelName: request.GetModelName(), Effort: request.GetEffort(),
			ThinkingMode: domain.ThinkingMode(request.GetThinkingMode()), Visibility: visibility,
			IdentityPrompt: request.GetIdentityPrompt(), AgentConfigPrompt: request.GetAgentConfigPrompt(),
			ConfigJSON: request.GetConfigJson(),
		})
		if err != nil {
			return err
		}
		result = &model.CreateAgentResponse{Agent: AgentToProto(agent)}
		payload, err := protojson.Marshal(result)
		if err != nil {
			return err
		}
		input, err := proto.MarshalOptions{Deterministic: true}.Marshal(command)
		if err != nil {
			return err
		}
		err = tx.Create(&persistence.RevisionCommand{
			ID: generateID("revision"), Ptid: actor, CommandKind: agentCreateCommand,
			IdempotencyKey: command.GetIdempotencyKey(), PayloadHash: sha256BytesHex(input),
			ResponseJSON: string(payload), CreatedAt: time.Now().UTC(),
		}).Error
		if err == nil {
			createdAgent = agent
		}
		return err
	})
	if err != nil {
		// A concurrent unique-key loser rolled its object back. Read only the
		// winning exact receipt; never retry the mutation with another identity.
		replay, replayErr := readAgentCreationReceipt(db.WithContext(ctx), actor, command)
		if replayErr != nil {
			return nil, replayErr
		}
		if replay != nil {
			return replay, nil
		}
		return nil, err
	}
	if createdAgent != nil {
		s.PublishAgentObjectEvent(ctx, domain.EventTypeAgentCreated, createdAgent)
	}
	return result, nil
}

func lookupAgentCreationCommand(ctx context.Context, db *gorm.DB, actor string, command *model.AgentCommand) (*model.LookupAgentCommandResponse, error) {
	if err := validateAgentCreation(actor, command.GetCreate()); err != nil {
		return nil, err
	}
	if command.GetCommandId() != command.GetCreate().GetIdempotencyKey() {
		return nil, errcode.New(errcode.AgentInvalidRequest, http.StatusBadRequest, "creation key mismatch", nil)
	}
	bytes, err := proto.MarshalOptions{Deterministic: true}.Marshal(command)
	if err != nil {
		return nil, err
	}
	hash := sha256.Sum256(bytes)
	result := &model.LookupAgentCommandResponse{
		CommandId: command.GetCommandId(), CommandPayloadSha256: hash[:],
		Command: proto.Clone(command).(*model.AgentCommand),
		State:   model.AgentCommandLookupState_AGENT_COMMAND_LOOKUP_STATE_NOT_FOUND,
	}
	receipt, err := readAgentCreationReceipt(db.WithContext(ctx), actor, command.GetCreate())
	if isAgentCommandConflict(err) {
		result.State = model.AgentCommandLookupState_AGENT_COMMAND_LOOKUP_STATE_CONFLICT
		return result, nil
	}
	if err != nil {
		return nil, err
	}
	if receipt != nil {
		result.State = model.AgentCommandLookupState_AGENT_COMMAND_LOOKUP_STATE_COMMITTED
		result.Receipt = &model.LookupAgentCommandResponse_Create{Create: receipt}
	}
	return result, nil
}
