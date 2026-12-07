package service

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli"
	"github.com/peers-labs/peers-touch/station/app/subserver/channel/secret"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

type nativeRecoveryEntry struct {
	Ticket         *cli.NativeRecoveryTicket
	BindingHomeRef string
	Completed      bool
	ProcessStopped bool
}

type sealedNativeRecoveryJournal struct {
	ActorPTID, AttemptID string
	Envelope             secret.Envelope
}

func nativeRecoveryJournalIdentity(value any) (*cli.NativeRecoveryTicket, error) {
	switch entries := value.(type) {
	case []nativeRecoveryEntry:
		if len(entries) > 0 {
			return entries[0].Ticket, entries[0].Ticket.Validate()
		}
	case []*cli.NativeRecoveryTicket:
		if len(entries) > 0 {
			return entries[0], entries[0].Validate()
		}
	case *[]nativeRecoveryEntry:
		return nativeRecoveryJournalIdentity(*entries)
	case *[]*cli.NativeRecoveryTicket:
		return nativeRecoveryJournalIdentity(*entries)
	default:
		return nil, errors.New("native recovery journal type is invalid")
	}
	return nil, nil
}

func encodeNativeRecoveries(value any) ([]byte, string, error) {
	body, err := json.Marshal(value)
	if err != nil {
		return nil, "", err
	}
	ticket, err := nativeRecoveryJournalIdentity(value)
	if err != nil {
		return nil, "", err
	}
	if ticket != nil {
		envelope, err := secret.Seal(secret.NewEnvKEKProvider(), ticket.ActorPTID,
			secret.PurposeAgentRuntime, "native-recovery:"+ticket.AttemptID, body)
		if err != nil {
			return nil, "", errors.New("native recovery original-attempt journal cannot be encrypted")
		}
		body, err = json.Marshal(sealedNativeRecoveryJournal{
			ActorPTID: ticket.ActorPTID, AttemptID: ticket.AttemptID, Envelope: envelope})
		if err != nil {
			return nil, "", err
		}
	}
	sum := sha256.Sum256(body)
	return body, hex.EncodeToString(sum[:]), nil
}

func decodeNativeRecoveries(body []byte, hash string, value any) error {
	if len(body) == 0 && hash == "" {
		return nil
	}
	sum := sha256.Sum256(body)
	if hash == "" || hex.EncodeToString(sum[:]) != hash {
		return invalidModelSelection("native original recovery journal integrity check failed", nil)
	}
	if bytes.Equal(body, []byte("null")) || bytes.Equal(body, []byte("[]")) {
		return json.Unmarshal(body, value)
	}
	var sealed sealedNativeRecoveryJournal
	if json.Unmarshal(body, &sealed) != nil || sealed.ActorPTID == "" || sealed.AttemptID == "" {
		return invalidModelSelection("native original recovery journal is not an encrypted envelope", nil)
	}
	plaintext, err := secret.Open(secret.NewEnvKEKProvider(), sealed.ActorPTID,
		secret.PurposeAgentRuntime, "native-recovery:"+sealed.AttemptID, sealed.Envelope)
	if err != nil || json.Unmarshal(plaintext, value) != nil {
		return invalidModelSelection("native original recovery journal authentication failed", nil)
	}
	ticket, err := nativeRecoveryJournalIdentity(value)
	if err != nil || ticket == nil || ticket.ActorPTID != sealed.ActorPTID || ticket.AttemptID != sealed.AttemptID {
		return invalidModelSelection("native recovery journal owner differs from its sealed source", nil)
	}
	return nil
}

func (s *ExternalRuntimeService) registerNativeRecovery(ctx context.Context, actor, agent, conversation,
	turnID, attemptID, homeRef string, snapshot *model.RuntimeSnapshot, review bool,
) (*cli.NativeRecoveryTicket, error) {
	var ticket *cli.NativeRecoveryTicket
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		topic, binding, err := loadExternalBindingForUpdate(tx, actor, conversation)
		if err != nil || topic.AgentID != agent || topic.Status == "deleted" {
			return invalidModelSelection("native recovery original Conversation is unavailable", err)
		}
		if err := rejectNativeBindingDeletionFenceTx(tx, conversation); err != nil {
			return err
		}
		var turn persistence.AgentTurn
		status := "running"
		if review {
			status = "completed"
		}
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			First(&turn, "id = ? AND agent_id = ? AND conversation_id = ? AND status = ?",
				turnID, agent, conversation, status).Error; err != nil {
			return invalidModelSelection("native recovery original Turn is unavailable", err)
		}
		var attempt persistence.TurnAttempt
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			First(&attempt, "id = ? AND turn_id = ?", attemptID, turnID).Error; err != nil {
			return err
		}
		original, err := checkedAttemptRuntimeSnapshot(&attempt)
		if err != nil || !proto.Equal(original, snapshot) {
			return invalidModelSelection("native recovery original executor changed", err)
		}
		location, err := checkedNativeExecutionLocation(&attempt)
		if err != nil {
			return err
		}
		key, err := nativeBindingKey(original)
		slot := nativeBindingSlot(binding, key)
		if err != nil || slot == nil || !proto.Equal(slot.ExecutionLocation, location) ||
			(!review && slot.RuntimeHomeRef != homeRef) {
			return invalidModelSelection("native recovery original binding location changed", err)
		}
		if slot.State == model.ExternalRuntimeBindingState_EXTERNAL_RUNTIME_BINDING_STATE_RESET_PREPARED ||
			slot.State == model.ExternalRuntimeBindingState_EXTERNAL_RUNTIME_BINDING_STATE_CLEANUP_FAILED {
			return invalidModelSelection("native recovery binding is under a reset fence", nil)
		}
		ticket, err = cli.NewNativeRecoveryTicket(actor, agent, conversation, attemptID, homeRef,
			attempt.NativeExecutionLocationHash)
		if err != nil {
			return err
		}
		var entries []nativeRecoveryEntry
		if err := decodeNativeRecoveries(attempt.NativeRecoveries, attempt.NativeRecoveriesHash, &entries); err != nil {
			return err
		}
		entries = append(entries, nativeRecoveryEntry{Ticket: ticket, BindingHomeRef: slot.RuntimeHomeRef})
		body, hash, err := encodeNativeRecoveries(entries)
		if err != nil {
			return err
		}
		return tx.Model(&attempt).Updates(map[string]any{
			"native_recoveries": body, "native_recoveries_hash": hash,
		}).Error
	})
	return ticket, err
}

func (s *ExternalRuntimeService) completeNativeRecovery(ctx context.Context, ticket *cli.NativeRecoveryTicket) error {
	if ticket == nil {
		return nil
	}
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		return updateNativeRecoveryEntryTx(tx, ticket, true)
	})
}

func updateNativeRecoveryEntryTx(tx *gorm.DB, ticket *cli.NativeRecoveryTicket, completed bool) error {
	originalTicket := *ticket
	originalTicket.ShutdownConfirmed = false
	var attempt persistence.TurnAttempt
	if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&attempt, "id = ?", ticket.AttemptID).Error; err != nil {
		return err
	}
	var entries []nativeRecoveryEntry
	if err := decodeNativeRecoveries(attempt.NativeRecoveries, attempt.NativeRecoveriesHash, &entries); err != nil {
		return err
	}
	found := false
	for i := range entries {
		if entries[i].Ticket != nil && *entries[i].Ticket == originalTicket {
			entries[i].ProcessStopped, found = true, true
			entries[i].Completed = entries[i].Completed || completed
		}
	}
	if !found {
		return errors.New("native completed recovery differs from its original attempt")
	}
	body, hash, err := encodeNativeRecoveries(entries)
	if err != nil {
		return err
	}
	return tx.Model(&attempt).Updates(map[string]any{"native_recoveries": body, "native_recoveries_hash": hash}).Error
}

func freezeResetNativeRecoveries(tx *gorm.DB, command *persistence.ExternalRuntimeResetCommand) error {
	if command.NativeBindingKey == "" {
		return nil
	}
	location, err := resetCommandNativeLocation(command)
	if err != nil {
		return err
	}
	var attempts []persistence.TurnAttempt
	if err := tx.Table("agent_turn_attempts AS attempts").Select("attempts.*").
		Joins("JOIN agent_turns AS turns ON turns.id = attempts.turn_id").
		Joins("JOIN agent_conversations AS topics ON topics.id = turns.conversation_id").
		Where("topics.id = ? AND topics.actor_ptid = ? AND topics.agent_id = ? AND turns.agent_id = ? "+
			"AND attempts.native_recoveries IS NOT NULL",
			command.ConversationID, command.Ptid, command.AgentID, command.AgentID).
		Order("attempts.id").Find(&attempts).Error; err != nil {
		return err
	}
	var tickets []*cli.NativeRecoveryTicket
	for _, attempt := range attempts {
		var entries []nativeRecoveryEntry
		if err := decodeNativeRecoveries(attempt.NativeRecoveries, attempt.NativeRecoveriesHash, &entries); err != nil {
			return err
		}
		for _, entry := range entries {
			if entry.Completed || entry.BindingHomeRef != command.OldRuntimeHomeRef {
				continue
			}
			ticket := entry.Ticket
			if err := validateNativeRecoveryResetSource(&attempt, command, ticket, location); err != nil {
				return err
			}
			copy := *ticket
			copy.ShutdownConfirmed = entry.ProcessStopped
			tickets = append(tickets, &copy)
		}
	}
	command.NativeRecoveries, command.NativeRecoveriesHash, err = encodeNativeRecoveries(tickets)
	return err
}

func validateNativeRecoveryResetSource(attempt *persistence.TurnAttempt,
	command *persistence.ExternalRuntimeResetCommand, ticket *cli.NativeRecoveryTicket,
	location *model.NativeExecutionLocation,
) error {
	original, err := checkedAttemptRuntimeSnapshot(attempt)
	key, keyErr := nativeBindingKey(original)
	originalLocation, locationErr := checkedNativeExecutionLocation(attempt)
	if ticket.Validate() != nil || ticket.ActorPTID != command.Ptid ||
		ticket.AgentID != command.AgentID || ticket.ConversationID != command.ConversationID ||
		ticket.AttemptID != attempt.ID || ticket.LocationHash != attempt.NativeExecutionLocationHash ||
		err != nil || keyErr != nil || key != command.NativeBindingKey ||
		locationErr != nil || !proto.Equal(originalLocation, location) {
		return invalidModelSelection("reset recovery differs from its original attempt and location", err)
	}
	return nil
}

// Recheck frozen capabilities against the same original rows on every retry,
// including already-stopped work. An encrypted journal is not by itself proof
// that each entry still belongs to this reset's original slot and location.
func validateResetNativeRecoveriesTx(tx *gorm.DB, command *persistence.ExternalRuntimeResetCommand,
	tickets []*cli.NativeRecoveryTicket, location *model.NativeExecutionLocation,
) error {
	if len(tickets) == 0 {
		return nil
	}
	_, _, binding, err := loadResetBindingForUpdate(tx, command)
	if err != nil {
		return err
	}
	if err := validateResetBindingTuple(binding, command); err != nil {
		return err
	}
	seen := make(map[string]bool, len(tickets))
	for _, ticket := range tickets {
		if ticket.Validate() != nil || seen[ticket.ID] {
			return invalidModelSelection("reset recovery identity is invalid or duplicated", nil)
		}
		seen[ticket.ID] = true
		var attempt persistence.TurnAttempt
		if err := tx.Table("agent_turn_attempts AS attempts").Select("attempts.*").
			Joins("JOIN agent_turns AS turns ON turns.id = attempts.turn_id").
			Joins("JOIN agent_conversations AS topics ON topics.id = turns.conversation_id").
			Where("attempts.id = ? AND topics.id = ? AND topics.actor_ptid = ? "+
				"AND topics.agent_id = ? AND turns.agent_id = ?",
				ticket.AttemptID, command.ConversationID, command.Ptid, command.AgentID, command.AgentID).
			First(&attempt).Error; err != nil {
			return invalidModelSelection("reset recovery original attempt is unavailable", err)
		}
		if err := validateNativeRecoveryResetSource(&attempt, command, ticket, location); err != nil {
			return err
		}
		var entries []nativeRecoveryEntry
		if err := decodeNativeRecoveries(attempt.NativeRecoveries, attempt.NativeRecoveriesHash, &entries); err != nil {
			return err
		}
		original := *ticket
		original.ShutdownConfirmed = false
		found := false
		for _, entry := range entries {
			if entry.Ticket != nil && *entry.Ticket == original &&
				entry.BindingHomeRef == command.OldRuntimeHomeRef && entry.ProcessStopped == ticket.ShutdownConfirmed {
				found = true
				break
			}
		}
		if !found {
			return invalidModelSelection("reset recovery differs from its original journal confirmation", nil)
		}
	}
	return nil
}

func (s *ExternalRuntimeService) confirmResetNativeRecovery(ctx context.Context,
	command *persistence.ExternalRuntimeResetCommand, ticketID string,
) error {
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var current persistence.ExternalRuntimeResetCommand
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			First(&current, "id = ? AND reset_fence = ? AND state = ?",
				command.ID, command.ResetFence, persistence.ExternalRuntimeResetPrepared).Error; err != nil {
			return err
		}
		var tickets []*cli.NativeRecoveryTicket
		if err := decodeNativeRecoveries(current.NativeRecoveries, current.NativeRecoveriesHash, &tickets); err != nil {
			return err
		}
		location, err := resetCommandNativeLocation(&current)
		if err != nil {
			return err
		}
		if err := validateResetNativeRecoveriesTx(tx, &current, tickets, location); err != nil {
			return err
		}
		found := false
		for _, ticket := range tickets {
			if ticket.ID == ticketID {
				if err := updateNativeRecoveryEntryTx(tx, ticket, false); err != nil {
					return err
				}
				ticket.ShutdownConfirmed, found = true, true
			}
		}
		if !found {
			return errors.New("native recovery receipt is foreign to the original reset")
		}
		body, hash, err := encodeNativeRecoveries(tickets)
		if err != nil {
			return err
		}
		if err := tx.Model(&current).Updates(map[string]any{"native_recoveries": body, "native_recoveries_hash": hash}).Error; err != nil {
			return err
		}
		command.NativeRecoveries, command.NativeRecoveriesHash = body, hash
		return nil
	})
}
