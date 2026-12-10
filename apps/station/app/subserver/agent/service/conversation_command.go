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
	"gorm.io/gorm/clause"
)

const conversationCommandKind = "conversation_mutation"

var errConversationCommandReplay = errors.New("original Conversation command already committed")

func validateConversationCommand(actor string, command *model.ConversationCommand) error {
	valid := actor != "" && command != nil && strings.TrimSpace(command.GetIdempotencyKey()) != "" &&
		len(command.GetIdempotencyKey()) <= 160
	validTarget := func(id string, version uint64) bool {
		return strings.TrimSpace(id) != "" && version > 0 && version < 1<<63-1
	}
	switch request := command.GetRequest().(type) {
	case *model.ConversationCommand_Create:
		valid = valid && request.Create != nil && strings.TrimSpace(request.Create.GetAgentId()) != "" &&
			len([]rune(request.Create.GetTitle())) <= 255 &&
			len([]rune(request.Create.GetDescription())) <= 2000
	case *model.ConversationCommand_Update:
		value := request.Update
		valid = valid && value != nil && validTarget(value.GetConversationId(), value.GetExpectedVersion()) &&
			(value.Title == nil || (strings.TrimSpace(*value.Title) != "" && len([]rune(*value.Title)) <= 255)) &&
			(value.Description == nil || len([]rune(*value.Description)) <= 2000) &&
			(value.Title != nil || value.Description != nil || value.ModelName != nil ||
				value.ProviderId != nil || value.ActiveBranchMessageId != nil || len(value.Meta) > 0)
	case *model.ConversationCommand_Archive:
		valid = valid && request.Archive != nil &&
			validTarget(request.Archive.GetConversationId(), request.Archive.GetExpectedVersion())
	case *model.ConversationCommand_Restore:
		valid = valid && request.Restore != nil &&
			validTarget(request.Restore.GetConversationId(), request.Restore.GetExpectedVersion())
	case *model.ConversationCommand_Pin:
		valid = valid && request.Pin != nil && validTarget(request.Pin.GetConversationId(), request.Pin.GetExpectedVersion())
	case *model.ConversationCommand_Reorder:
		targets := request.Reorder.GetTargets()
		valid = valid && len(targets) > 0 && len(targets) <= 5000
		seen := map[string]bool{}
		for _, target := range targets {
			id := target.GetConversationId()
			valid = valid && id == strings.TrimSpace(id) && validTarget(id, target.GetExpectedVersion()) && !seen[id]
			seen[id] = true
		}
	case *model.ConversationCommand_Delete:
		targets := request.Delete.GetTargets()
		valid = valid && len(targets) > 0 && len(targets) <= 200
		seen := map[string]bool{}
		for _, target := range targets {
			id := strings.TrimSpace(target.GetConversationId())
			valid = valid && validTarget(id, target.GetExpectedVersion()) && !seen[id]
			seen[id] = true
		}
	default:
		valid = false
	}
	if !valid {
		return errcode.New(errcode.AgentInvalidRequest, http.StatusBadRequest,
			"authenticated actor, bounded command key and original Conversation request are required", nil)
	}
	return nil
}

func conversationCommandHash(command *model.ConversationCommand) (string, error) {
	bytes, err := proto.MarshalOptions{Deterministic: true}.Marshal(command)
	return sha256BytesHex(bytes), err
}

func readConversationCommandReceipt(db *gorm.DB, actor string, command *model.ConversationCommand) (*model.ConversationCommandReceipt, error) {
	var stored persistence.RevisionCommand
	err := db.Where("ptid = ? AND command_kind = ? AND idempotency_key = ?",
		actor, conversationCommandKind, command.GetIdempotencyKey()).First(&stored).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	hash, err := conversationCommandHash(command)
	if err != nil {
		return nil, err
	}
	if stored.PayloadHash != hash {
		return nil, errcode.New(errcode.AgentIdempotencyConflict, http.StatusConflict,
			"Conversation command key has a different request", nil)
	}
	// A deletion preparation pins the request before irreversible cleanup.
	// It is not a visible deletion receipt. Exact retries resume the original
	// reset fences; a different payload is refused even before final commit.
	if stored.ResponseJSON == "" {
		return nil, nil
	}
	result := &model.ConversationCommandReceipt{}
	if err := protojson.Unmarshal([]byte(stored.ResponseJSON), result); err != nil {
		return nil, err
	}
	return result, nil
}

func reserveConversationCommand(tx *gorm.DB, actor string, command *model.ConversationCommand) error {
	hash, err := conversationCommandHash(command)
	if err != nil {
		return err
	}
	row := &persistence.RevisionCommand{
		ID: generateID("revision"), Ptid: actor, CommandKind: conversationCommandKind,
		IdempotencyKey: command.GetIdempotencyKey(), PayloadHash: hash, CreatedAt: time.Now().UTC(),
	}
	return tx.Clauses(clause.OnConflict{DoNothing: true}).Create(row).Error
}

func writeConversationCommandReceipt(tx *gorm.DB, actor string, command *model.ConversationCommand, result *model.ConversationCommandReceipt) error {
	ids := make([]string, len(result.Conversations))
	for i, conversation := range result.Conversations {
		ids[i] = conversation.GetConversationId()
	}
	tasks, err := taskIDsForConversationsTx(tx, actor, ids)
	if err != nil {
		return err
	}
	for _, conversation := range result.Conversations {
		conversation.TaskId = tasks[conversation.GetConversationId()]
	}
	response, err := protojson.Marshal(result)
	if err != nil {
		return err
	}
	hash, err := conversationCommandHash(command)
	if err != nil {
		return err
	}
	update := tx.Model(&persistence.RevisionCommand{}).
		Where("ptid = ? AND command_kind = ? AND idempotency_key = ? AND payload_hash = ? AND response_json = ?",
			actor, conversationCommandKind, command.GetIdempotencyKey(), hash, "").
		Update("response_json", string(response))
	if update.Error != nil {
		return update.Error
	}
	if update.RowsAffected != 1 {
		return errcode.New(errcode.AgentIdempotencyConflict, http.StatusConflict,
			"Conversation command receipt was already committed", nil)
	}
	return nil
}

// ExecuteConversationCommand composes only original ConversationService owners.
// Deletion keeps both original transaction hooks and external cleanup fences.
func (s *ConversationService) ExecuteConversationCommand(ctx context.Context, actor string,
	command *model.ConversationCommand, runtime *ExternalRuntimeService,
) (*model.ConversationCommandReceipt, error) {
	actor = strings.TrimSpace(actor)
	if err := validateConversationCommand(actor, command); err != nil {
		return nil, err
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	result, err := readConversationCommandReceipt(db.WithContext(ctx), actor, command)
	if err != nil || result != nil {
		return result, err
	}
	before := func(tx *gorm.DB) error {
		if tx.Dialector.Name() == "postgres" {
			if err := tx.Exec("SELECT pg_advisory_xact_lock(hashtextextended(?, 0))",
				"conversation-command:"+actor+":"+command.GetIdempotencyKey()).Error; err != nil {
				return err
			}
		}
		var err error
		result, err = readConversationCommandReceipt(tx, actor, command)
		if err != nil {
			return err
		}
		if result != nil {
			return errConversationCommandReplay
		}
		if err := reserveConversationCommand(tx, actor, command); err != nil {
			return err
		}
		// Also validates a concurrent insert on SQL backends without advisory locks.
		_, err = readConversationCommandReceipt(tx, actor, command)
		return err
	}
	targets := conversationCommandDeletionTargets(command)
	if len(targets) > 0 {
		err = s.deleteConversations(ctx, actor, targets, runtime, before, func(tx *gorm.DB) error {
			result = &model.ConversationCommandReceipt{}
			for _, target := range targets {
				conversation, err := readConversationTx(tx, actor, target.ConversationID)
				if err != nil {
					return err
				}
				result.Conversations = append(result.Conversations, ConversationToProto(conversation))
			}
			return writeConversationCommandReceipt(tx, actor, command, result)
		})
	} else {
		err = db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
			if err := before(tx); err != nil {
				return err
			}
			var conversation *domain.Conversation
			var err error
			switch request := command.GetRequest().(type) {
			case *model.ConversationCommand_Create:
				conversation, err = createConversationTx(tx, actor, "", request.Create)
			case *model.ConversationCommand_Update:
				conversation, err = updateConversationTx(tx, actor, request.Update)
			case *model.ConversationCommand_Archive:
				conversation, err = setConversationStatusTx(tx, actor, request.Archive.GetConversationId(),
					request.Archive.GetExpectedVersion(), domain.ConversationStatusArchived)
			case *model.ConversationCommand_Restore:
				conversation, err = setConversationStatusTx(tx, actor, request.Restore.GetConversationId(),
					request.Restore.GetExpectedVersion(), domain.ConversationStatusActive)
			case *model.ConversationCommand_Pin:
				var pinned *model.Conversation
				pinned, err = pinConversationTx(tx, actor, request.Pin)
				if err != nil {
					return err
				}
				result = &model.ConversationCommandReceipt{Conversations: []*model.Conversation{pinned}}
				return writeConversationCommandReceipt(tx, actor, command, result)
			case *model.ConversationCommand_Reorder:
				var ordered []*model.Conversation
				ordered, err = reorderConversationsTx(tx, actor, request.Reorder)
				if err != nil {
					return err
				}
				result = &model.ConversationCommandReceipt{Conversations: ordered}
				return writeConversationCommandReceipt(tx, actor, command, result)
			}
			if err != nil {
				return err
			}
			result = &model.ConversationCommandReceipt{Conversations: []*model.Conversation{ConversationToProto(conversation)}}
			return writeConversationCommandReceipt(tx, actor, command, result)
		})
	}
	if err != nil {
		replay, replayErr := readConversationCommandReceipt(db.WithContext(context.WithoutCancel(ctx)), actor, command)
		if replayErr != nil {
			return nil, replayErr
		}
		if replay != nil {
			return replay, nil
		}
		return nil, err
	}
	for _, conversation := range result.GetConversations() {
		s.publishConversationChange(ctx, actor, conversation)
	}
	return result, nil
}

func conversationCommandDeletionTargets(command *model.ConversationCommand) []ConversationDeletionTarget {
	var targets []ConversationDeletionTarget
	if request := command.GetArchive(); request != nil && request.GetPermanent() {
		targets = append(targets, ConversationDeletionTarget{
			ConversationID: strings.TrimSpace(request.GetConversationId()), ExpectedVersion: request.GetExpectedVersion(),
		})
	}
	for _, target := range command.GetDelete().GetTargets() {
		targets = append(targets, ConversationDeletionTarget{
			ConversationID: strings.TrimSpace(target.GetConversationId()), ExpectedVersion: target.GetExpectedVersion(),
		})
	}
	return targets
}

func lookupConversationCommand(ctx context.Context, db *gorm.DB, actor string, command *model.AgentCommand) (*model.LookupAgentCommandResponse, error) {
	actor = strings.TrimSpace(actor)
	if err := validateConversationCommand(actor, command.GetConversation()); err != nil {
		return nil, err
	}
	if command.GetCommandId() != command.GetConversation().GetIdempotencyKey() {
		return nil, errcode.New(errcode.AgentInvalidRequest, http.StatusBadRequest, "Conversation key mismatch", nil)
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
	receipt, err := readConversationCommandReceipt(db.WithContext(ctx), actor, command.GetConversation())
	if isAgentCommandConflict(err) {
		result.State = model.AgentCommandLookupState_AGENT_COMMAND_LOOKUP_STATE_CONFLICT
		return result, nil
	}
	if err != nil {
		return nil, err
	}
	if receipt != nil {
		result.State = model.AgentCommandLookupState_AGENT_COMMAND_LOOKUP_STATE_COMMITTED
		result.Receipt = &model.LookupAgentCommandResponse_Conversation{Conversation: receipt}
	}
	return result, nil
}
