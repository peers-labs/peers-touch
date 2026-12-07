package service

import (
	"context"
	"encoding/json"
	"fmt"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
)

func agentHookFixture(t *testing.T) (*gorm.DB, persistence.Agent) {
	t.Helper()
	db := openAgentServiceTestDB(t, "agent_hook_"+t.Name())
	if err := db.AutoMigrate(&persistence.AgentHook{}, &persistence.AgentHookRun{}); err != nil {
		t.Fatal(err)
	}
	return db, seedAgentServiceTestAgent(t, db)
}

func TestAgentHookRunReadsKeepActorAndStationOwnership(t *testing.T) {
	db, agent := agentHookFixture(t)
	if err := db.AutoMigrate(&persistence.ToolBatch{}, &persistence.ToolCall{}); err != nil {
		t.Fatal(err)
	}
	station := putAgentHookFixture(t, db, "", true, agentHookTestDefinition("station", "Stop"))
	personal := putAgentHookFixture(t, db, agent.OwnerActorPTID, false, agentHookTestDefinition("personal", "Stop"))
	now := time.Now().UTC()
	rows := []persistence.AgentHookRun{
		{ID: "station-owner", ActorPTID: agent.OwnerActorPTID, AgentID: agent.ID, HookID: station.HookId},
		{ID: "personal-owner", ActorPTID: agent.OwnerActorPTID, AgentID: agent.ID, HookID: personal.HookId},
		{ID: "station-other", ActorPTID: "ptid:person:other", AgentID: "other-agent", HookID: station.HookId},
	}
	for i := range rows {
		rows[i].ConversationID, rows[i].SessionID = "conversation", "session"
		rows[i].HookVersion, rows[i].EventID, rows[i].Event = 1, rows[i].ID, "Stop"
		rows[i].ExecutionLocation, rows[i].PayloadHash = "station", "original"
		rows[i].Payload = []byte("original")
		rows[i].Status, rows[i].StartedAt = "completed", now
		if err := db.Create(&rows[i]).Error; err != nil {
			t.Fatal(err)
		}
	}
	actor, err := listAgentHookRunsTx(db, agent.OwnerActorPTID, false, &model.ListAgentHookRunsRequest{})
	if err != nil || len(actor.Runs) != 2 {
		t.Fatal("Actor Hook run query lost ownership", actor, err)
	}
	for _, run := range actor.Runs {
		if run.RunId == "station-other" {
			t.Fatal("another Actor's run leaked")
		}
	}
	admin, err := listAgentHookRunsTx(db, "", true, &model.ListAgentHookRunsRequest{})
	if err != nil || len(admin.Runs) != 2 {
		t.Fatal("Station policy runs lost original ownership", admin, err)
	}
	for _, run := range admin.Runs {
		if run.HookId != station.HookId {
			t.Fatal("Station policy query published a personal Hook")
		}
	}
	if _, err := deleteAgentHookTx(db, "", true, &model.DeleteAgentHookRequest{
		HookId: station.HookId, ExpectedVersion: 1,
	}); err != nil {
		t.Fatal(err)
	}
	admin, err = listAgentHookRunsTx(db, "", true, &model.ListAgentHookRunsRequest{})
	if err != nil || len(admin.Runs) != 2 {
		t.Fatal("deleted rule erased existing Station run ownership", admin, err)
	}
	if _, err := listAgentHookRunsTx(db, agent.OwnerActorPTID, false,
		&model.ListAgentHookRunsRequest{Limit: 101}); err == nil {
		t.Fatal("unbounded Hook run query was admitted")
	}
}

func agentHookTestDefinition(name, event string) *model.AgentHookDefinition {
	return &model.AgentHookDefinition{Name: name, Enabled: true, Event: event, FailurePolicy: "continue",
		Actions: []*model.AgentHookAction{{Kind: "command", CapabilityId: "shell",
			ToolName: "shell_execute", ArgumentsJson: []byte(`{"command":"true"}`), TimeoutMs: 1000}}}
}

func putAgentHookFixture(t *testing.T, db *gorm.DB, ptid string, station bool, def *model.AgentHookDefinition) *model.AgentHookRule {
	t.Helper()
	response, err := putAgentHookTx(db, ptid, station, &model.PutAgentHookRequest{Definition: def})
	if err != nil {
		t.Fatal(err)
	}
	return response.Rule
}

func TestAgentHookCRUDKeepsOwnerAndCAS(t *testing.T) {
	db, agent := agentHookFixture(t)
	rule := putAgentHookFixture(t, db, agent.OwnerActorPTID, false, agentHookTestDefinition("original", "PreToolUse"))
	station := putAgentHookFixture(t, db, "", true, agentHookTestDefinition("shared", "Stop"))
	other := putAgentHookFixture(t, db, "ptid:person:other", false, agentHookTestDefinition("private", "Stop"))
	list, err := listAgentHooksTx(db, agent.OwnerActorPTID, false)
	if err != nil || len(list.Rules) != 2 {
		t.Fatal("Hook list lost original ownership", list, err)
	}
	for _, item := range list.Rules {
		if item.HookId == other.HookId {
			t.Fatal("another Actor's Hook was published")
		}
	}
	for _, identity := range []struct {
		ptid    string
		station bool
		id      string
	}{
		{"ptid:person:other", false, rule.HookId},
		{agent.OwnerActorPTID, false, station.HookId},
		{"", true, rule.HookId},
	} {
		if _, err := putAgentHookTx(db, identity.ptid, identity.station, &model.PutAgentHookRequest{
			HookId: identity.id, ExpectedVersion: 1, Definition: agentHookTestDefinition("changed", "Stop"),
		}); err == nil {
			t.Fatal("foreign Hook update accepted", identity)
		}
		if _, err := deleteAgentHookTx(db, identity.ptid, identity.station,
			&model.DeleteAgentHookRequest{HookId: identity.id, ExpectedVersion: 1}); err == nil {
			t.Fatal("foreign Hook deletion accepted", identity)
		}
	}
	update := &model.PutAgentHookRequest{HookId: rule.HookId, ExpectedVersion: 1, Definition: agentHookTestDefinition("revision", "Stop")}
	response, err := putAgentHookTx(db, agent.OwnerActorPTID, false, update)
	if err != nil || response.Rule.Version != 2 || response.Rule.HookId != rule.HookId {
		t.Fatal("Hook revision did not preserve identity", response, err)
	}
	if _, err := putAgentHookTx(db, agent.OwnerActorPTID, false, update); err == nil {
		t.Fatal("stale Hook update overwrote current rule")
	}
	if _, err := deleteAgentHookTx(db, agent.OwnerActorPTID, false,
		&model.DeleteAgentHookRequest{HookId: rule.HookId, ExpectedVersion: 1}); err == nil {
		t.Fatal("stale deletion accepted")
	}
	if _, err := deleteAgentHookTx(db, agent.OwnerActorPTID, false,
		&model.DeleteAgentHookRequest{HookId: rule.HookId, ExpectedVersion: 2}); err != nil {
		t.Fatal(err)
	}
	list, err = listAgentHooksTx(db, agent.OwnerActorPTID, false)
	if err != nil || len(list.Rules) != 1 || list.Rules[0].HookId != station.HookId {
		t.Fatal("deleted Hook remained selectable", list, err)
	}
	var retained persistence.AgentHook
	if err := db.First(&retained, "id = ?", rule.HookId).Error; err != nil ||
		retained.DeletedAt == nil || retained.Version != 3 {
		t.Fatal("deleted Hook lost revocation identity", retained, err)
	}
}

func TestAgentHookSelectionCASAndFrozenOriginalSnapshot(t *testing.T) {
	db, agent := agentHookFixture(t)
	def := agentHookTestDefinition("global", "UserPromptSubmit")
	def.Global, def.Order = true, 10
	global := putAgentHookFixture(t, db, agent.OwnerActorPTID, false, def)
	requiredDef := agentHookTestDefinition("required", "PreToolUse")
	requiredDef.Global, requiredDef.Required, requiredDef.Order = true, true, -10
	required := putAgentHookFixture(t, db, "", true, requiredDef)
	selected := putAgentHookFixture(t, db, agent.OwnerActorPTID, false, agentHookTestDefinition("selected", "Stop"))
	foreign := putAgentHookFixture(t, db, "ptid:person:other", false, agentHookTestDefinition("foreign", "Stop"))
	if err := db.Model(&persistence.Agent{}).Where("id = ?", agent.ID).
		Update("config_json", `{"unrelated":{"retain":true}}`).Error; err != nil {
		t.Fatal(err)
	}
	request := &model.SetAgentHookSelectionRequest{AgentId: agent.ID, ExpectedAgentVersion: 1,
		Selection: &model.AgentHookSelection{InheritGlobal: false, HookIds: []string{selected.HookId}}}
	var response *model.SetAgentHookSelectionResponse
	if err := db.Transaction(func(tx *gorm.DB) error {
		var err error
		response, err = setAgentHookSelectionTx(context.Background(), tx, agent.OwnerActorPTID, request)
		return err
	}); err != nil || response.AgentVersion != 2 {
		t.Fatal(response, err)
	}
	if _, err := setAgentHookSelectionTx(context.Background(), db, agent.OwnerActorPTID, request); err == nil {
		t.Fatal("stale selection overwrote the current Agent")
	}
	if err := db.First(&agent, "id = ?", agent.ID).Error; err != nil {
		t.Fatal(err)
	}
	var config map[string]json.RawMessage
	if json.Unmarshal([]byte(agent.ConfigJSON), &config) != nil || string(config["unrelated"]) != `{"retain":true}` {
		t.Fatal("Hook selection erased another Agent config", agent.ConfigJSON)
	}
	frozen, err := freezeAgentHooksTx(db, agent.OwnerActorPTID, agent.ID)
	if err != nil || len(frozen.Rules) != 2 || frozen.Rules[0].HookId != required.HookId ||
		frozen.Rules[1].HookId != selected.HookId {
		t.Fatal("required/global/selected rule order is invalid", frozen, err)
	}
	originalBytes, _ := proto.Marshal(frozen)
	snapshot := &model.RuntimeSnapshot{HookSnapshot: frozen}
	originalHash, _ := runtimeSnapshotHash(snapshot)
	if _, err := putAgentHookTx(db, agent.OwnerActorPTID, false, &model.PutAgentHookRequest{
		HookId: selected.HookId, ExpectedVersion: 1, Definition: agentHookTestDefinition("new rule", "Stop"),
	}); err != nil {
		t.Fatal(err)
	}
	current, err := freezeAgentHooksTx(db, agent.OwnerActorPTID, agent.ID)
	if err != nil || current.Rules[1].Version != 2 {
		t.Fatal("next Turn did not use current Hook version", current, err)
	}
	retainedBytes, _ := proto.Marshal(frozen)
	if string(originalBytes) != string(retainedBytes) || frozen.Rules[1].Version != 1 {
		t.Fatal("rule edit changed the original Turn snapshot")
	}
	frozen.Rules[1].Definition.Actions[0].ToolName = "changed-method"
	if hash, _ := runtimeSnapshotHash(snapshot); hash == originalHash {
		t.Fatal("runtime hash did not authenticate complete Hook actions")
	}
	for _, ids := range [][]string{{foreign.HookId}, {"deleted-hook"}} {
		request.ExpectedAgentVersion = 2
		request.Selection.HookIds = ids
		if _, err := setAgentHookSelectionTx(context.Background(), db, agent.OwnerActorPTID, request); err == nil {
			t.Fatal("unauthorized selection accepted", ids)
		}
	}
	if global.Version != 1 {
		t.Fatal("inheritance mutated a Hook revision")
	}
}

func TestAgentHookDeletionPrunesSelectionsAndKeepsFrozenSnapshot(t *testing.T) {
	for _, station := range []bool{false, true} {
		t.Run(fmt.Sprint("station=", station), func(t *testing.T) {
			db, agent := agentHookFixture(t)
			owner := agent.OwnerActorPTID
			if station {
				owner = ""
			}
			removed := putAgentHookFixture(t, db, owner, station, agentHookTestDefinition("removed", "Stop"))
			retained := putAgentHookFixture(t, db, "", true, agentHookTestDefinition("retained", "Stop"))
			second, foreign := agent, agent
			second.ID, second.Name = "second-agent", "Second"
			foreign.ID, foreign.Name, foreign.OwnerActorPTID = "foreign-agent", "Foreign", "ptid:person:other"
			for _, row := range []*persistence.Agent{&second, &foreign} {
				if err := db.Create(row).Error; err != nil {
					t.Fatal(err)
				}
			}
			for _, row := range []persistence.Agent{agent, second, foreign} {
				ids := []string{retained.HookId}
				if station || row.OwnerActorPTID == owner {
					ids = append([]string{removed.HookId}, ids...)
				}
				body, err := json.Marshal(map[string]any{
					"unrelated":      map[string]any{"keep": row.ID},
					"hook_selection": map[string]any{"inheritGlobal": false, "hookIds": ids},
				})
				if err != nil {
					t.Fatal(err)
				}
				if err := db.Model(&row).Update("config_json", string(body)).Error; err != nil {
					t.Fatal(err)
				}
				if err := db.Create(&persistence.AgentCapabilityBinding{
					BindingID: "binding-" + row.ID, Ptid: row.OwnerActorPTID, AgentID: row.ID,
					CapabilityID: "builtin.memory", CapabilityVersion: "1",
					Enabled: true, AgentVersion: 1, Revision: 4, UpdatedAt: time.Now().UTC(),
				}).Error; err != nil {
					t.Fatal(err)
				}
			}
			frozen, err := freezeAgentHooksTx(db, agent.OwnerActorPTID, agent.ID)
			if err != nil {
				t.Fatal(err)
			}
			frozenBytes, _ := proto.Marshal(frozen)
			if _, err := deleteAgentHookTx(db, owner, station, &model.DeleteAgentHookRequest{
				HookId: removed.HookId, ExpectedVersion: removed.Version,
			}); err != nil {
				t.Fatal(err)
			}
			for _, original := range []persistence.Agent{agent, second, foreign} {
				var current persistence.Agent
				if err := db.First(&current, "id = ?", original.ID).Error; err != nil {
					t.Fatal(err)
				}
				selection, err := readAgentHookSelection(current.ConfigJSON)
				if err != nil || selection.InheritGlobal || len(selection.HookIds) != 1 ||
					selection.HookIds[0] != retained.HookId {
					t.Fatal("deletion left a dangling selection or changed another rule", current.ConfigJSON, err)
				}
				expectedVersion, expectedRevision := int64(1), uint64(4)
				if station || original.OwnerActorPTID == owner {
					expectedVersion, expectedRevision = 2, 5
				}
				var binding persistence.AgentCapabilityBinding
				if err := db.First(&binding, "binding_id = ?", "binding-"+current.ID).Error; err != nil ||
					current.Version != expectedVersion || binding.AgentVersion != uint64(expectedVersion) ||
					binding.Revision != expectedRevision {
					t.Fatal("deletion lost Agent/capability revision coherence", current.Version, binding, err)
				}
				var config map[string]json.RawMessage
				if err := json.Unmarshal([]byte(current.ConfigJSON), &config); err != nil ||
					string(config["unrelated"]) != fmt.Sprintf(`{"keep":%q}`, original.ID) {
					t.Fatal("deletion changed unrelated Agent configuration", current.ConfigJSON, err)
				}
				next, err := freezeAgentHooksTx(db, current.OwnerActorPTID, current.ID)
				if err != nil || len(next.Rules) != 1 || next.Rules[0].HookId != retained.HookId {
					t.Fatal("next Turn cannot admit the surviving rule", next, err)
				}
			}
			currentBytes, _ := proto.Marshal(frozen)
			if string(currentBytes) != string(frozenBytes) || len(frozen.Rules) != 2 {
				t.Fatal("deletion rewrote the original admitted snapshot")
			}
		})
	}
}

func TestAgentHookDeletionRollsBackWhenSelectionRebaseFails(t *testing.T) {
	db, agent := agentHookFixture(t)
	rule := putAgentHookFixture(t, db, agent.OwnerActorPTID, false, agentHookTestDefinition("selected", "Stop"))
	request := &model.SetAgentHookSelectionRequest{AgentId: agent.ID, ExpectedAgentVersion: 1,
		Selection: &model.AgentHookSelection{HookIds: []string{rule.HookId}}}
	if _, err := setAgentHookSelectionTx(context.Background(), db, agent.OwnerActorPTID, request); err != nil {
		t.Fatal(err)
	}
	if err := db.Exec(`CREATE TRIGGER reject_hook_selection_update BEFORE UPDATE ON agents
		BEGIN SELECT RAISE(ABORT, 'selection rebase rejected'); END`).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := deleteAgentHookTx(db, agent.OwnerActorPTID, false, &model.DeleteAgentHookRequest{
		HookId: rule.HookId, ExpectedVersion: rule.Version,
	}); err == nil {
		t.Fatal("Hook deletion succeeded without removing its selection")
	}
	var current persistence.AgentHook
	if err := db.First(&current, "id = ?", rule.HookId).Error; err != nil ||
		current.DeletedAt != nil || current.Version != rule.Version {
		t.Fatal("failed selection update partially deleted the Hook", current, err)
	}
	next, err := freezeAgentHooksTx(db, agent.OwnerActorPTID, agent.ID)
	if err != nil || len(next.Rules) != 1 || next.Rules[0].HookId != rule.HookId {
		t.Fatal("failed deletion changed the original selection", next, err)
	}
}

func TestAgentHookContractRejectsInertBlockingAndInvalidSelection(t *testing.T) {
	for _, event := range agentHookEvents {
		t.Run(event, func(t *testing.T) {
			def := agentHookTestDefinition("event", event)
			def.FailurePolicy = "deny"
			if err := validateAgentHookDefinition(def, false); (err == nil) != agentHookCanBlock(event) {
				t.Fatal("observation event admitted blocking semantics", event, err)
			}
		})
	}
	for _, raw := range []string{
		`{"hook_selection":null}`,
		`{"hook_selection":{"hookIds":["x","x"]}}`,
		`{"hook_selection":{"unknown":true}}`,
	} {
		if _, err := normalizeAgentConfigJSON(raw); err == nil {
			t.Fatal("invalid selection accepted", raw)
		}
	}
	def := agentHookTestDefinition("required", "PreToolUse")
	def.Required, def.Global = true, true
	if err := validateAgentHookDefinition(def, false); err == nil {
		t.Fatal("Actor authored a mandatory Station rule")
	}
	for _, change := range []string{"unknown", "zero_deadline", "no_capability", "mixed_model"} {
		t.Run(change, func(t *testing.T) {
			def := agentHookTestDefinition("invalid", "PreToolUse")
			switch change {
			case "unknown":
				def.Event = "MadeUpEvent"
			case "zero_deadline":
				def.Actions[0].TimeoutMs = 0
			case "no_capability":
				def.Actions[0].CapabilityId = ""
			case "mixed_model":
				def.Actions[0].Prompt = "not a command"
			}
			if err := validateAgentHookDefinition(def, false); err == nil {
				t.Fatal(fmt.Sprint("invalid Hook admitted: ", change))
			}
		})
	}
}

func TestAgentHookAdmissionReplayAndRetryKeepOriginalRules(t *testing.T) {
	db := openRuntimeAuthorityDB(t, "agent_hook_original_admission")
	seedRuntimeAuthorityRows(t, db, "turn-1", "attempt-1")
	def := agentHookTestDefinition("original rule", "PreToolUse")
	def.Global = true
	rule := putAgentHookFixture(t, db, "ptid:person:owner", false, def)
	admission := runtimeAuthorityAdmission("provider-1", "model-1", 1)
	config := runtimeAuthorityConfig("turn-1", "attempt-1")
	turns := &TurnService{}
	readiness := runtimeAuthorityReadiness(config, admission)
	if err := turns.persistRuntimeAuthority(context.Background(), config, admission, readiness, 11); err != nil {
		t.Fatal(err)
	}
	var original persistence.TurnAttempt
	if err := db.First(&original, "id = ?", config.AttemptID).Error; err != nil {
		t.Fatal(err)
	}
	snapshot, err := checkedAttemptRuntimeSnapshot(&original)
	if err != nil || len(snapshot.GetHookSnapshot().GetRules()) != 1 ||
		snapshot.HookSnapshot.Rules[0].HookId != rule.HookId {
		t.Fatal("original admission omitted its complete rule", snapshot, err)
	}
	revision := proto.Clone(def).(*model.AgentHookDefinition)
	revision.Actions[0].ArgumentsJson = []byte(`{"command":"changed"}`)
	if _, err := putAgentHookTx(db, "ptid:person:owner", false, &model.PutAgentHookRequest{
		HookId: rule.HookId, ExpectedVersion: 1, Definition: revision,
	}); err != nil {
		t.Fatal(err)
	}
	if err := turns.persistRuntimeAuthority(context.Background(), config, admission, readiness, 11); err != nil {
		t.Fatal("replay resampled current rules", err)
	}
	var replay persistence.TurnAttempt
	if err := db.First(&replay, "id = ?", config.AttemptID).Error; err != nil ||
		string(replay.RuntimeSnapshot) != string(original.RuntimeSnapshot) || replay.RuntimeSnapshotHash != original.RuntimeSnapshotHash {
		t.Fatal("replay changed original attempt bytes", err)
	}
	retry := *config
	retry.AttemptID, retry.ExistingTurnID = "hook-retry-attempt", config.TurnID
	if err := db.Create(&persistence.TurnAttempt{ID: retry.AttemptID, TurnID: retry.TurnID,
		AttemptIndex: 2, Status: "running", StartedAt: time.Now().UTC()}).Error; err != nil {
		t.Fatal(err)
	}
	if err := turns.persistRuntimeAuthority(context.Background(), &retry, admission,
		runtimeAuthorityReadiness(&retry, admission), 11); err != nil {
		t.Fatal("retry lost the original Turn rules", err)
	}
	var retryAttempt persistence.TurnAttempt
	if err := db.First(&retryAttempt, "id = ?", retry.AttemptID).Error; err != nil {
		t.Fatal(err)
	}
	retrySnapshot, err := checkedAttemptRuntimeSnapshot(&retryAttempt)
	if err != nil || !proto.Equal(retrySnapshot.HookSnapshot, snapshot.HookSnapshot) {
		t.Fatal("retry replaced the original Hook version", retrySnapshot, err)
	}
}
