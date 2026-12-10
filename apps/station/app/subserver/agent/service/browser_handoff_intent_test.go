package service

import (
	"context"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/proto"
)

func retainedBrowserFixture(t *testing.T) (toolDispatchFixture, *BrowserSessionService, *model.RequestBrowserHandoffRequest) {
	t.Helper()
	f := newToolDispatchFixture(t)
	if err := f.db.Create(&persistence.Conversation{
		ID: "conversation-1", AgentID: "agent-1", ActorPTID: f.actorID, Status: "active",
		CreatedAt: f.now, UpdatedAt: f.now,
	}).Error; err != nil {
		t.Fatal(err)
	}
	s := NewBrowserSessionService()
	s.SetDB(f.db)
	s.SetCapabilityProofService(f.service.capabilityProof)
	s.now = func() time.Time { return f.now }
	if err := f.db.Create(&persistence.BrowserSession{
		ID: "brows-01ARZ3NDEKTSV4RRFFQ69G5FAV", ConversationID: "conversation-1",
		ActorPTID: f.actorID, DeviceID: f.deviceID, Engine: "fixture",
		Status: browserStatusActive, Lease: browserLeaseAgent,
		TabsJSON:  `[{"tabId":"tab-1","generation":1,"url":"https://fixture.invalid/login"}]`,
		CreatedAt: f.now,
	}).Error; err != nil {
		t.Fatal(err)
	}
	request := &model.RequestBrowserHandoffRequest{
		IntentId: "bhi:0:" + strings.Repeat("a", 32), ConversationId: "conversation-1",
		SessionId: "brows-01ARZ3NDEKTSV4RRFFQ69G5FAV", TabId: "tab-1",
		ExpectedSource:      &model.BrowserHandoffSource{Source: &model.BrowserHandoffSource_Retained{Retained: &model.RetainedBrowserHandoffSource{}}},
		CapabilitySessionId: f.session.CapabilitySessionId,
	}
	f.signRequest(t, request, model.ClientCapabilityCommandDomain_CLIENT_CAPABILITY_COMMAND_DOMAIN_REQUEST_BROWSER_HANDOFF, "browser-intent", 70)
	return f, s, request
}

func TestBrowserIntentSignedRetainedReplayAndConflict(t *testing.T) {
	f, s, request := retainedBrowserFixture(t)
	ctx := context.Background()
	result, err := s.RequestHandoff(ctx, f.actorID, f.deviceID, request)
	if err != nil || result.Intent.Revision != 1 || result.Session.IntentGeneration != 1 ||
		result.Intent.DecisionOwner != model.BrowserHandoffDecisionOwner_BROWSER_HANDOFF_DECISION_OWNER_RETAINED_BROWSER {
		t.Fatalf("retained request = %+v %v", result, err)
	}
	replay, err := s.RequestHandoff(ctx, f.actorID, f.deviceID, request)
	if err != nil || !replay.Replayed || !proto.Equal(result.Intent, replay.Intent) {
		t.Fatalf("exact intent replay = %+v %v", replay, err)
	}
	for i, mutate := range []func(*model.RequestBrowserHandoffRequest){
		func(r *model.RequestBrowserHandoffRequest) { r.TabId = "other-tab" },
		func(r *model.RequestBrowserHandoffRequest) { r.ExpectedLeaseVersion++ },
		func(r *model.RequestBrowserHandoffRequest) { r.IntentId = "bhi:0:" + strings.Repeat("b", 32) },
		func(r *model.RequestBrowserHandoffRequest) { r.ExpectedIntentGeneration++ },
	} {
		changed := proto.Clone(request).(*model.RequestBrowserHandoffRequest)
		changed.CommandProof = nil
		mutate(changed)
		f.signRequest(t, changed, model.ClientCapabilityCommandDomain_CLIENT_CAPABILITY_COMMAND_DOMAIN_REQUEST_BROWSER_HANDOFF, fmt.Sprintf("changed-%d", i), byte(71+i))
		if _, err := s.RequestHandoff(ctx, f.actorID, f.deviceID, changed); err == nil {
			t.Fatalf("accepted conflicting request %d", i)
		}
	}
	if _, err := s.RequestHandoff(ctx, f.actorID, "foreign-device", request); err == nil {
		t.Fatal("accepted header-only foreign device")
	}
	var row persistence.BrowserSession
	if err := f.db.First(&row, "id = ?", request.SessionId).Error; err != nil {
		t.Fatal(err)
	}
	if row.IntentGeneration != 1 || !row.ReservationActive {
		t.Fatalf("conflicts changed reservation or generation: %+v", row)
	}
}

func activeBrowserRequestFixture(t *testing.T) (toolDispatchFixture, *BrowserSessionService, *model.RequestBrowserHandoffRequest) {
	t.Helper()
	f := newToolDispatchFixture(t)
	t.Cleanup(setupTestCatalog())
	p := f.authorizedProposalForOwner(t, "active-browser", model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_AUTO,
		model.CapabilityReadinessState_CAPABILITY_READINESS_STATE_READY, true,
		model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_CLIENT_CAPABILITY)
	p.Provider, p.Model = "test-provider", "test-model"
	oldCapability := p.Calls[0].CapabilityID
	p.Calls[0].CapabilityID, p.Calls[0].ToolName = "browser.observe", "browser_navigate"
	p.Calls[0].Arguments = []byte(`{"session_id":"brows-01ARZ3NDEKTSV4RRFFQ69G5FAV","tab_id":"tab-1","url":"https://fixture.invalid/"}`)
	if err := f.db.Model(&persistence.CapabilityManifest{}).Where("capability_id = ?", oldCapability).
		Updates(map[string]interface{}{"capability_id": "browser.observe", "source_instance_id": "browser_navigate",
			"source_kind": int32(model.CapabilitySourceKind_CAPABILITY_SOURCE_KIND_CLIENT_NATIVE)}).Error; err != nil {
		t.Fatal(err)
	}
	if err := f.db.Model(&persistence.AgentCapabilityBinding{}).Where("binding_id = ?", p.Calls[0].BindingID).
		Update("capability_id", "browser.observe").Error; err != nil {
		t.Fatal(err)
	}
	var readiness persistence.CapabilityReadinessSnapshot
	if err := f.db.First(&readiness, "snapshot_id = ?", p.ReadinessSnapshotID).Error; err != nil {
		t.Fatal(err)
	}
	var snapshot model.CapabilityReadinessSnapshot
	if err := proto.Unmarshal(readiness.Payload, &snapshot); err != nil {
		t.Fatal(err)
	}
	snapshot.Capabilities[0].CapabilityId = "browser.observe"
	data, err := proto.Marshal(&snapshot)
	if err != nil {
		t.Fatal(err)
	}
	if err := f.db.Model(&readiness).Updates(map[string]interface{}{"payload": data, "payload_hash": hashBytes(data)}).Error; err != nil {
		t.Fatal(err)
	}
	lease := proto.Clone(f.session).(*model.ClientCapabilityLease)
	lease.Capabilities = append(lease.Capabilities, &model.ClientCapability{
		CapabilityId: "browser.observe", SchemaVersion: "1", Permission: model.CapabilityPermissionState_CAPABILITY_PERMISSION_STATE_GRANTED})
	data, err = proto.Marshal(lease)
	if err != nil {
		t.Fatal(err)
	}
	if err := f.db.Model(&persistence.ClientCapabilityLease{}).Where("session_id = ?", lease.CapabilitySessionId).
		Update("lease_payload", data).Error; err != nil {
		t.Fatal(err)
	}
	f.seedPinnedRuntimeAuthority(t, p, 0)
	row := &persistence.BrowserSession{ID: "brows-01ARZ3NDEKTSV4RRFFQ69G5FAV", ActorPTID: f.actorID,
		ConversationID: p.ConversationID, DeviceID: f.deviceID, TurnID: "historical-creation-turn",
		Status: browserStatusActive, Lease: browserLeaseAgent,
		TabsJSON: `[{"tabId":"tab-1","generation":1,"url":"https://fixture.invalid/login"}]`}
	if err := f.db.Create(row).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := f.service.ProposeAuthorizedBatch(context.Background(), p); err != nil {
		t.Fatal(err)
	}
	browser := NewBrowserSessionService()
	browser.SetDB(f.db)
	browser.SetCapabilityProofService(f.service.capabilityProof)
	browser.now = f.service.now
	request := &model.RequestBrowserHandoffRequest{
		IntentId: "bhi:0:" + strings.Repeat("e", 32), ConversationId: p.ConversationID,
		SessionId: row.ID, TabId: "tab-1", CapabilitySessionId: lease.CapabilitySessionId,
		ExpectedSource: &model.BrowserHandoffSource{Source: &model.BrowserHandoffSource_Active{
			Active: &model.ActiveBrowserHandoffSource{TurnId: p.TurnID, AttemptId: p.AttemptID}}}}
	f.signRequest(t, request, model.ClientCapabilityCommandDomain_CLIENT_CAPABILITY_COMMAND_DOMAIN_REQUEST_BROWSER_HANDOFF, "actual-active-source", 107)
	return f, browser, request
}

func TestBrowserActiveIntentUsesOriginalClientDispatchNotCreationTurn(t *testing.T) {
	f, s, request := activeBrowserRequestFixture(t)
	response, err := s.RequestHandoff(context.Background(), f.actorID, f.deviceID, request)
	if err != nil || response.Intent.State != model.BrowserHandoffIntentState_BROWSER_HANDOFF_INTENT_STATE_PENDING ||
		response.Intent.RuntimeSnapshotHash == "" || response.Intent.SourceToolBatchId == "" ||
		response.Intent.Source.GetActive().TurnId == response.Session.TurnId {
		t.Fatalf("actual dispatch source = %+v %v", response, err)
	}
	if replay, err := s.RequestHandoff(context.Background(), f.actorID, f.deviceID, request); err != nil ||
		!replay.Replayed || !proto.Equal(response.Intent, replay.Intent) {
		t.Fatalf("active replay = %+v %v", replay, err)
	}
}

func TestBrowserActiveUnknownEffectCannotExpireIntoControlAuthority(t *testing.T) {
	f, s, request := activeBrowserRequestFixture(t)
	s.now = func() time.Time { return f.now }
	active := request.ExpectedSource.GetActive()
	if err := f.db.Model(&persistence.ToolCall{}).Where("turn_id = ? AND attempt_id = ?", active.TurnId, active.AttemptId).
		Update("status", persistence.ToolCallStatusUnknownSideEffect).Error; err != nil {
		t.Fatal(err)
	}
	response, err := s.RequestHandoff(context.Background(), f.actorID, f.deviceID, request)
	if err != nil || response.Intent.State != model.BrowserHandoffIntentState_BROWSER_HANDOFF_INTENT_STATE_RECONCILIATION_REQUIRED {
		t.Fatalf("unknown original effect = %+v %v", response, err)
	}
	f.now = f.now.Add(browserIntentBoundaryTimeout + time.Second)
	rows, err := s.List(context.Background(), f.actorID, request.ConversationId)
	if err != nil || len(rows) != 1 || rows[0].IntentJSON == "" || rows[0].Lease != browserLeaseAgent {
		t.Fatalf("unknown effect expired into authority: %+v %v", rows, err)
	}
	if _, err := s.Update(context.Background(), f.actorID, &model.UpdateBrowserSessionRequest{
		SessionId: request.SessionId, ControlAction: "takeover", HandoffIntentId: request.IntentId,
		ExpectedIntentRevision: response.Intent.Revision, TabId: request.TabId}); err == nil {
		t.Fatal("unknown effect authorized a control transfer")
	}
}

func TestBrowserPendingReadUsesOriginalContractedAuthority(t *testing.T) {
	for _, periodic := range []bool{false, true} {
		t.Run(fmt.Sprint(periodic), func(t *testing.T) {
			f, s, request := activeBrowserRequestFixture(t)
			ctx := context.Background()
			if _, err := s.RequestHandoff(ctx, f.actorID, f.deviceID, request); err != nil {
				t.Fatal(err)
			}
			if err := f.db.Model(&persistence.AgentCapabilityBinding{}).Where("capability_id = ?", "browser.observe").
				Update("enabled", false).Error; err != nil {
				t.Fatal(err)
			}
			var rows []persistence.BrowserSession
			var err error
			if periodic {
				rows, err = s.Reconcile(ctx, f.actorID, &model.ReconcileBrowserSessionsRequest{
					DeviceId: f.deviceID, LiveSessionIds: []string{request.SessionId}})
			} else {
				rows, err = s.List(ctx, f.actorID, request.ConversationId, request.SessionId)
			}
			if err != nil || len(rows) != 1 || rows[0].IntentJSON != "" || rows[0].Lease != browserLeaseAgent {
				t.Fatalf("contracted authority kept pending control: %+v %v", rows, err)
			}
			receipts, err := browserIntentReceipts(&rows[0], f.now)
			if err != nil || len(receipts) != 1 || receipts[0].Reason != "authority_unavailable" {
				t.Fatalf("contracted authority receipt: %+v %v", receipts, err)
			}
		})
	}
}

func TestBrowserActiveIntentRejectsMissingReplacedOrNativeCallbackSource(t *testing.T) {
	for _, change := range []string{"claim", "device", "attempt", "ended", "native-without-callback"} {
		t.Run(change, func(t *testing.T) {
			f, s, request := activeBrowserRequestFixture(t)
			active := request.ExpectedSource.GetActive()
			var err error
			switch change {
			case "claim":
				err = f.db.Model(&persistence.ToolCall{}).Where("turn_id = ? AND attempt_id = ?", active.TurnId, active.AttemptId).
					Update("execution_claim_id", "").Error
			case "device":
				err = f.db.Model(&persistence.ToolCall{}).Where("turn_id = ? AND attempt_id = ?", active.TurnId, active.AttemptId).
					Update("target_device_id", "foreign-device").Error
			case "attempt":
				err = f.db.Create(&persistence.TurnAttempt{ID: "successor-attempt", TurnID: active.TurnId,
					AttemptIndex: 2, Status: "running", StartedAt: f.now}).Error
			case "ended":
				err = f.db.Model(&persistence.AgentTurn{}).Where("id = ?", active.TurnId).Update("status", "completed").Error
			case "native-without-callback":
				var attempt persistence.TurnAttempt
				if err := f.db.First(&attempt, "id = ?", active.AttemptId).Error; err != nil {
					t.Fatal(err)
				}
				snapshot, err := persistence.UnmarshalRuntimeSnapshot(attempt.RuntimeSnapshot)
				if err != nil {
					t.Fatal(err)
				}
				snapshot.RuntimeKind, snapshot.ProviderRuntimeKind = model.RuntimeKind_RUNTIME_KIND_EXTERNAL_AGENT, providerRuntimeCLI
				snapshot.ExecutionSelection = &model.ExecutionSelection{Kind: model.ExecutionSelectionKind_EXECUTION_SELECTION_KIND_CLI,
					RecordId: snapshot.ProviderRecordId, TargetId: "actual-cli"}
				data, err := persistence.MarshalRuntimeSnapshot(snapshot)
				if err != nil {
					t.Fatal(err)
				}
				digest, err := runtimeSnapshotHash(snapshot)
				if err != nil {
					t.Fatal(err)
				}
				if err := f.db.Model(&attempt).Updates(map[string]interface{}{"runtime_snapshot": data, "runtime_snapshot_hash": digest}).Error; err != nil {
					t.Fatal(err)
				}
				s.SetTurnService(&TurnService{})
			}
			if err != nil {
				t.Fatal(err)
			}
			if _, err := s.RequestHandoff(context.Background(), f.actorID, f.deviceID, request); err == nil {
				t.Fatal("unverified source accepted an active intent")
			}
			var row persistence.BrowserSession
			if err := f.db.First(&row, "id = ?", request.SessionId).Error; err != nil ||
				row.IntentGeneration != 0 || row.IntentJSON != "" || row.Lease != browserLeaseAgent {
				t.Fatalf("source refusal changed browser authority: %+v %v", row, err)
			}
		})
	}
}

func TestBrowserIntentRetainedReturnNeedsExactWorkerConfirmation(t *testing.T) {
	f, s, request := retainedBrowserFixture(t)
	ctx := context.Background()
	if _, err := s.RequestHandoff(ctx, f.actorID, f.deviceID, request); err != nil {
		t.Fatal(err)
	}
	takeover := &model.UpdateBrowserSessionRequest{
		SessionId: request.SessionId, HandoffRequestId: request.IntentId, TabId: request.TabId,
		ControlAction: "takeover", HandoffIntentId: request.IntentId, ExpectedIntentRevision: 1,
	}
	taken, err := s.Update(ctx, f.actorID, takeover)
	if err != nil || taken.LeaseVersion != 1 || !taken.ReservationActive {
		t.Fatalf("takeover = %+v %v", taken, err)
	}
	returnRequest := proto.Clone(takeover).(*model.UpdateBrowserSessionRequest)
	returnRequest.ControlAction, returnRequest.ExpectedLeaseVersion, returnRequest.ExpectedIntentRevision = "return", 1, 2
	returnRequest.Tabs = []*model.BrowserTab{{TabId: "tab-1", Url: "https://fixture.invalid/home", Generation: 2}}
	returned, err := s.Update(ctx, f.actorID, returnRequest)
	if err != nil || !returned.ReservationActive || returned.Lease != browserLeaseAgent {
		t.Fatalf("unconfirmed return released reservation: %+v %v", returned, err)
	}
	confirmation := &model.ConfirmBrowserHandoffControlRequest{
		ConversationId: request.ConversationId, SourceSessionId: request.SessionId, SessionId: request.SessionId,
		IntentId: request.IntentId, TabId: request.TabId, ExpectedIntentRevision: 3,
		LeaseVersion: 2, DecisionOwner: model.BrowserHandoffDecisionOwner_BROWSER_HANDOFF_DECISION_OWNER_RETAINED_BROWSER,
		HandoffRequestId: request.IntentId, Action: "return", TabGeneration: 2,
		CapabilitySessionId: f.session.CapabilitySessionId,
	}
	wrong := proto.Clone(confirmation).(*model.ConfirmBrowserHandoffControlRequest)
	wrong.TabGeneration++
	f.signRequest(t, wrong, model.ClientCapabilityCommandDomain_CLIENT_CAPABILITY_COMMAND_DOMAIN_CONFIRM_BROWSER_HANDOFF_CONTROL, "wrong-confirm", 80)
	if _, err := s.ConfirmHandoffControl(ctx, f.actorID, f.deviceID, wrong); err == nil {
		t.Fatal("wrong native generation released the reservation")
	}
	f.signRequest(t, confirmation, model.ClientCapabilityCommandDomain_CLIENT_CAPABILITY_COMMAND_DOMAIN_CONFIRM_BROWSER_HANDOFF_CONTROL, "confirm", 81)
	confirmed, err := s.ConfirmHandoffControl(ctx, f.actorID, f.deviceID, confirmation)
	if err != nil || confirmed.Intent.State != model.BrowserHandoffIntentState_BROWSER_HANDOFF_INTENT_STATE_CLOSED {
		t.Fatalf("confirm = %+v %v", confirmed, err)
	}
	replay, err := s.ConfirmHandoffControl(ctx, f.actorID, f.deviceID, confirmation)
	if err != nil || !replay.Replayed || !proto.Equal(confirmed.Intent, replay.Intent) {
		t.Fatalf("confirmation replay = %+v %v", replay, err)
	}
	var row persistence.BrowserSession
	if err := f.db.First(&row, "id = ?", request.SessionId).Error; err != nil {
		t.Fatal(err)
	}
	if row.ReservationActive || row.IntentJSON != "" || row.IntentGeneration != 1 {
		t.Fatalf("confirmation did not release the original reservation: %+v", row)
	}
	for _, table := range []interface{}{&persistence.ToolCall{}, &persistence.ToolResult{}, &persistence.ToolContinuation{}} {
		var count int64
		if err := f.db.Model(table).Count(&count).Error; err != nil || count != 0 {
			t.Fatalf("retained return invented tool facts: %d %v", count, err)
		}
	}
}

func TestBrowserIntentExpiredReplayCannotReenterGeneration(t *testing.T) {
	f, s, request := retainedBrowserFixture(t)
	ctx := context.Background()
	if _, err := s.RequestHandoff(ctx, f.actorID, f.deviceID, request); err != nil {
		t.Fatal(err)
	}
	f.now = f.now.Add(browserIntentBoundaryTimeout + time.Second)
	s.now = func() time.Time { return f.now }
	s.proof.now = s.now
	if _, err := s.Update(ctx, f.actorID, &model.UpdateBrowserSessionRequest{
		SessionId: request.SessionId, Status: model.BrowserSessionStatus_BROWSER_SESSION_STATUS_ACTIVE,
		Lease: model.BrowserControlLease_BROWSER_CONTROL_LEASE_AGENT,
		Tabs:  []*model.BrowserTab{{TabId: request.TabId, Generation: 1, Url: "https://fixture.invalid/login"}},
	}); err != nil {
		t.Fatal(err)
	}
	// Re-signing recovers the same immutable identity, not the command nonce.
	request.CommandProof = nil
	f.signRequest(t, request, model.ClientCapabilityCommandDomain_CLIENT_CAPABILITY_COMMAND_DOMAIN_REQUEST_BROWSER_HANDOFF, "expired-read", 90)
	read, err := s.RequestHandoff(ctx, f.actorID, f.deviceID, request)
	if err != nil || !read.Replayed || read.Intent.Reason != "request_expired" {
		t.Fatalf("bounded closed read = %+v %v", read, err)
	}
	f.now = f.now.Add(browserControlReceiptLifetime + time.Second)
	request.CommandProof = nil
	f.signRequest(t, request, model.ClientCapabilityCommandDomain_CLIENT_CAPABILITY_COMMAND_DOMAIN_REQUEST_BROWSER_HANDOFF, "evicted", 91)
	if _, err := s.RequestHandoff(ctx, f.actorID, f.deviceID, request); err == nil || !strings.Contains(err.Error(), "replay_expired") {
		t.Fatalf("evicted identity was not rejected by generation: %v", err)
	}
}

func TestBrowserIntentUnknownHostKeepsReservation(t *testing.T) {
	f, s, request := retainedBrowserFixture(t)
	if _, err := s.RequestHandoff(context.Background(), f.actorID, f.deviceID, request); err != nil {
		t.Fatal(err)
	}
	rows, err := s.Reconcile(context.Background(), f.actorID, &model.ReconcileBrowserSessionsRequest{DeviceId: f.deviceID})
	if err != nil || len(rows) != 1 || !rows[0].ReservationActive {
		t.Fatalf("unknown host released reservation: %+v %v", rows, err)
	}
	intent, err := browserIntent(&rows[0])
	if err != nil || intent.State != model.BrowserHandoffIntentState_BROWSER_HANDOFF_INTENT_STATE_RECONCILIATION_REQUIRED {
		t.Fatalf("unknown host intent = %+v %v", intent, err)
	}
	if err := s.Remove(context.Background(), f.actorID, request.SessionId); err != nil {
		t.Fatal(err)
	}
	var row persistence.BrowserSession
	if err := f.db.First(&row, "id = ?", request.SessionId).Error; err != nil || row.ReservationActive {
		t.Fatalf("known resource closure did not release reservation: %+v %v", row, err)
	}
}

func TestBrowserIntentListReconcilesAndRemoveRetainsBoundedClosedRead(t *testing.T) {
	for _, exact := range []bool{false, true} {
		t.Run(fmt.Sprintf("exact=%v", exact), func(t *testing.T) {
			f, s, request := retainedBrowserFixture(t)
			s.now = func() time.Time { return f.now }
			s.proof.now = s.now
			ctx := context.Background()
			if _, err := s.RequestHandoff(ctx, f.actorID, f.deviceID, request); err != nil {
				t.Fatal(err)
			}
			f.now = f.now.Add(browserIntentBoundaryTimeout + time.Second)
			var selection []string
			if exact {
				selection = []string{request.SessionId}
			}
			rows, err := s.List(ctx, f.actorID, request.ConversationId, selection...)
			if err != nil || len(rows) != 1 || rows[0].IntentJSON != "" || rows[0].ReservationActive {
				t.Fatalf("read did not reconcile expired request: %+v %v", rows, err)
			}
			if err := s.Remove(ctx, f.actorID, request.SessionId); err != nil {
				t.Fatal(err)
			}
			// A second remove and periodic scan must not drop the only exact receipt.
			if err := s.Remove(ctx, f.actorID, request.SessionId); err != nil {
				t.Fatal(err)
			}
			rows, err = s.Reconcile(ctx, f.actorID, &model.ReconcileBrowserSessionsRequest{DeviceId: f.deviceID})
			if err != nil || len(rows) != 1 || rows[0].Status != browserStatusClosed {
				t.Fatalf("cleanup dropped recent intent receipt: %+v %v", rows, err)
			}
			request.CommandProof = nil
			f.signRequest(t, request, model.ClientCapabilityCommandDomain_CLIENT_CAPABILITY_COMMAND_DOMAIN_REQUEST_BROWSER_HANDOFF, "closed-exact", 94)
			replay, err := s.RequestHandoff(ctx, f.actorID, f.deviceID, request)
			if err != nil || !replay.Replayed || replay.Intent.Reason != "request_expired" {
				t.Fatalf("closed replay = %+v %v", replay, err)
			}
			f.now = f.now.Add(browserControlReceiptLifetime + time.Second)
			rows, err = s.Reconcile(ctx, f.actorID, &model.ReconcileBrowserSessionsRequest{DeviceId: f.deviceID})
			if err != nil || len(rows) != 0 {
				t.Fatalf("expired closed metadata was retained: %+v %v", rows, err)
			}
		})
	}
}

func TestBrowserIntentExactRequestReadReconcilesBeforeReplay(t *testing.T) {
	f, s, request := retainedBrowserFixture(t)
	s.now = func() time.Time { return f.now }
	s.proof.now = s.now
	if _, err := s.RequestHandoff(context.Background(), f.actorID, f.deviceID, request); err != nil {
		t.Fatal(err)
	}
	f.now = f.now.Add(browserIntentBoundaryTimeout + time.Second)
	request.CommandProof = nil
	f.signRequest(t, request, model.ClientCapabilityCommandDomain_CLIENT_CAPABILITY_COMMAND_DOMAIN_REQUEST_BROWSER_HANDOFF, "request-read", 96)
	replay, err := s.RequestHandoff(context.Background(), f.actorID, f.deviceID, request)
	if err != nil || !replay.Replayed || replay.Intent.Reason != "request_expired" || replay.Session.Intent != nil {
		t.Fatalf("exact replay returned stale authority: %+v %v", replay, err)
	}
}

func TestBrowserRetainedReplacementKeepsOriginalReplayAndClock(t *testing.T) {
	for _, versions := range [][2]uint64{{2, 1}, {2, 2}, {1, 4}} {
		t.Run(fmt.Sprint(versions), func(t *testing.T) {
			f, s, request := retainedBrowserFixture(t)
			ctx := context.Background()
			targetID := "brows-01ARZ3NDEKTSV4RRFFQ69G5FAW"
			if err := f.db.Model(&persistence.BrowserSession{}).Where("id = ?", request.SessionId).
				Update("lease_version", versions[0]).Error; err != nil {
				t.Fatal(err)
			}
			if err := f.db.Create(&persistence.BrowserSession{ID: targetID, ActorPTID: f.actorID,
				ConversationID: request.ConversationId, DeviceID: f.deviceID, Status: browserStatusActive,
				Lease: browserLeaseAgent, LeaseVersion: versions[1],
				TabsJSON: `[{"tabId":"replacement-tab","generation":3,"url":"https://fixture.invalid/another"}]`}).Error; err != nil {
				t.Fatal(err)
			}
			request.ExpectedLeaseVersion, request.CommandProof = versions[0], nil
			f.signRequest(t, request, model.ClientCapabilityCommandDomain_CLIENT_CAPABILITY_COMMAND_DOMAIN_REQUEST_BROWSER_HANDOFF, "clock-intent", 98)
			if _, err := s.RequestHandoff(ctx, f.actorID, f.deviceID, request); err != nil {
				t.Fatal(err)
			}
			replace := &model.UpdateBrowserSessionRequest{SessionId: request.SessionId,
				HandoffRequestId: request.IntentId, HandoffIntentId: request.IntentId, ExpectedIntentRevision: 1,
				ExpectedLeaseVersion: versions[0], ControlAction: "replace", TabId: "replacement-tab",
				ReplacementSessionId: targetID, ReplacementExpectedLeaseVersion: versions[1]}
			first, err := s.Update(ctx, f.actorID, replace)
			if err != nil || first.LeaseVersion != max(versions[0], versions[1])+1 || first.IntentGeneration != 1 {
				t.Fatalf("replacement clock = %+v %v", first, err)
			}
			second, err := s.Update(ctx, f.actorID, replace)
			if err != nil || second.LeaseVersion != first.LeaseVersion {
				t.Fatalf("replacement replay advanced clock = %+v %v", second, err)
			}
			replay, err := s.RequestHandoff(ctx, f.actorID, f.deviceID, request)
			if err != nil || !replay.Replayed || replay.Intent.CanonicalSessionId != targetID || replay.Session.SessionId != targetID {
				t.Fatalf("old request lost canonical mapping = %+v %v", replay, err)
			}
			var source persistence.BrowserSession
			if err := f.db.First(&source, "id = ?", request.SessionId).Error; err != nil ||
				source.LeaseVersion != versions[0]+1 || source.ReservationActive || source.IntentJSON != "" {
				t.Fatalf("source tombstone = %+v %v", source, err)
			}
			finalID := "brows-01ARZ3NDEKTSV4RRFFQ69G5FAX"
			if err := f.db.Create(&persistence.BrowserSession{ID: finalID, ActorPTID: f.actorID,
				ConversationID: request.ConversationId, DeviceID: f.deviceID, Status: browserStatusActive,
				Lease: browserLeaseAgent, LeaseVersion: 1,
				TabsJSON: `[{"tabId":"final-tab","generation":4,"url":"https://fixture.invalid/final"}]`}).Error; err != nil {
				t.Fatal(err)
			}
			movedIntent, err := browserIntent(second)
			if err != nil { t.Fatal(err) }
			moved, err := s.Update(ctx, f.actorID, &model.UpdateBrowserSessionRequest{
				SessionId: targetID, HandoffRequestId: request.IntentId, HandoffIntentId: request.IntentId,
				ExpectedIntentRevision: movedIntent.Revision, ExpectedLeaseVersion: second.LeaseVersion,
				ControlAction: "replace", TabId: "final-tab", ReplacementSessionId: finalID, ReplacementExpectedLeaseVersion: 1})
			if err != nil { t.Fatal(err) }
			replay, err = s.RequestHandoff(ctx, f.actorID, f.deviceID, request)
			if err != nil || !replay.Replayed || replay.Intent.CanonicalSessionId != finalID ||
				replay.Session.SessionId != finalID || replay.Session.LeaseVersion != moved.LeaseVersion {
				t.Fatalf("two replacements lost original intent readback: %+v %v", replay, err)
			}
			if _, err := s.Update(ctx, f.actorID, replace); err == nil {
				t.Fatal("original transfer replay applied after a second replacement")
			}
		})
	}
}

func TestBrowserReservationsHoldAllFinalFIFOAdmissions(t *testing.T) {
	db := openTurnAdmissionDB(t, t.Name())
	seedAdmissionConversation(t, db)
	s := newTurnAdmissionServiceWithDB(db)
	for _, id := range []string{"first-browser", "second-browser"} {
		if err := db.Create(&persistence.BrowserSession{ID: id, ConversationID: "conversation-1",
			ActorPTID: "ptid:actor-1", DeviceID: "device", Status: browserStatusActive,
			Lease: browserLeaseAgent, ReservationActive: true}).Error; err != nil {
			t.Fatal(err)
		}
	}
	ctx := context.Background()
	first, err := s.Admit(ctx, "ptid:actor-1", admissionRequest("first-held", "first"))
	if err != nil || first.Status != model.TurnAdmissionStatus_TURN_ADMISSION_STATUS_QUEUED {
		t.Fatalf("ordinary Send bypassed hold: %+v %v", first, err)
	}
	original := first.QueueEntry
	if admitted, err := s.AdmitNext(ctx, "ptid:actor-1", "conversation-1"); err != nil || admitted != nil {
		t.Fatalf("AdmitNext bypassed hold: %+v %v", admitted, err)
	}
	if err := db.Model(&persistence.BrowserSession{}).Where("id = ?", "first-browser").Update("reservation_active", false).Error; err != nil {
		t.Fatal(err)
	}
	if admitted, err := s.AdmitNext(ctx, "ptid:actor-1", "conversation-1"); err != nil || admitted != nil {
		t.Fatalf("one release cleared another reservation: %+v %v", admitted, err)
	}
	if err := db.Model(&persistence.BrowserSession{}).Where("id = ?", "second-browser").Update("reservation_active", false).Error; err != nil {
		t.Fatal(err)
	}
	late, err := s.Admit(ctx, "ptid:actor-1", admissionRequest("late-send", "must not overtake"))
	if err != nil || late.Status != model.TurnAdmissionStatus_TURN_ADMISSION_STATUS_QUEUED {
		t.Fatalf("late Send overtook pending FIFO: %+v %v", late, err)
	}
	promoted, err := s.AdmitNext(ctx, "ptid:actor-1", "conversation-1")
	if err != nil || promoted == nil || promoted.Admission.TurnId != first.TurnId {
		t.Fatalf("wrong FIFO identity promoted: %+v %v", promoted, err)
	}
	var entry persistence.TurnQueueEntry
	if err := db.First(&entry, "id = ?", original.QueueEntryId).Error; err != nil ||
		entry.AdmittedTurnID != first.TurnId || entry.QueueSequence != original.QueueSequence {
		t.Fatalf("hold rewrote original queue identity: %+v %v", entry, err)
	}
	var turn persistence.AgentTurn
	if err := db.First(&turn, "id = ?", first.TurnId).Error; err != nil || turn.Status != string(domain.TurnStatusRunning) {
		t.Fatalf("original bound Turn was not promoted: %+v %v", turn, err)
	}
}

func TestBrowserReservationsHoldProcessExitWithoutLosingOriginalFacts(t *testing.T) {
	f := newProcessFixture(t)
	for _, id := range []string{"process-browser-one", "process-browser-two"} {
		if err := f.db.Create(&persistence.BrowserSession{ID: id, ActorPTID: f.actorID,
			ConversationID: f.identity.ConversationId, DeviceID: f.deviceID,
			Status: browserStatusActive, Lease: browserLeaseAgent, ReservationActive: true}).Error; err != nil {
			t.Fatal(err)
		}
	}
	exit := f.exit()
	if control := f.observe(t, exit); control.NotificationDisposition != "pending" {
		t.Fatalf("process exit bypassed browser hold: %+v", control)
	}
	var row persistence.TerminalSession
	if err := f.db.First(&row, "id = ?", f.identity.SessionId).Error; err != nil ||
		row.Status != terminalStatusExited || row.NotificationTurnID != "" || row.ReservedTools != 0 {
		t.Fatalf("hold lost exit fact or reserved successor: %+v %v", row, err)
	}
	for _, id := range []string{"process-browser-one", "process-browser-two"} {
		if err := f.db.Model(&persistence.BrowserSession{}).Where("id = ?", id).Update("reservation_active", false).Error; err != nil {
			t.Fatal(err)
		}
		if row.NotificationRetryAt == nil {
			t.Fatal("held exit has no original retry boundary")
		}
		f.setNow(row.NotificationRetryAt.Add(time.Millisecond))
		if err := f.terminal.ReconcileProcessNotifications(context.Background()); err != nil {
			t.Fatal(err)
		}
		if err := f.db.First(&row, "id = ?", f.identity.SessionId).Error; err != nil {
			t.Fatal(err)
		}
		if id == "process-browser-one" && row.NotificationDisposition != "pending" {
			t.Fatal("releasing one browser admitted a process successor")
		}
	}
	if row.NotificationDisposition != "admitted" || row.NotificationTurnID == "" {
		t.Fatalf("last release lost original process successor: %+v", row)
	}
	var observation model.TerminalProcessObservation
	if err := proto.Unmarshal(row.ProcessObservation, &observation); err != nil || !proto.Equal(&observation, exit) {
		t.Fatalf("hold rewrote original exit observation: %+v %v", &observation, err)
	}
	var result persistence.ToolResult
	if err := f.db.First(&result, "id = ?", f.result.ID).Error; err != nil ||
		string(result.BoundedResult) != string(f.result.BoundedResult) {
		t.Fatalf("hold rewrote original process receipt: %+v %v", result, err)
	}
}
