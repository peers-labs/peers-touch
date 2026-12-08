package federation

import (
	"bytes"
	"context"
	"sync"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/federation/application"
	"github.com/peers-labs/peers-touch/station/app/subserver/federation/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/federation/infrastructure"
	pb "github.com/peers-labs/peers-touch/station/app/subserver/federation/pb"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
)

type handoverFixture struct {
	id                   string
	cfg                  *testnetSeedConfig
	db                   *gorm.DB
	authority, successor *application.FederationService
	ledger, nextLedger   *application.LedgerService
	repos, nextRepos     *infrastructure.Repos
	stationKey, nextKey  *domain.StationSigningKey
	input                *application.HandoverSequencerInput
	events               []*pb.LedgerEvent
}

func newHandoverFixture(t *testing.T) *handoverFixture {
	t.Helper()
	ctx := context.Background()
	f := &handoverFixture{cfg: defaultTestnetSeedConfig(), db: setupTestDB(t)}
	sqlDB, err := f.db.DB()
	if err != nil {
		t.Fatal(err)
	}
	sqlDB.SetMaxOpenConns(1)
	f.stationKey, f.nextKey = newStationTestKey(t), newStationTestKey(t)
	f.authority, f.ledger, f.repos = setupTestServicesWithKey(t, f.db, f.stationKey)
	if err := seedTestnet(t, ctx, f.cfg, f.authority, f.ledger); err != nil {
		t.Fatal(err)
	}
	feds, err := f.repos.Federation.ListByStation(ctx, "")
	if err != nil {
		t.Fatal(err)
	}
	f.id = feds[0].FederationID
	f.events, err = f.ledger.FetchAllEvents(ctx, f.id)
	if err != nil {
		t.Fatal(err)
	}
	f.successor, f.nextLedger, f.nextRepos = setupTestServicesWithKey(t, setupTestDB(t), f.nextKey)
	nextActorKey, _, err := domain.NewActorKeyService(f.nextRepos.ActorSigningKey).
		GenerateKeyPair(ctx, f.cfg.Stations[1].ActorPTID)
	if err != nil {
		t.Fatal(err)
	}
	if err := f.successor.BootstrapReplica(ctx, &application.BootstrapFederationReplicaInput{
		FederationID: f.id, LocalActorPTID: f.cfg.Stations[1].ActorPTID,
		LocalStationPeerID:                f.cfg.Stations[1].PeerID,
		ExpectedSequencerStationPeerID:    f.cfg.Stations[0].PeerID,
		ExpectedSequencerStationPublicKey: f.stationKey.PublicKey, Events: f.events,
	}); err != nil {
		t.Fatal(err)
	}
	f.input = &application.HandoverSequencerInput{
		FederationID: f.id, CurrentStationPeerID: f.cfg.Stations[0].PeerID,
		Successor: domain.LedgerAuthority{
			StationPeerID: f.cfg.Stations[1].PeerID, StationPublicKey: f.nextKey.PublicKey,
			ActorPTID: f.cfg.Stations[1].ActorPTID, ActorHandle: f.cfg.Stations[1].FederatedHandle,
			ActorPublicKey: nextActorKey,
		},
		Reason: "explicit handover",
	}
	return f
}

func TestSequencerHandoverTransfersTrustAndAllowsSuccessorContinuation(t *testing.T) {
	ctx := context.Background()
	f := newHandoverFixture(t)
	event, err := f.authority.HandoverSequencer(ctx, f.input)
	if err != nil {
		t.Fatal(err)
	}
	if event.StationPeerId != f.cfg.Stations[0].PeerID || event.Seq != uint64(len(f.events)) {
		t.Fatal("handover was not signed and ordered by the old authority")
	}
	// A receiver that bootstrapped before the handover must accept it and
	// atomically acquire the next authority and owner role.
	manager := NewLedgerSyncManager(f.nextLedger, f.nextRepos.Federation, f.nextRepos.LedgerEvent,
		f.nextRepos.SyncCursor, f.nextRepos.Membership, NewLedgerEventPublisher(f.nextRepos.LocalActor),
		nil, f.cfg.Stations[1].PeerID)
	for range 2 {
		if err := manager.ApplyRemoteEvent(ctx, event); err != nil {
			t.Fatal(err)
		}
	}
	// An untrusted bootstrap cannot invent a genesis and merely name a real
	// Station's public key as successor. The pinned current key must have
	// signed the head; a new admission by the successor supplies that proof.
	if err := f.nextLedger.ValidateBootstrapEventsFromSequencer(f.id, f.nextKey.PublicKey,
		append(f.events, event)); err == nil {
		t.Fatal("bootstrap accepted successor-key nomination without current-key signature")
	}
	for _, repos := range []*infrastructure.Repos{f.repos, f.nextRepos} {
		stored, err := repos.Federation.GetByID(ctx, f.id)
		if err != nil || stored.SequencerStationPeerID != f.input.Successor.StationPeerID ||
			stored.HeadSeq != event.Seq || !bytes.Equal(stored.HeadHash, event.EventHash) {
			t.Fatalf("handover projection: state=%v error=%v", stored, err)
		}
		oldRole, err := repos.ActorRole.GetByActor(ctx, f.id, f.cfg.Stations[0].ActorPTID)
		if err != nil || oldRole == nil || oldRole.Role != "federation_member" {
			t.Fatalf("old owner role: %v error=%v", oldRole, err)
		}
		nextRole, err := repos.ActorRole.GetByActor(ctx, f.id, f.input.Successor.ActorPTID)
		if err != nil || nextRole == nil || nextRole.Role != "federation_owner" {
			t.Fatalf("successor owner role: %v error=%v", nextRole, err)
		}
	}
	if _, err := f.authority.ApproveJoinAsSequencer(ctx, f.id, "old-writer", "Old", "http://old.example"); err == nil {
		t.Fatal("old Station continued with the new head")
	}
	if _, err := f.successor.ApproveJoinAsSequencer(ctx, f.id, "node-d", "Fourth", "http://fourth.example"); err != nil {
		t.Fatalf("successor could not continue with its own keys: %v", err)
	}
	all, err := f.nextLedger.FetchAllEvents(ctx, f.id)
	if err != nil {
		t.Fatal(err)
	}
	last := all[len(all)-1]
	if last.ActorPtid != f.input.Successor.ActorPTID || last.StationPeerId != f.input.Successor.StationPeerID {
		t.Fatal("successor event reused the founder identity")
	}
	if _, err := f.ledger.CommitRemoteEvent(ctx, last); err != nil {
		t.Fatalf("old Station receiver rejected successor: %v", err)
	}
	fresh, _, freshRepos := setupTestServices(t)
	if err := fresh.BootstrapReplica(ctx, &application.BootstrapFederationReplicaInput{
		FederationID: f.id, LocalActorPTID: f.cfg.Stations[2].ActorPTID,
		LocalStationPeerID:                f.cfg.Stations[2].PeerID,
		ExpectedSequencerStationPeerID:    f.input.Successor.StationPeerID,
		ExpectedSequencerStationPublicKey: f.nextKey.PublicKey, Events: all,
	}); err != nil {
		t.Fatalf("bootstrap after handover rejected authenticated history: %v", err)
	}
	original, err := f.authority.Replay(ctx, f.id)
	if err != nil {
		t.Fatal(err)
	}
	replayed, err := fresh.Replay(ctx, f.id)
	if err != nil || !bytes.Equal(original.HeadHash, replayed.HeadHash) ||
		replayed.SequencerStationPeerID != f.input.Successor.StationPeerID {
		t.Fatalf("replay/bootstrap diverged: state=%v error=%v", replayed, err)
	}
	owner, err := freshRepos.ActorRole.GetByActor(ctx, f.id, f.input.Successor.ActorPTID)
	if err != nil || owner == nil || owner.Role != "federation_owner" {
		t.Fatalf("fresh bootstrap lost successor owner: %v %v", owner, err)
	}
	// Old authority signatures remain insufficient even if it fabricates a
	// fresh sequence and valid hashes after the successor event.
	forged := proto.Clone(event).(*pb.LedgerEvent)
	forged.EventId, forged.Seq, forged.PrevHash = "stale-writer", last.Seq+1, last.EventHash
	oldActorKey, err := domain.NewActorKeyService(f.repos.ActorSigningKey).
		GetPrivateKey(ctx, f.cfg.Stations[0].ActorPTID)
	if err != nil {
		t.Fatal(err)
	}
	signTestLedgerEvent(t, forged, oldActorKey, f.stationKey.PrivateKey)
	if _, err := f.nextRepos.LedgerCommitter.Commit(ctx, forged); err == nil {
		t.Fatal("repository accepted old authority with fresh head")
	}
}

func TestSequencerHandoverRejectsInvalidSuccessorWithoutStateChange(t *testing.T) {
	f := newHandoverFixture(t)
	cases := []struct {
		name string
		edit func(*application.HandoverSequencerInput)
	}{
		{"unknown-member", func(i *application.HandoverSequencerInput) { i.Successor.StationPeerID = "unknown" }},
		{"missing-station-key", func(i *application.HandoverSequencerInput) { i.Successor.StationPublicKey = nil }},
		{"missing-actor-key", func(i *application.HandoverSequencerInput) { i.Successor.ActorPublicKey = nil }},
		{"missing-actor", func(i *application.HandoverSequencerInput) { i.Successor.ActorPTID = "" }},
		{"wrong-old-station", func(i *application.HandoverSequencerInput) { i.CurrentStationPeerID = "unknown" }},
		{"same-station", func(i *application.HandoverSequencerInput) { i.Successor.StationPeerID = i.CurrentStationPeerID }},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			input := *f.input
			tc.edit(&input)
			if _, err := f.authority.HandoverSequencer(context.Background(), &input); err == nil {
				t.Fatal("invalid handover accepted")
			}
			events, err := f.ledger.FetchAllEvents(context.Background(), f.id)
			if err != nil || len(events) != len(f.events) {
				t.Fatalf("failed handover changed history: %v", err)
			}
		})
	}
	_, err := f.authority.ApproveLeaveAsSequencer(context.Background(), f.id,
		f.cfg.Stations[1].ActorPTID, f.cfg.Stations[1].FederatedHandle,
		f.cfg.Stations[1].PeerID, "inactive successor")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.authority.HandoverSequencer(context.Background(), f.input); err == nil {
		t.Fatal("inactive successor accepted")
	}
}

func TestSequencerHandoverProjectionFailureRollsBackTrustHeadAndRoles(t *testing.T) {
	ctx := context.Background()
	f := newHandoverFixture(t)
	if err := f.db.Exec(`CREATE TRIGGER reject_successor_owner BEFORE INSERT ON federation_actor_role
		WHEN NEW.role = 'federation_owner' AND NEW.actor_ptid <> 'ptid:v1:actor:peers:p:a'
		BEGIN SELECT RAISE(ABORT, 'injected owner projection failure'); END`).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := f.authority.HandoverSequencer(ctx, f.input); err == nil {
		t.Fatal("injected transactional failure was ignored")
	}
	stored, err := f.repos.Federation.GetByID(ctx, f.id)
	if err != nil || stored.HeadSeq != uint64(len(f.events)-1) ||
		stored.SequencerStationPeerID != f.input.CurrentStationPeerID {
		t.Fatalf("failed transaction advanced trust/head: %v %v", stored, err)
	}
	oldRole, err := f.repos.ActorRole.GetByActor(ctx, f.id, f.cfg.Stations[0].ActorPTID)
	if err != nil || oldRole == nil || oldRole.Role != "federation_owner" {
		t.Fatalf("failed transaction demoted old owner: %v %v", oldRole, err)
	}
	if err := f.db.Exec("DROP TRIGGER reject_successor_owner").Error; err != nil {
		t.Fatal(err)
	}
	if _, err := f.authority.HandoverSequencer(ctx, f.input); err != nil {
		t.Fatalf("rollback prevented retry: %v", err)
	}
}

func TestSequencerHandoverConcurrentTransfersCommitOnce(t *testing.T) {
	ctx := context.Background()
	f := newHandoverFixture(t)
	var wg sync.WaitGroup
	results := make(chan error, 2)
	for range 2 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, err := f.authority.HandoverSequencer(ctx, f.input)
			results <- err
		}()
	}
	wg.Wait()
	close(results)
	successes := 0
	for err := range results {
		if err == nil {
			successes++
		}
	}
	events, err := f.ledger.FetchAllEvents(ctx, f.id)
	if err != nil || successes != 1 || len(events) != len(f.events)+1 {
		t.Fatalf("competing transfers: successes=%d events=%d error=%v", successes, len(events), err)
	}
}
