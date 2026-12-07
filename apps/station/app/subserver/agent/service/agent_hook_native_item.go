package service

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"strings"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/externalruntime"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
)

// This reference reads the existing Turn event. It is neither a callback which
// can block the CLI nor a second native tool receipt.
type nativeItemHookSource struct {
	EventSeq   int64  `json:"original_event_seq"`
	ItemSHA256 string `json:"original_item_sha256"`
}

func nativeItemHookInvocation(config *TurnConfig, item *cli.NativeItemObservation) string {
	return "native-item-" + hashString(strings.Join([]string{
		config.AttemptID, item.ThreadID, item.TurnID, item.ItemID,
	}, "\x00"))[:48]
}

func nativeItemHookPayload(config *TurnConfig, item *cli.NativeItemObservation,
	original *cli.NativeItemEvent, seq int64,
) *model.AgentHookPayload {
	event, code := "PostToolUse", ""
	if item.Status == "failed" {
		event, code = "PostToolUseFailure", "native_item_failed"
	}
	invocation := nativeItemHookInvocation(config, item)
	payload := agentTurnHookPayload(config, event, "native:"+config.AttemptID+":"+invocation)
	payload.ToolCallId = item.ItemID
	if item.Kind == "command_execution" {
		payload.ToolName = "native_command"
	} else {
		payload.ToolName = "native_file_change"
	}
	// The common event retains the original item and parameter objects. No
	// command, exit status, subcommand outcome or native Turn is synthesized.
	payload.ArgumentsJson = append([]byte(nil), item.Item...)
	payload.ResultJson = append([]byte(nil), original.Params...)
	payload.ErrorCode = code
	payload.NativeExtensionJson, _ = json.Marshal(nativeItemHookSource{
		EventSeq: seq, ItemSHA256: hashBytes(original.Params),
	})
	if proto.Size(payload) > 1<<20 {
		// Retain the exact source reference without truncating native output.
		// The original action journal records non-execution of this judgement.
		payload.ArgumentsJson, payload.ResultJson = nil, nil
		payload.ErrorCode = "hook_event_payload_exceeds_limit"
	}
	return payload
}

func executedNativeItem(item *cli.NativeItemObservation) bool {
	return item != nil && item.Complete && (item.Status == "completed" || item.Status == "failed") &&
		(item.Kind == "command_execution" || item.Kind == "file_change")
}

func nativeItemFromTurnEvent(row *persistence.TurnEvent, config *TurnConfig) (*cli.NativeItemEvent, *cli.NativeItemObservation, error) {
	var event TurnEvent
	var activity externalruntime.Activity
	if row.EventType != "external_activity" || row.TurnID != config.TurnID ||
		row.AttemptID != config.AttemptID || row.ConversationID != config.ConversationID ||
		json.Unmarshal([]byte(row.Payload), &event) != nil ||
		event.TurnID != config.TurnID || event.AttemptID != config.AttemptID ||
		event.ConversationID != config.ConversationID || event.AgentID != config.AgentID ||
		event.Stage != "external_runtime_activity" ||
		json.Unmarshal([]byte(event.Result), &activity) != nil || activity.NativeItem == nil {
		return nil, nil, hookConflict("native post-tool Hook lost its original Turn event")
	}
	item, err := cli.DecodeNativeItem(activity.NativeItem)
	if err != nil || activity.ID != item.ItemID || activity.Kind != item.Kind ||
		activity.Status != item.Status ||
		event.Source != "native-output-"+hashString(config.AttemptID + "\x00" + hashBytes(activity.NativeItem.Params))[:32] {
		return nil, nil, hookConflict("native post-tool Hook changed its original item source")
	}
	return activity.NativeItem, item, nil
}

func (s *TurnService) verifyNativeItemHookPayloadTx(tx *gorm.DB, config *TurnConfig, payload *model.AgentHookPayload, invocation string) error {
	if !isNativeCLISnapshot(config.reviewRuntimeSnapshot) {
		return hookConflict("native item Hook has no original CLI execution")
	}
	var source nativeItemHookSource
	decoder := json.NewDecoder(bytes.NewReader(payload.NativeExtensionJson))
	decoder.DisallowUnknownFields()
	if decoder.Decode(&source) != nil || decoder.Decode(new(any)) != io.EOF || source.EventSeq <= 0 {
		return hookConflict("native item Hook has an invalid original event reference")
	}
	var row persistence.TurnEvent
	if err := tx.Where("turn_id = ? AND attempt_id = ? AND event_seq = ?",
		config.TurnID, config.AttemptID, source.EventSeq).First(&row).Error; err != nil {
		return hookConflict("native item Hook lost its original event")
	}
	original, item, err := nativeItemFromTurnEvent(&row, config)
	if err != nil {
		return err
	}
	if !executedNativeItem(item) || source.ItemSHA256 != hashBytes(original.Params) ||
		invocation != nativeItemHookInvocation(config, item) ||
		!proto.Equal(payload, nativeItemHookPayload(config, item, original, row.EventSeq)) {
		return hookConflict("native post-tool Hook differs from its original executed item")
	}
	_, err = s.nativeArtifactAuthorityTx(tx.Statement.Context, tx, config, item)
	return err
}

// Builtin observation support is separate from a plugin's actual waiting Hook
// callback. An installed plugin never receives both paths for the same event.
func (s *TurnService) nativeItemHookObserverSupported(ctx context.Context, config *TurnConfig) (bool, error) {
	db, err := s.getDB(ctx)
	if err != nil {
		return false, err
	}
	var record persistence.AgentProvider
	if err := db.WithContext(ctx).First(&record, "id = ?", config.ExecutionSelection.GetRecordId()).Error; err != nil {
		return false, err
	}
	if _, installed := runtimeAdapters.resolve(record.Protocol); installed {
		return false, nil
	}
	catalog := providerCatalog(&record)
	if catalog != nil && cli.NativeHookSupported(catalog.CLIArgv, "PostToolUse") &&
		cli.NativeHookSupported(catalog.CLIArgv, "PostToolUseFailure") {
		// This builtin's original MCP callback owns both post events and
		// returns their context to the waiting native loop. Captures still
		// retain the original item, but must not dispatch a second action.
		return false, nil
	}
	return catalog != nil && cli.NativeItemHookObservationSupported(catalog.CLIArgv), nil
}

func (s *TurnService) observeAgentHookNativeItem(ctx context.Context, config *TurnConfig, original *cli.NativeItemEvent) error {
	if len(config.reviewRuntimeSnapshot.GetHookSnapshot().GetRules()) == 0 {
		return nil
	}
	item, err := cli.DecodeNativeItem(original)
	if err != nil || !executedNativeItem(item) {
		return err
	}
	supported, err := s.nativeItemHookObserverSupported(ctx, config)
	if err != nil || !supported {
		return err
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return err
	}
	var payload *model.AgentHookPayload
	invocation := nativeItemHookInvocation(config, item)
	if err := db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := lockAgentHookEventTurnTx(tx, config); err != nil {
			return err
		}
		var rows []persistence.TurnEvent
		if err := tx.Where("turn_id = ? AND attempt_id = ? AND event_type = ?",
			config.TurnID, config.AttemptID, "external_activity").
			Order("event_seq ASC").Find(&rows).Error; err != nil {
			return err
		}
		for index := range rows {
			var projection TurnEvent
			if json.Unmarshal([]byte(rows[index].Payload), &projection) != nil {
				return hookConflict("native activity event is invalid")
			}
			if !strings.HasPrefix(projection.Source, "native-output-") {
				continue // Streaming observations are not completed item sources.
			}
			source, observed, err := nativeItemFromTurnEvent(&rows[index], config)
			if err != nil {
				return err
			}
			if !executedNativeItem(observed) || nativeItemHookInvocation(config, observed) != invocation {
				continue
			}
			if source.Method != original.Method || !bytes.Equal(source.Params, original.Params) {
				return hookConflict("native item completion replay changed its original outcome")
			}
			payload = nativeItemHookPayload(config, observed, source, rows[index].EventSeq)
			return s.verifyNativeItemHookPayloadTx(tx, config, payload, invocation)
		}
		return hookConflict("native post-tool Hook requires its original persisted activity")
	}); err != nil {
		return err
	}
	_, err = s.dispatchAgentHookEventAtNativeInvocation(ctx, config, payload, invocation)
	return err
}
