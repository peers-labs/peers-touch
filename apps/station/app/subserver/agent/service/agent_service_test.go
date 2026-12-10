package service

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"reflect"
	"strconv"
	"sync"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"gorm.io/gorm"
)

type recordingAgentEventBus struct {
	mu     sync.Mutex
	events []domain.DomainEvent
}

func (b *recordingAgentEventBus) Publish(_ context.Context, event domain.DomainEvent) error {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.events = append(b.events, event)
	return nil
}

func (b *recordingAgentEventBus) Subscribe(string, domain.EventHandler) {}

func (b *recordingAgentEventBus) SubscribeAll(domain.EventHandler) {}

func (b *recordingAgentEventBus) Unsubscribe(string, domain.EventHandler) {}

func (b *recordingAgentEventBus) snapshot() []domain.DomainEvent {
	b.mu.Lock()
	defer b.mu.Unlock()
	return append([]domain.DomainEvent(nil), b.events...)
}

func TestAgentNameIsUniqueWithinOneActor(t *testing.T) {
	db := openAgentServiceTestDB(t, "agent_name_unique")
	service := NewAgentService()
	existing := seedAgentServiceTestAgent(t, db)

	_, err := service.createAgentTx(
		context.Background(),
		db,
		domain.AgentUpsertOptions{
			ActorPTID: existing.OwnerActorPTID,
			Name:      existing.Name,
		},
	)
	if !isAgentServiceError(err, errcode.AgentNameConflict) {
		t.Fatalf("same-actor duplicate name error = %v", err)
	}

	created, err := service.createAgentTx(
		context.Background(),
		db,
		domain.AgentUpsertOptions{
			ActorPTID: "ptid:person:other",
			Name:      existing.Name,
		},
	)
	if err != nil {
		t.Fatalf("different actor should reuse name: %v", err)
	}
	if created.Name != existing.Name {
		t.Fatalf("created name = %q, want %q", created.Name, existing.Name)
	}
}

func TestAgentRenameRejectsSameActorNameConflict(t *testing.T) {
	db := openAgentServiceTestDB(t, "agent_rename_name_unique")
	service := NewAgentService()
	existing := seedAgentServiceTestAgent(t, db)
	second, err := service.createAgentTx(
		context.Background(),
		db,
		domain.AgentUpsertOptions{
			ActorPTID: existing.OwnerActorPTID,
			Name:      "Second Agent",
		},
	)
	if err != nil {
		t.Fatalf("create second agent: %v", err)
	}

	_, err = service.UpdateAgent(context.Background(), domain.AgentUpsertOptions{
		ActorPTID: existing.OwnerActorPTID,
		AgentID:   second.AgentID,
		Name:      existing.Name,
		Version:   second.Version,
	})
	if !isAgentServiceError(err, errcode.AgentNameConflict) {
		t.Fatalf("rename conflict error = %v", err)
	}
}

func TestAgentUpdateRebasesLiveBindingsAndPublishesInvalidation(t *testing.T) {
	db := openAgentServiceTestDB(t, "agent_update_binding_rebase")
	service := NewAgentService()
	eventBus := &recordingAgentEventBus{}
	service.SetEventBus(eventBus)
	agent := seedAgentServiceTestAgent(t, db)
	now := time.Now().UTC()
	tombstonedAt := now.Add(-time.Minute)
	bindings := []persistence.AgentCapabilityBinding{
		{
			BindingID: "binding-live-1", Ptid: agent.OwnerActorPTID, AgentID: agent.ID,
			CapabilityID: "builtin.search", CapabilityVersion: "1",
			Enabled: true, AgentVersion: 1, Revision: 4, UpdatedAt: now,
		},
		{
			BindingID: "binding-live-2", Ptid: agent.OwnerActorPTID, AgentID: agent.ID,
			CapabilityID: "builtin.memory", CapabilityVersion: "1",
			Enabled: true, AgentVersion: 1, Revision: 8, UpdatedAt: now,
		},
		{
			BindingID: "binding-deleted", Ptid: agent.OwnerActorPTID, AgentID: agent.ID,
			CapabilityID: "builtin.deleted", CapabilityVersion: "1",
			Enabled: true, AgentVersion: 1, Revision: 3, UpdatedAt: now,
			TombstonedAt: &tombstonedAt,
		},
	}
	if err := db.Create(&bindings).Error; err != nil {
		t.Fatalf("seed capability bindings: %v", err)
	}

	updated, err := service.UpdateAgent(context.Background(), domain.AgentUpsertOptions{
		ActorPTID: agent.OwnerActorPTID,
		AgentID:   agent.ID,
		Name:      "Updated Agent",
		Version:   agent.Version,
	})
	if err != nil {
		t.Fatalf("update agent: %v", err)
	}
	if updated.Version != 2 {
		t.Fatalf("agent version = %d, want 2", updated.Version)
	}

	var stored []persistence.AgentCapabilityBinding
	if err := db.Order("binding_id").Find(&stored).Error; err != nil {
		t.Fatalf("load rebased bindings: %v", err)
	}
	revisions := map[string]uint64{}
	agentVersions := map[string]uint64{}
	for i := range stored {
		revisions[stored[i].BindingID] = stored[i].Revision
		agentVersions[stored[i].BindingID] = stored[i].AgentVersion
	}
	if revisions["binding-live-1"] != 5 || revisions["binding-live-2"] != 9 {
		t.Fatalf("live binding revisions were not incremented: %+v", revisions)
	}
	if agentVersions["binding-live-1"] != 2 || agentVersions["binding-live-2"] != 2 {
		t.Fatalf("live bindings were not rebased to agent version 2: %+v", agentVersions)
	}
	if revisions["binding-deleted"] != 3 || agentVersions["binding-deleted"] != 1 {
		t.Fatalf("tombstoned binding changed during rebase: revisions=%+v versions=%+v",
			revisions, agentVersions)
	}

	events := eventBus.snapshot()
	if len(events) != 1 {
		t.Fatalf("invalidation event count = %d, want 1", len(events))
	}
	assertAgentAuthorityInvalidation(
		t,
		events[0],
		domain.AgentAuthorityInvalidationAgentUpdated,
		agent.ID,
		2,
		"",
		0,
	)
}

func TestAgentTypedPromptsRoundTripAndRejectLegacyAliases(t *testing.T) {
	db := openAgentServiceTestDB(t, "agent_typed_prompt_roundtrip")
	service := NewAgentService()

	created, err := service.createAgentTx(
		context.Background(),
		db,
		domain.AgentUpsertOptions{
			ActorPTID:         "ptid:person:prompt-owner",
			Name:              "Typed Prompt Agent",
			IdentityPrompt:    "Identity document",
			AgentConfigPrompt: "",
			ConfigJSON:        `{"temperature":0.2}`,
		},
	)
	if err != nil {
		t.Fatalf("create typed Agent: %v", err)
	}
	if created.IdentityPrompt != "Identity document" || created.AgentConfigPrompt != "" {
		t.Fatalf("created typed prompts = %+v", created)
	}

	updated, err := service.UpdateAgent(context.Background(), domain.AgentUpsertOptions{
		ActorPTID:         created.OwnerActorPTID,
		AgentID:           created.AgentID,
		Name:              created.Name,
		Visibility:        created.Visibility,
		ThinkingMode:      created.ThinkingMode,
		IdentityPrompt:    "",
		AgentConfigPrompt: "Instruction document",
		ConfigJSON:        created.ConfigJSON,
		Version:           created.Version,
	})
	if err != nil {
		t.Fatalf("update typed Agent: %v", err)
	}
	if updated.IdentityPrompt != "" || updated.AgentConfigPrompt != "Instruction document" {
		t.Fatalf("updated typed prompts = %+v", updated)
	}

	var stored persistence.Agent
	if err := db.First(&stored, "id = ?", created.AgentID).Error; err != nil {
		t.Fatalf("read typed Agent after restart boundary: %v", err)
	}
	if stored.IdentityPrompt != "" ||
		stored.AgentConfigPrompt != "Instruction document" ||
		stored.ConfigJSON != `{"temperature":0.2}` {
		t.Fatalf("stored typed Agent = %+v", stored)
	}

	_, err = service.UpdateAgent(context.Background(), domain.AgentUpsertOptions{
		ActorPTID:  created.OwnerActorPTID,
		AgentID:    created.AgentID,
		Name:       created.Name,
		ConfigJSON: `{"soulMd":"legacy duplicate"}`,
		Version:    updated.Version,
	})
	if !isAgentServiceError(err, errcode.AgentInvalidRequest) {
		t.Fatalf("legacy prompt alias error = %v", err)
	}
}

func TestAgentUpdateRollsBackWhenBindingRebaseFails(t *testing.T) {
	db := openAgentServiceTestDB(t, "agent_update_binding_rollback")
	service := NewAgentService()
	agent := seedAgentServiceTestAgent(t, db)
	if err := db.Create(&persistence.AgentCapabilityBinding{
		BindingID: "binding-live", Ptid: agent.OwnerActorPTID, AgentID: agent.ID,
		CapabilityID: "builtin.search", CapabilityVersion: "1",
		Enabled: true, AgentVersion: 1, Revision: 1, UpdatedAt: time.Now().UTC(),
	}).Error; err != nil {
		t.Fatalf("seed capability binding: %v", err)
	}
	if err := db.Exec(`
		CREATE TRIGGER reject_agent_binding_rebase
		BEFORE UPDATE OF agent_version ON agent_capability_bindings
		BEGIN
			SELECT RAISE(ABORT, 'binding rebase rejected');
		END
	`).Error; err != nil {
		t.Fatalf("create rollback trigger: %v", err)
	}

	_, err := service.UpdateAgent(context.Background(), domain.AgentUpsertOptions{
		ActorPTID: agent.OwnerActorPTID,
		AgentID:   agent.ID,
		Name:      "Must Roll Back",
		Version:   agent.Version,
	})
	if !isAgentServiceError(err, errcode.AgentInternal) {
		t.Fatalf("expected binding rebase failure, got %v", err)
	}

	var storedAgent persistence.Agent
	if err := db.First(&storedAgent, "id = ?", agent.ID).Error; err != nil {
		t.Fatalf("load rolled back agent: %v", err)
	}
	if storedAgent.Version != 1 || storedAgent.Name != agent.Name {
		t.Fatalf("agent update was not rolled back: %+v", storedAgent)
	}
	var storedBinding persistence.AgentCapabilityBinding
	if err := db.First(&storedBinding, "binding_id = ?", "binding-live").Error; err != nil {
		t.Fatalf("load rolled back binding: %v", err)
	}
	if storedBinding.AgentVersion != 1 || storedBinding.Revision != 1 {
		t.Fatalf("binding changed despite rollback: %+v", storedBinding)
	}
}

func TestAgentUpdatePreflightConflictReturnsTypedPayloadWithoutStaleMutation(t *testing.T) {
	db := openAgentServiceTestDB(t, "agent_update_preflight_conflict")
	service := NewAgentService()
	eventBus := &recordingAgentEventBus{}
	service.SetEventBus(eventBus)
	agent := seedAgentServiceTestAgent(t, db)
	if err := db.Model(&persistence.Agent{}).
		Where("id = ?", agent.ID).
		Updates(map[string]interface{}{
			"name":        "Winning Agent",
			"title":       "Winning Title",
			"config_json": `{"winner":true}`,
			"version":     2,
		}).Error; err != nil {
		t.Fatalf("seed winning mutation: %v", err)
	}

	_, err := service.UpdateAgent(context.Background(), domain.AgentUpsertOptions{
		ActorPTID:  agent.OwnerActorPTID,
		AgentID:    agent.ID,
		Name:       "Stale Agent",
		Title:      "Stale Title",
		ConfigJSON: `{"stale":true}`,
		Version:    1,
	})
	assertActiveMutationConflict(t, err, agent.ID, 1, 2)

	var stored persistence.Agent
	if err := db.First(&stored, "id = ?", agent.ID).Error; err != nil {
		t.Fatalf("load agent after preflight conflict: %v", err)
	}
	if stored.Version != 2 ||
		stored.Name != "Winning Agent" ||
		stored.Title != "Winning Title" ||
		stored.ConfigJSON != `{"winner":true}` {
		t.Fatalf("stale preflight mutation changed winning agent: %+v", stored)
	}
	if events := eventBus.snapshot(); len(events) != 0 {
		t.Fatalf("preflight conflict published %d invalidation events, want 0", len(events))
	}
}

func TestAgentUpdateCASLostRaceReturnsAuthoritativeRevisionWithoutStaleMutation(t *testing.T) {
	db := openAgentServiceTestDB(t, "agent_update_cas_lost")
	service := NewAgentService()
	eventBus := &recordingAgentEventBus{}
	service.SetEventBus(eventBus)
	agent := seedAgentServiceTestAgent(t, db)
	if err := db.Exec(`
		CREATE TRIGGER simulate_concurrent_agent_winner
		BEFORE UPDATE OF version ON agents
		WHEN OLD.id = 'agent-1'
		  AND OLD.version = 1
		  AND NEW.version = 2
		  AND NEW.name = 'Stale Agent'
		BEGIN
			UPDATE agents
			SET name = 'Winning Agent',
			    version = 2,
			    updated_at = CURRENT_TIMESTAMP
			WHERE id = OLD.id;
			SELECT RAISE(IGNORE);
		END
	`).Error; err != nil {
		t.Fatalf("create CAS race trigger: %v", err)
	}

	_, err := service.UpdateAgent(context.Background(), domain.AgentUpsertOptions{
		ActorPTID:  agent.OwnerActorPTID,
		AgentID:    agent.ID,
		Name:       "Stale Agent",
		Title:      "Stale Title",
		ConfigJSON: `{"stale":true}`,
		Version:    1,
	})
	assertActiveMutationConflict(t, err, agent.ID, 1, 2)

	var stored persistence.Agent
	if err := db.First(&stored, "id = ?", agent.ID).Error; err != nil {
		t.Fatalf("load agent after CAS race: %v", err)
	}
	if stored.Version != 2 || stored.Name != "Winning Agent" {
		t.Fatalf("winning mutation was not preserved: %+v", stored)
	}
	if stored.Title != agent.Title || stored.ConfigJSON != agent.ConfigJSON {
		t.Fatalf("stale CAS mutation leaked into winning agent: %+v", stored)
	}
	if events := eventBus.snapshot(); len(events) != 0 {
		t.Fatalf("CAS conflict published %d invalidation events, want 0", len(events))
	}
}

func TestConcurrentAgentUpdatesAllowOneCASWinner(t *testing.T) {
	db := openAgentServiceTestDB(t, "agent_update_concurrent_cas")
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatalf("get sql db: %v", err)
	}
	sqlDB.SetMaxOpenConns(1)
	agent := seedAgentServiceTestAgent(t, db)
	service := NewAgentService()

	start := make(chan struct{})
	results := make(chan error, 2)
	for _, name := range []string{"Concurrent A", "Concurrent B"} {
		name := name
		go func() {
			<-start
			_, updateErr := service.UpdateAgent(context.Background(), domain.AgentUpsertOptions{
				ActorPTID: agent.OwnerActorPTID,
				AgentID:   agent.ID,
				Name:      name,
				Version:   agent.Version,
			})
			results <- updateErr
		}()
	}
	close(start)

	successes := 0
	conflicts := 0
	for range 2 {
		resultErr := <-results
		switch {
		case resultErr == nil:
			successes++
		case isAgentServiceError(resultErr, errcode.AgentActiveMutationConflict):
			conflicts++
		default:
			t.Fatalf("unexpected concurrent update result: %v", resultErr)
		}
	}
	if successes != 1 || conflicts != 1 {
		t.Fatalf("concurrent CAS results: successes=%d conflicts=%d", successes, conflicts)
	}
}

func TestAgentDeleteRejectsActiveEvaluationRuns(t *testing.T) {
	statuses := []model.EvaluationRunStatus{
		model.EvaluationRunStatus_EVALUATION_RUN_STATUS_DRAFT,
		model.EvaluationRunStatus_EVALUATION_RUN_STATUS_PENDING,
		model.EvaluationRunStatus_EVALUATION_RUN_STATUS_RUNNING,
		model.EvaluationRunStatus_EVALUATION_RUN_STATUS_CANCEL_INTENT_COMMITTED,
		model.EvaluationRunStatus_EVALUATION_RUN_STATUS_CANCELLING,
	}
	for _, status := range statuses {
		status := status
		t.Run(status.String(), func(t *testing.T) {
			db := openAgentServiceTestDB(
				t,
				"agent_delete_evaluation_"+strconv.Itoa(int(status)),
			)
			if err := persistence.MigrateEvaluationAggregate(db); err != nil {
				t.Fatalf("migrate Evaluation aggregate: %v", err)
			}
			agent := seedAgentServiceTestAgent(t, db)
			run := seedEvaluationRun(
				t,
				db,
				"run-delete-dependency",
				1,
				status,
				time.Now().UTC(),
			)
			if err := db.Model(run).Update(
				"ptid",
				agent.OwnerActorPTID,
			).Error; err != nil {
				t.Fatalf("bind Evaluation run to Agent owner: %v", err)
			}

			err := NewAgentService().DeleteAgent(
				context.Background(),
				agent.OwnerActorPTID,
				agent.ID,
			)
			if !isAgentServiceError(err, errcode.AgentActiveDependency) {
				t.Fatalf("delete with %s Evaluation run error = %v", status, err)
			}
			var count int64
			if err := db.Model(&persistence.Agent{}).
				Where("id = ?", agent.ID).
				Count(&count).Error; err != nil {
				t.Fatalf("count retained Agent: %v", err)
			}
			if count != 1 {
				t.Fatalf("Agent was deleted with active Evaluation run: count=%d", count)
			}
		})
	}
}

func assertActiveMutationConflict(
	t *testing.T,
	err error,
	resourceID string,
	expectedRevision int64,
	actualRevision int64,
) {
	t.Helper()
	var bizErr *errcode.BizError
	if !errors.As(err, &bizErr) {
		t.Fatalf("expected BizError, got %T: %v", err, err)
	}
	if bizErr.Code != errcode.AgentActiveMutationConflict ||
		bizErr.HTTPStatus != http.StatusConflict ||
		bizErr.Message != errcode.AgentActiveMutationConflictLocaleKey {
		t.Fatalf("unexpected active mutation conflict: %+v", bizErr)
	}
	payload := bizErr.Payload
	if payload == nil ||
		payload.GetError() != errcode.AgentActiveMutationConflictLocaleKey ||
		payload.GetErrorType() != string(errcode.AgentActiveMutationConflict) ||
		payload.GetLocaleKey() != errcode.AgentActiveMutationConflictLocaleKey ||
		!payload.GetRetryable() ||
		!payload.GetTerminal() {
		t.Fatalf("unexpected active mutation payload: %+v", payload)
	}
	expectedDetails := map[string]string{
		"resource_id":       resourceID,
		"expected_revision": formatRevision(expectedRevision),
		"actual_revision":   formatRevision(actualRevision),
	}
	if !reflect.DeepEqual(payload.GetDetails(), expectedDetails) {
		t.Fatalf("details = %+v, want %+v", payload.GetDetails(), expectedDetails)
	}
}

func formatRevision(revision int64) string {
	return strconv.FormatInt(revision, 10)
}

func openAgentServiceTestDB(t *testing.T, name string) *gorm.DB {
	t.Helper()
	db := openRuntimeAuthorityDB(t, name)
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatalf("get agent service test database: %v", err)
	}
	t.Cleanup(func() {
		if err := sqlDB.Close(); err != nil {
			t.Errorf("close agent service test database: %v", err)
		}
	})
	if err := db.AutoMigrate(&persistence.AgentCapabilityBinding{}, &persistence.CapabilityManifest{}); err != nil {
		t.Fatalf("migrate agent capability binding: %v", err)
	}
	return db
}

func seedAgentServiceTestAgent(t *testing.T, db *gorm.DB) persistence.Agent {
	t.Helper()
	now := time.Now().UTC()
	agent := persistence.Agent{
		ID:             "agent-1",
		Name:           "Original Agent",
		ThinkingMode:   string(domain.ThinkingModeAuto),
		Visibility:     string(domain.AgentVisibilityPrivate),
		OwnerActorPTID: "ptid:person:owner",
		Version:        1,
		CreatedAt:      now,
		UpdatedAt:      now,
	}
	if err := db.Create(&agent).Error; err != nil {
		t.Fatalf("seed agent: %v", err)
	}
	return agent
}

func assertAgentAuthorityInvalidation(
	t *testing.T,
	event domain.DomainEvent,
	reason domain.AgentAuthorityInvalidationReason,
	agentID string,
	agentVersion uint64,
	bindingID string,
	bindingRevision uint64,
) {
	t.Helper()
	if event.EventType != string(domain.EventTypeAgentAuthorityInvalidated) {
		t.Fatalf("event type = %q", event.EventType)
	}
	payload, ok := event.Payload.(domain.AgentAuthorityInvalidation)
	if !ok {
		t.Fatalf("event payload type = %T", event.Payload)
	}
	if payload.Reason != reason ||
		payload.AgentID != agentID ||
		payload.AgentVersion != agentVersion ||
		payload.BindingID != bindingID ||
		payload.BindingRevision != bindingRevision {
		t.Fatalf("unexpected invalidation payload: %+v", payload)
	}
	if event.Metadata["agent_id"] != agentID {
		t.Fatalf("event metadata missing agent_id: %+v", event.Metadata)
	}
	var serialized struct {
		EventType string                            `json:"event_type"`
		Payload   domain.AgentAuthorityInvalidation `json:"payload"`
	}
	if err := json.Unmarshal(SerializeEvent(event), &serialized); err != nil {
		t.Fatalf("decode serialized invalidation: %v", err)
	}
	if serialized.EventType != string(domain.EventTypeAgentAuthorityInvalidated) ||
		serialized.Payload != payload {
		t.Fatalf("serialized invalidation mismatch: %+v", serialized)
	}
}

func isAgentServiceError(err error, code errcode.Code) bool {
	var bizErr *errcode.BizError
	return errors.As(err, &bizErr) && bizErr.Code == code
}
