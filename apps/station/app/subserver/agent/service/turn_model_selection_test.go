package service

import (
	"bytes"
	"context"
	"fmt"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
)

const selectionTestActor = "ptid:person:model-selection"

func modelSelectionFixture(t *testing.T) (*gorm.DB, *TurnService, *TurnAdmissionService) {
	t.Helper()
	t.Cleanup(setupTestCatalog())
	db := openAdmissionTestDB(t, t.Name())
	if err := db.AutoMigrate(&persistence.Agent{}, &persistence.Conversation{},
		&persistence.AgentTurn{}, &persistence.TurnQueueEntry{}, &persistence.AgentTurnAmendment{},
		&persistence.RevisionCommand{}, &persistence.AgentRuntimeDefault{},
		&persistence.BrowserSession{}); err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&persistence.Agent{ID: "agent-1", OwnerActorPTID: selectionTestActor,
		Name: "Model selection", Version: 1}).Error; err != nil {
		t.Fatal(err)
	}
	for _, provider := range []string{"provider-a", "provider-b"} {
		seedTestProvider(t, db, selectionTestActor, provider, true, `{"api_key":"test-only"}`)
		seedTestModel(t, db, selectionTestActor, provider, "shared-model", true, 8192, `["chat","streaming"]`)
	}
	if _, err := NewRuntimeDefaultService().SetRuntimeDefault(context.Background(),
		selectionTestActor, "provider-a", "shared-model", 0); err != nil {
		t.Fatal(err)
	}
	turns := &TurnService{admissionResolver: NewRuntimeAdmissionResolver(NewProviderConfigService(), NewModelConfigService())}
	admissions := NewTurnAdmissionService()
	admissions.db = db
	admissions.SetRequestPreflight(turns.ResolveTurnAdmission)
	return db, turns, admissions
}

func inheritedSelectionRequest(key string) *model.ExecuteTurnRequest {
	return &model.ExecuteTurnRequest{
		AgentId: "agent-1", ConversationId: "conversation-1", UserInput: "original input",
		ClientIdempotencyKey: key,
	}
}

func TestTurnModelSelectionInheritedHomeAndQueueKeepRawIdentity(t *testing.T) {
	db, turns, admissions := modelSelectionFixture(t)
	ctx := context.Background()
	input := inheritedSelectionRequest("home")
	raw := proto.Clone(input).(*model.ExecuteTurnRequest)
	first, created, err := admissions.AdmitNewConversation(ctx, selectionTestActor, input,
		NewConversationAdmission{ConversationID: input.ConversationId}, "")
	if err != nil || !created {
		t.Fatal("inherited Home admission failed", err)
	}
	if !proto.Equal(raw, input) {
		t.Fatal("admission mutated the raw command")
	}
	var topic persistence.Conversation
	if err := db.First(&topic, "id = ?", input.ConversationId).Error; err != nil {
		t.Fatal(err)
	}
	if topic.ProviderID != "" || topic.ModelName != nil {
		t.Fatal("inheritance became a Topic override")
	}
	checkPin := func(turnID string) persistence.AgentTurn {
		t.Helper()
		var turn persistence.AgentTurn
		if err := db.First(&turn, "id = ?", turnID).Error; err != nil {
			t.Fatal(err)
		}
		if turn.AdmittedProviderID != "provider-a" || turn.AdmittedModelID != "shared-model" ||
			turn.AdmittedSelectionSource != modelSelectionDefault {
			t.Fatalf("admitted default lost its exact identity: %+v", turn)
		}
		var provider persistence.AgentProvider
		if err := db.Where("name = ?", "provider-a").First(&provider).Error; err != nil {
			t.Fatal(err)
		}
		execution, err := persistence.UnmarshalExecutionSelection(turn.AdmittedExecutionSelection)
		if err != nil || execution.GetKind() != model.ExecutionSelectionKind_EXECUTION_SELECTION_KIND_MODEL ||
			execution.GetRecordId() != provider.ID || execution.GetModelId() != turn.AdmittedModelID {
			t.Fatal("legacy selection was not frozen to its actual record", err)
		}
		return turn
	}
	checkPin(first.GetTurnId())
	queuedInput := inheritedSelectionRequest("queued")
	queuedInput.AdmissionIntent = model.TurnAdmissionIntent_TURN_ADMISSION_INTENT_QUEUE_ONLY
	queuedRaw := proto.Clone(queuedInput).(*model.ExecuteTurnRequest)
	payload, err := proto.MarshalOptions{Deterministic: true}.Marshal(queuedRaw)
	if err != nil {
		t.Fatal(err)
	}
	queued, err := admissions.Admit(ctx, selectionTestActor, queuedInput)
	if err != nil || queued.GetStatus() != model.TurnAdmissionStatus_TURN_ADMISSION_STATUS_QUEUED {
		t.Fatal("inherited queue admission failed", err)
	}
	pin := checkPin(queued.GetTurnId())
	if !proto.Equal(queuedRaw, queuedInput) || pin.AdmissionPayloadHash != sha256BytesHex(payload) {
		t.Fatal("frozen execution changed the original request hash")
	}
	if _, err := NewRuntimeDefaultService().SetRuntimeDefault(ctx, selectionTestActor,
		"provider-b", "shared-model", 1); err != nil {
		t.Fatal(err)
	}
	// STARTED and QUEUED use the same original Turn pin after the default changes.
	config := &TurnConfig{ActorID: selectionTestActor, AgentID: "agent-1",
		ConversationID: "conversation-1", PrecreatedTurnID: first.GetTurnId()}
	if err := turns.resolveAgentDefaults(ctx, config); err != nil ||
		config.Provider != "provider-a" || config.Model != "shared-model" {
		t.Fatal("started Turn selected today's default", err)
	}
	if replay, err := admissions.Admit(ctx, selectionTestActor, queuedRaw); err != nil ||
		replay.GetTurnId() != queued.GetTurnId() {
		t.Fatal("original inherited command did not replay", err)
	}
	edited, err := admissions.Edit(ctx, selectionTestActor, &model.EditQueuedTurnRequest{
		ConversationId: "conversation-1", QueueEntryId: queued.GetQueueEntry().GetQueueEntryId(),
		UserInput: "edited input", IdempotencyKey: "edit", ExpectedEntryRevision: 1,
		ExpectedConversationVersion: queued.GetConversationVersion(),
	})
	if err != nil || edited.GetEntry().GetAdmittedTurnId() != queued.GetTurnId() {
		t.Fatal("queue edit failed", err)
	}
	if err := db.Model(&persistence.AgentTurn{}).Where("id = ?", first.GetTurnId()).Update("status", "completed").Error; err != nil {
		t.Fatal(err)
	}
	promoted, err := admissions.AdmitNext(ctx, selectionTestActor, "conversation-1")
	if err != nil || promoted == nil || promoted.Request.GetProvider() != "provider-a" ||
		promoted.Request.GetModel() != "shared-model" || promoted.Request.GetUserInput() != "edited input" {
		t.Fatal("queue promotion reselected the model or lost the edit", err)
	}
	if checkPin(queued.GetTurnId()).AdmissionPayloadHash != pin.AdmissionPayloadHash {
		t.Fatal("queue edit changed the original command identity")
	}
}

func TestTurnModelSelectionTransactionRevalidatesOriginalRecord(t *testing.T) {
	for _, source := range []string{modelSelectionDefault, modelSelectionTopic, modelSelectionExplicit} {
		for _, mutation := range []string{"recreated", "station-shadow", "disabled", "kind-change", "ai-revoked"} {
			t.Run(source+"/"+mutation, func(t *testing.T) {
				db, turns, admissions := modelSelectionFixture(t)
				ctx := context.Background()
				input := inheritedSelectionRequest(t.Name())
				if source == modelSelectionTopic {
					modelName := "shared-model"
					if err := db.Create(&persistence.Conversation{ID: input.ConversationId,
						AgentID: input.AgentId, ActorPTID: selectionTestActor, Status: "active", Version: 1,
						ProviderID: "provider-a", ModelName: &modelName}).Error; err != nil {
						t.Fatal(err)
					}
				}
				if source == modelSelectionExplicit {
					input.Provider, input.Model = proto.String("provider-b"), proto.String("shared-model")
				}
				raw := proto.Clone(input)
				admissions.SetRequestPreflight(func(ctx context.Context, actor string, request *model.ExecuteTurnRequest) (*TurnModelSelection, error) {
					selection, err := turns.ResolveTurnAdmission(ctx, actor, request)
					if err != nil {
						return nil, err
					}
					switch mutation {
					case "recreated":
						err = db.Where("id = ?", selection.RecordID).Delete(&persistence.AgentProvider{}).Error
						if err == nil {
							seedTestProvider(t, db, actor, selection.ProviderID, true, `{"api_key":"replacement"}`)
						}
					case "station-shadow":
						err = db.Create(&persistence.AgentProvider{ID: "new-station-owner",
							Name: selection.ProviderID, Scope: ProviderScopeStation, RuntimeKind: "http", Enabled: true}).Error
					case "disabled":
						err = db.Model(&persistence.AgentProvider{}).Where("id = ?", selection.RecordID).Update("enabled", false).Error
					case "kind-change":
						err = db.Model(&persistence.AgentProvider{}).Where("id = ?", selection.RecordID).Update("runtime_kind", providerRuntimeCLI).Error
					case "ai-revoked":
						err = db.Model(&persistence.ProviderPolicy{}).Where("id = ?", "station").
							Updates(map[string]interface{}{"ai_all_actors": false, "ai_actor_ptids": "[]"}).Error
					}
					return selection, err
				})
				var err error
				if source == modelSelectionTopic {
					_, err = admissions.Admit(ctx, selectionTestActor, input)
				} else {
					_, _, err = admissions.AdmitNewConversation(ctx, selectionTestActor, input,
						NewConversationAdmission{ConversationID: input.ConversationId}, "")
				}
				if err == nil {
					t.Fatal("changed execution authority was admitted")
				}
				var count int64
				if err := db.Model(&persistence.AgentTurn{}).Count(&count).Error; err != nil || count != 0 {
					t.Fatal("rejected execution persisted a Turn", err)
				}
				if !proto.Equal(raw, input) {
					t.Fatal("failed identity validation rewrote the raw request")
				}
			})
		}
	}
}

func TestTurnModelSelectionRejectsPartialUnavailableAndChangedDefault(t *testing.T) {
	for _, scenario := range []string{"partial-topic", "disabled-model", "default-race", "other-account"} {
		t.Run(scenario, func(t *testing.T) {
			db, turns, admissions := modelSelectionFixture(t)
			ctx := context.Background()
			input := inheritedSelectionRequest(scenario)
			raw := proto.Clone(input)
			actor := selectionTestActor
			switch scenario {
			case "partial-topic":
				if err := db.Create(&persistence.Conversation{ID: input.ConversationId, AgentID: input.AgentId,
					ActorPTID: actor, Status: "active", Version: 1, ProviderID: "provider-b"}).Error; err != nil {
					t.Fatal(err)
				}
			case "disabled-model":
				db.Model(&persistence.AgentModel{}).Where("provider_id = ?", "provider-a").Update("enabled", false)
			case "default-race":
				admissions.SetRequestPreflight(func(ctx context.Context, actor string, request *model.ExecuteTurnRequest) (*TurnModelSelection, error) {
					selection, err := turns.ResolveTurnAdmission(ctx, actor, request)
					if err == nil {
						_, err = NewRuntimeDefaultService().SetRuntimeDefault(ctx, actor, "provider-b", "shared-model", 1)
					}
					return selection, err
				})
			case "other-account":
				actor = "ptid:person:another-account"
			}
			if _, _, err := admissions.AdmitNewConversation(ctx, actor, input,
				NewConversationAdmission{ConversationID: input.ConversationId}, ""); err == nil {
				t.Fatal("invalid inherited selection was accepted")
			}
			if !proto.Equal(raw, input) {
				t.Fatal("rejected selection changed the raw request")
			}
			var count int64
			if err := db.Model(&persistence.AgentTurn{}).Count(&count).Error; err != nil || count != 0 {
				t.Fatal("rejected selection persisted a Turn", err)
			}
		})
	}
}

func TestTurnModelSelectionDirectBindingAdvancesAcrossTwoTurns(t *testing.T) {
	for _, source := range []string{modelSelectionTopic, modelSelectionDefault, modelSelectionExplicit} {
		t.Run(source, func(t *testing.T) {
			db := openRuntimeAuthorityDB(t, t.Name())
			seedRuntimeAuthorityRows(t, db, "turn-1", "attempt-1")
			service := &TurnService{}
			persistConnectionTestAdmission(t, service, runtimeAuthorityConfig("turn-1", "attempt-1"),
				runtimeAuthorityAdmission("provider-1", "shared-model", 1))
			original := readConnectionTestAttempt(t, db, "attempt-1")
			for index := 2; index <= 3; index++ {
				turnID, attemptID := fmt.Sprintf("turn-%d", index), fmt.Sprintf("attempt-%d", index)
				seedRuntimeAuthorityAttempt(t, db, turnID, attemptID)
				if err := db.Model(&persistence.AgentTurn{}).Where("id = ?", turnID).Updates(map[string]interface{}{
					"admitted_provider_id": "provider-2", "admitted_model_id": "shared-model",
					"admitted_selection_source": source, "admission_payload_hash": "verified-command",
				}).Error; err != nil {
					t.Fatal(err)
				}
				config := runtimeAuthorityConfig(turnID, attemptID)
				config.PrecreatedTurnID = turnID
				next := runtimeAuthorityAdmission("provider-2", "shared-model", index)
				err := service.persistRuntimeAuthority(context.Background(), config, next,
					runtimeAuthorityReadiness(config, next), 11)
				if source == modelSelectionExplicit {
					if err == nil {
						t.Fatal("caller-only tuple advanced the existing binding")
					}
					break
				}
				if err != nil {
					t.Fatal("approved model choice failed", err)
				}
				snapshot, err := checkedAttemptRuntimeSnapshot(ptrConnectionAttempt(t, db, attemptID))
				if err != nil || snapshot.GetProviderId() != "provider-2" || snapshot.GetModelId() != "shared-model" {
					t.Fatal("new attempt did not keep exact model choice", err)
				}
			}
			preserved := readConnectionTestAttempt(t, db, original.ID)
			if !bytes.Equal(original.RuntimeSnapshot, preserved.RuntimeSnapshot) ||
				original.RuntimeSnapshotHash != preserved.RuntimeSnapshotHash {
				t.Fatal("model switch changed original history")
			}
		})
	}
}

func TestTurnModelSelectionQueueRejectsRevokedOrUnprovablePin(t *testing.T) {
	for _, scenario := range []string{"revoked", "missing-tuple", "changed-tuple"} {
		t.Run(scenario, func(t *testing.T) {
			db, _, admissions := modelSelectionFixture(t)
			ctx := context.Background()
			first, _, err := admissions.AdmitNewConversation(ctx, selectionTestActor,
				inheritedSelectionRequest("home"), NewConversationAdmission{ConversationID: "conversation-1"}, "")
			if err != nil {
				t.Fatal(err)
			}
			input := inheritedSelectionRequest("queue")
			input.AdmissionIntent = model.TurnAdmissionIntent_TURN_ADMISSION_INTENT_QUEUE_ONLY
			queued, err := admissions.Admit(ctx, selectionTestActor, input)
			if err != nil {
				t.Fatal(err)
			}
			var before persistence.TurnQueueEntry
			if err := db.First(&before, "id = ?", queued.GetQueueEntry().GetQueueEntryId()).Error; err != nil {
				t.Fatal(err)
			}
			switch scenario {
			case "revoked":
				if err := db.Model(&persistence.AgentModel{}).Where("provider_id = ?", "provider-a").Update("enabled", false).Error; err != nil {
					t.Fatal(err)
				}
			default:
				var frozen model.ExecuteTurnRequest
				if err := proto.Unmarshal(before.RequestPayload, &frozen); err != nil {
					t.Fatal(err)
				}
				if scenario == "missing-tuple" {
					frozen.Provider, frozen.Model = nil, nil
				} else {
					frozen.Provider = proto.String("provider-b")
				}
				payload, err := proto.Marshal(&frozen)
				if err != nil {
					t.Fatal(err)
				}
				if err := db.Model(&before).Update("request_payload", payload).Error; err != nil {
					t.Fatal(err)
				}
				before.RequestPayload = payload
			}
			if err := db.Model(&persistence.AgentTurn{}).Where("id = ?", first.GetTurnId()).Update("status", "completed").Error; err != nil {
				t.Fatal(err)
			}
			if promoted, err := admissions.AdmitNext(ctx, selectionTestActor, "conversation-1"); err == nil || promoted != nil {
				t.Fatal("invalid queued selection was promoted")
			}
			var after persistence.TurnQueueEntry
			if err := db.First(&after, "id = ?", before.ID).Error; err != nil {
				t.Fatal(err)
			}
			if !bytes.Equal(after.RequestPayload, before.RequestPayload) ||
				after.AdmissionPayloadHash != before.AdmissionPayloadHash || after.AdmittedTurnID != before.AdmittedTurnID ||
				after.Status != queueStatusPending || after.AdmissionErrorCode == "" {
				t.Fatal("rejection lost original queued identity or input")
			}
		})
	}
}

func TestTurnModelSelectionRetryHydratesOriginalAttempt(t *testing.T) {
	for _, execution := range []string{"http", "cli-default", "cli-model"} {
		t.Run(execution, func(t *testing.T) {
			scenarios := []string{"original", "rejected-admission", "foreign-actor", "wrong-turn",
				"changed-tuple", "changed-model", "corrupt-snapshot"}
			if execution != "http" {
				scenarios = append(scenarios, "changed-record", "changed-target", "changed-kind")
			} else {
				scenarios = append(scenarios, "missing-http-model")
			}
			for _, scenario := range scenarios {
				t.Run(scenario, func(t *testing.T) {
					db := openRuntimeAuthorityDB(t, t.Name())
					seedRuntimeAuthorityRows(t, db, "turn-1", "attempt-1")
					turns := &TurnService{}
					admission := runtimeAuthorityAdmission("provider-1", "shared-model", 1)
					if execution != "http" {
						admission = nativeSlotAdmission("provider-1", nativeSlotRecordA)
						if execution == "cli-model" {
							admission.ModelID = "shared-model"
							admission.ExecutionSelection.ModelId = admission.ModelID
						}
						persistNativeSlotTurn(t, db, 1, admission)
					} else {
						persistConnectionTestAdmission(t, turns, runtimeAuthorityConfig("turn-1", "attempt-1"), admission)
					}
					original := readConnectionTestAttempt(t, db, "attempt-1")
					if err := db.Create(&persistence.TurnAttempt{
						ID: "attempt-2", TurnID: "turn-1", AttemptIndex: 2, Status: "running",
					}).Error; err != nil {
						t.Fatal(err)
					}
					if err := db.Model(&persistence.Conversation{}).Where("id = ?", "conversation-1").
						Updates(map[string]interface{}{"provider_id": "provider-new", "model_name": "model-new"}).Error; err != nil {
						t.Fatal(err)
					}
					config := runtimeAuthorityConfig("turn-1", "attempt-2")
					config.ExistingTurnID = "turn-1"
					config.Provider, config.Model = "", ""
					switch scenario {
					case "rejected-admission":
						if err := db.Model(&persistence.TurnAttempt{}).Where("id = ?", "attempt-2").
							Update("status", "failed").Error; err != nil {
							t.Fatal(err)
						}
						config.AttemptID = "attempt-3"
						if err := db.Create(&persistence.TurnAttempt{
							ID: "attempt-3", TurnID: "turn-1", AttemptIndex: 3, Status: "running",
						}).Error; err != nil {
							t.Fatal(err)
						}
					case "foreign-actor":
						config.ActorID = "ptid:person:foreign"
					case "wrong-turn":
						config.TurnID = "turn-foreign"
					case "changed-tuple":
						config.Provider, config.Model = "provider-new", "model-new"
					case "changed-model":
						config.Model = "model-new"
					case "missing-http-model":
						snapshot, err := checkedAttemptRuntimeSnapshot(&original)
						if err != nil {
							t.Fatal(err)
						}
						snapshot.ModelId = ""
						encoded, err := persistence.MarshalRuntimeSnapshot(snapshot)
						if err != nil {
							t.Fatal(err)
						}
						hash, err := runtimeSnapshotHash(snapshot)
						if err != nil {
							t.Fatal(err)
						}
						if err := db.Model(&persistence.TurnAttempt{}).Where("id = ?", original.ID).
							Updates(map[string]interface{}{"runtime_snapshot": encoded, "runtime_snapshot_hash": hash}).Error; err != nil {
							t.Fatal(err)
						}
					case "changed-record":
						config.ExecutionSelection = cloneExecutionSelection(admission.ExecutionSelection)
						config.ExecutionSelection.RecordId = nativeSlotRecordB
					case "changed-target":
						config.ExecutionSelection = cloneExecutionSelection(admission.ExecutionSelection)
						config.ExecutionSelection.TargetId = "other-target"
					case "changed-kind":
						config.ExecutionSelection = &model.ExecutionSelection{
							Kind:     model.ExecutionSelectionKind_EXECUTION_SELECTION_KIND_MODEL,
							RecordId: nativeSlotRecordA, ModelId: "shared-model",
						}
					case "corrupt-snapshot":
						if err := db.Model(&persistence.TurnAttempt{}).Where("id = ?", original.ID).
							Update("runtime_snapshot_hash", "wrong").Error; err != nil {
							t.Fatal(err)
						}
					}
					err := turns.resolveTurnModelSelection(context.Background(), db, config)
					if scenario != "original" && scenario != "rejected-admission" {
						if err == nil {
							t.Fatal("retry accepted foreign or contradictory original authority")
						}
						return
					}
					if err != nil || config.Provider != admission.ProviderID || config.Model != admission.ModelID ||
						!proto.Equal(config.ExecutionSelection, admission.ExecutionSelection) {
						t.Fatal("retry did not hydrate the original model identity", err)
					}
					preserved := readConnectionTestAttempt(t, db, original.ID)
					if !bytes.Equal(preserved.RuntimeSnapshot, original.RuntimeSnapshot) ||
						preserved.RuntimeSnapshotHash != original.RuntimeSnapshotHash {
						t.Fatal("retry changed original runtime evidence")
					}
				})
			}
		})
	}
}

func TestTurnModelSelectionDifferentDefaultCannotAmendActiveModel(t *testing.T) {
	_, _, admissions := modelSelectionFixture(t)
	ctx := context.Background()
	first, _, err := admissions.AdmitNewConversation(ctx, selectionTestActor,
		inheritedSelectionRequest("home"), NewConversationAdmission{ConversationID: "conversation-1"}, "")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := NewRuntimeDefaultService().SetRuntimeDefault(ctx, selectionTestActor, "provider-b", "shared-model", 1); err != nil {
		t.Fatal(err)
	}
	next, err := admissions.Admit(ctx, selectionTestActor, inheritedSelectionRequest("different-model"))
	if err != nil || next.GetStatus() != model.TurnAdmissionStatus_TURN_ADMISSION_STATUS_QUEUED ||
		next.GetTurnId() == first.GetTurnId() {
		t.Fatal("different model was folded into the active Turn", err)
	}
}

func TestTurnModelSelectionDoesNotHideOtherRuntimeChanges(t *testing.T) {
	for _, scenario := range []string{"retry", "agent-version", "thinking", "profile", "external", "same-provider-drift", "wrong-turn", "wrong-account"} {
		t.Run(scenario, func(t *testing.T) {
			db := openRuntimeAuthorityDB(t, t.Name())
			seedRuntimeAuthorityRows(t, db, "turn-1", "attempt-1")
			config := runtimeAuthorityConfig("turn-1", "attempt-1")
			config.PrecreatedTurnID = config.TurnID
			if err := db.Model(&persistence.AgentTurn{}).Where("id = ?", config.TurnID).Updates(map[string]interface{}{
				"admitted_provider_id": "provider-2", "admitted_model_id": "shared-model",
				"admitted_selection_source": modelSelectionTopic, "admission_payload_hash": "verified-command",
			}).Error; err != nil {
				t.Fatal(err)
			}
			bound := newRuntimeSnapshot(runtimeAuthorityAdmission("provider-1", "shared-model", 1), "11", config.ThinkingMode)
			candidate := newRuntimeSnapshot(runtimeAuthorityAdmission("provider-2", "shared-model", 2), "11", config.ThinkingMode)
			switch scenario {
			case "retry":
				config.ExistingTurnID = config.TurnID
			case "agent-version":
				candidate.AgentConfigVersion = "12"
			case "thinking":
				candidate.ThinkingMode = "enabled"
			case "profile":
				candidate.RuntimeProfileId = "another-profile"
			case "external":
				candidate.RuntimeKind = model.RuntimeKind_RUNTIME_KIND_EXTERNAL_AGENT
			case "same-provider-drift":
				bound.ProviderId, bound.ModelId = candidate.ProviderId, "old-model"
				candidate.ProviderConfigVersion = "8"
			case "wrong-turn":
				config.PrecreatedTurnID = "other-turn"
			case "wrong-account":
				config.ActorID = "ptid:person:other"
			}
			advance, err := directSelectionAdvancesBindingTx(db, config, bound, candidate)
			if advance || (scenario == "wrong-account" && err == nil) {
				t.Fatal("selection bypassed another runtime authority")
			}
		})
	}
}

func ptrConnectionAttempt(t *testing.T, db *gorm.DB, id string) *persistence.TurnAttempt {
	attempt := readConnectionTestAttempt(t, db, id)
	return &attempt
}
