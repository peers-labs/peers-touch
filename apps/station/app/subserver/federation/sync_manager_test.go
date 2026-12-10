package federation

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"sync"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/federation/application"
	"github.com/peers-labs/peers-touch/station/app/subserver/federation/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/federation/infrastructure"
	pb "github.com/peers-labs/peers-touch/station/app/subserver/federation/pb"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
)

// The fetch port serves actual signed authority events. Tests control only
// transport pagination/interruption; repositories and verification stay real.
type syncTestFetcher struct {
	head   *pb.LedgerEvent
	page   func(uint64) ([]*pb.LedgerEvent, error)
	target []string
	from   []uint64
}

func (f *syncTestFetcher) FetchHead(_ context.Context, _, peer, _ string) ([]byte, uint64, error) {
	f.target = append(f.target, peer)
	return f.head.EventHash, f.head.Seq, nil
}

func (f *syncTestFetcher) FetchEvents(_ context.Context, _, _, _ string, from uint64, _ uint32) ([]*pb.LedgerEvent, error) {
	f.from = append(f.from, from)
	return f.page(from)
}

type syncTestPublisher struct {
	mu    sync.Mutex
	count int
	err   error
}

func (p *syncTestPublisher) PublishToLocalActors(context.Context, *pb.LedgerEvent) error {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.count++
	return p.err
}

type syncFixture struct {
	id        string
	peer      string
	db        *gorm.DB
	repos     *infrastructure.Repos
	manager   *LedgerSyncManager
	remote    *syncTestFetcher
	publisher *syncTestPublisher
	initial   []*pb.LedgerEvent
	pending   []*pb.LedgerEvent
}

func newSyncFixture(t *testing.T) *syncFixture {
	t.Helper()
	ctx := context.Background()
	authority, ledger, repos := setupTestServices(t)
	cfg := defaultTestnetSeedConfig()
	cfg.Stations = cfg.Stations[:2]
	if err := seedTestnet(t, ctx, cfg, authority, ledger); err != nil {
		t.Fatal(err)
	}
	feds, err := repos.Federation.ListByStation(ctx, "")
	if err != nil || len(feds) != 1 {
		t.Fatalf("seed federations: %v %v", feds, err)
	}
	f := &syncFixture{id: feds[0].FederationID, peer: cfg.Stations[0].PeerID, db: setupTestDB(t)}
	sqlDB, err := f.db.DB()
	if err != nil {
		t.Fatal(err)
	}
	sqlDB.SetMaxOpenConns(1)
	f.initial, err = ledger.FetchAllEvents(ctx, f.id)
	if err != nil {
		t.Fatal(err)
	}
	replica, replicaLedger, replicaRepos := setupTestServicesWithKey(t, f.db, newStationTestKey(t))
	f.repos = replicaRepos
	if err := replica.BootstrapReplica(ctx, &application.BootstrapFederationReplicaInput{
		FederationID: f.id, LocalActorPTID: cfg.Stations[1].ActorPTID,
		LocalStationPeerID: cfg.Stations[1].PeerID, ExpectedSequencerStationPeerID: f.peer,
		ExpectedSequencerStationPublicKey: genesisStationPublicKey(t, f.initial), Events: f.initial,
	}); err != nil {
		t.Fatal(err)
	}
	for i := range 3 {
		if _, err := authority.ApproveJoinAsSequencer(ctx, f.id,
			fmt.Sprintf("sync-peer-%d", i), "Sync member", "http://sync.example"); err != nil {
			t.Fatal(err)
		}
		event, err := repos.LedgerEvent.GetHead(ctx, f.id)
		if err != nil || event == nil {
			t.Fatal(err)
		}
		f.pending = append(f.pending, event)
	}
	f.remote = &syncTestFetcher{head: f.pending[len(f.pending)-1]}
	f.remote.page = func(from uint64) ([]*pb.LedgerEvent, error) {
		var events []*pb.LedgerEvent
		for _, event := range f.pending {
			if event.Seq >= from {
				events = append(events, event)
			}
		}
		return events, nil
	}
	f.publisher = &syncTestPublisher{}
	f.manager = NewLedgerSyncManager(replicaLedger, f.repos.Federation, f.repos.LedgerEvent,
		f.repos.SyncCursor, f.repos.Membership, f.publisher, f.remote, cfg.Stations[1].PeerID)
	return f
}

func (f *syncFixture) tick(t *testing.T) error {
	t.Helper()
	fed, err := f.repos.Federation.GetByID(context.Background(), f.id)
	if err != nil {
		t.Fatal(err)
	}
	return f.manager.syncFederation(context.Background(), fed)
}

func (f *syncFixture) assertProgress(t *testing.T, seq uint64, status string) {
	t.Helper()
	ctx := context.Background()
	head, err := f.repos.LedgerEvent.GetHead(ctx, f.id)
	if err != nil || head == nil || head.Seq != seq {
		t.Fatalf("committed head: %v %v, want seq=%d", head, err, seq)
	}
	cursor, err := f.repos.SyncCursor.Get(ctx, f.id, f.peer)
	if err != nil || cursor == nil || cursor.LastAppliedSeq != seq || cursor.Status != status {
		t.Fatalf("cursor: %v %v, want seq=%d status=%s", cursor, err, seq, status)
	}
}

func TestSyncShortPagesInterruptionAndOverlappingRetry(t *testing.T) {
	f := newSyncFixture(t)
	f.remote.page = func(uint64) ([]*pb.LedgerEvent, error) { return f.pending[:1], nil }
	if err := f.tick(t); err != nil {
		t.Fatal(err)
	}
	f.assertProgress(t, f.pending[0].Seq, "lagging")
	interrupted := errors.New("injected transport interruption")
	f.remote.page = func(uint64) ([]*pb.LedgerEvent, error) { return nil, interrupted }
	if err := f.tick(t); !errors.Is(err, interrupted) {
		t.Fatalf("transport error lost: %v", err)
	}
	f.assertProgress(t, f.pending[0].Seq, "remote_unreachable")
	// Resume with an overlapping page. The committed duplicate does not
	// republish and cannot lower the cursor.
	f.remote.page = func(uint64) ([]*pb.LedgerEvent, error) { return f.pending, nil }
	if err := f.tick(t); err != nil {
		t.Fatal(err)
	}
	f.assertProgress(t, f.remote.head.Seq, "healthy")
	if f.remote.from[0] != f.pending[0].Seq || f.remote.from[1] != f.pending[1].Seq ||
		f.remote.from[2] != f.pending[1].Seq || f.publisher.count != len(f.pending) {
		t.Fatalf("resume skipped or republished: from=%v publications=%d", f.remote.from, f.publisher.count)
	}
}

func TestSyncRejectsBadPagesWithoutSkippingUnappliedEvents(t *testing.T) {
	for _, kind := range []string{"nil", "wrong-federation", "gap", "signature", "empty", "over-limit"} {
		t.Run(kind, func(t *testing.T) {
			f := newSyncFixture(t)
			second := proto.Clone(f.pending[1]).(*pb.LedgerEvent)
			page := []*pb.LedgerEvent{f.pending[0], second}
			expected := f.pending[0].Seq
			switch kind {
			case "nil":
				page[1] = nil
			case "wrong-federation":
				second.FederationId = "other-federation"
			case "gap":
				page[1] = f.pending[2]
			case "signature":
				second.ActorSignature[0] ^= 1
			case "empty":
				page = nil
				expected = f.initial[len(f.initial)-1].Seq
			case "over-limit":
				page = make([]*pb.LedgerEvent, syncPageLimit+1)
				expected = f.initial[len(f.initial)-1].Seq
			}
			f.remote.page = func(uint64) ([]*pb.LedgerEvent, error) { return page, nil }
			if err := f.tick(t); err == nil {
				t.Fatal("bad page accepted")
			}
			f.assertProgress(t, expected, "lagging")
			f.remote.page = func(uint64) ([]*pb.LedgerEvent, error) { return f.pending, nil }
			if err := f.tick(t); err != nil {
				t.Fatalf("valid retry failed: %v", err)
			}
			f.assertProgress(t, f.remote.head.Seq, "healthy")
			if f.publisher.count != len(f.pending) {
				t.Fatalf("retry republished: %d", f.publisher.count)
			}
		})
	}
}

func TestSyncCursorFailureAndInflatedCursorRecoverFromCommittedHead(t *testing.T) {
	f := newSyncFixture(t)
	if err := f.repos.SyncCursor.Upsert(context.Background(), &domain.SyncCursorRecord{
		FederationID: f.id, RemoteStationPeerID: f.peer, LastAppliedSeq: 999, Status: "healthy",
	}); err != nil {
		t.Fatal(err)
	}
	if err := f.db.Exec(`CREATE TRIGGER reject_sync_cursor BEFORE INSERT ON federation_sync_cursor
		BEGIN SELECT RAISE(ABORT, 'injected cursor failure'); END`).Error; err != nil {
		t.Fatal(err)
	}
	f.remote.page = func(uint64) ([]*pb.LedgerEvent, error) { return f.pending[:1], nil }
	if err := f.tick(t); err == nil {
		t.Fatal("cursor write failure was hidden")
	}
	if err := f.db.Exec("DROP TRIGGER reject_sync_cursor").Error; err != nil {
		t.Fatal(err)
	}
	f.remote.page = func(uint64) ([]*pb.LedgerEvent, error) { return f.pending, nil }
	if err := f.tick(t); err != nil {
		t.Fatal(err)
	}
	f.assertProgress(t, f.remote.head.Seq, "healthy")
	if f.remote.from[0] != f.pending[0].Seq || f.remote.from[1] != f.pending[1].Seq ||
		f.publisher.count != len(f.pending) {
		t.Fatalf("cursor failure/inflation lost progress: from=%v count=%d", f.remote.from, f.publisher.count)
	}
}

func TestSyncPublicationFailurePreservesCommittedProgress(t *testing.T) {
	f := newSyncFixture(t)
	f.publisher.err = errors.New("injected publication failure")
	if err := f.tick(t); !errors.Is(err, f.publisher.err) {
		t.Fatalf("publication failure lost: %v", err)
	}
	f.assertProgress(t, f.pending[0].Seq, "lagging")
	f.publisher.err = nil
	if err := f.tick(t); err != nil {
		t.Fatal(err)
	}
	f.assertProgress(t, f.remote.head.Seq, "healthy")
	if f.publisher.count != len(f.pending) {
		t.Fatal("publication failure caused duplicate delivery")
	}
}

func TestSyncCommitFailureDoesNotAdvanceCursorAndCanRetry(t *testing.T) {
	f := newSyncFixture(t)
	if err := f.db.Exec(`CREATE TRIGGER reject_sync_member BEFORE INSERT ON federation_station_membership
		WHEN NEW.station_peer_id = 'sync-peer-0'
		BEGIN SELECT RAISE(ABORT, 'injected membership failure'); END`).Error; err != nil {
		t.Fatal(err)
	}
	if err := f.tick(t); err == nil {
		t.Fatal("transaction failure hidden")
	}
	f.assertProgress(t, f.initial[len(f.initial)-1].Seq, "lagging")
	if f.publisher.count != 0 {
		t.Fatal("rolled-back event published")
	}
	if err := f.db.Exec("DROP TRIGGER reject_sync_member").Error; err != nil {
		t.Fatal(err)
	}
	if err := f.tick(t); err != nil {
		t.Fatal(err)
	}
	f.assertProgress(t, f.remote.head.Seq, "healthy")
}

func TestSyncRejectsInvalidObservedHeadWithoutApplyingPage(t *testing.T) {
	f := newSyncFixture(t)
	f.remote.head = proto.Clone(f.remote.head).(*pb.LedgerEvent)
	f.remote.head.EventHash = nil
	if err := f.tick(t); err == nil {
		t.Fatal("invalid head hash accepted")
	}
	if len(f.remote.from) != 0 || f.publisher.count != 0 {
		t.Fatal("invalid observed head caused an application")
	}
	head, err := f.repos.LedgerEvent.GetHead(context.Background(), f.id)
	if err != nil || head == nil || head.Seq != f.initial[len(f.initial)-1].Seq {
		t.Fatalf("invalid head changed ledger: %v %v", head, err)
	}
}

func TestSyncConcurrentDuplicatePublishesOnlyOnce(t *testing.T) {
	f := newSyncFixture(t)
	results := make(chan error, 2)
	var wg sync.WaitGroup
	for range 2 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			results <- f.manager.ApplyRemoteEvent(context.Background(), f.pending[0])
		}()
	}
	wg.Wait()
	close(results)
	for err := range results {
		if err != nil {
			t.Fatal(err)
		}
	}
	if f.publisher.count != 1 {
		t.Fatalf("concurrent duplicate publications: %d", f.publisher.count)
	}
}

func TestSyncObservedHeadHashMustMatchCommittedPrefix(t *testing.T) {
	for _, ahead := range []bool{false, true} {
		t.Run(fmt.Sprint(ahead), func(t *testing.T) {
			f := newSyncFixture(t)
			f.remote.head = proto.Clone(f.remote.head).(*pb.LedgerEvent)
			if !ahead {
				f.remote.head = proto.Clone(f.initial[len(f.initial)-1]).(*pb.LedgerEvent)
			}
			f.remote.head.EventHash[0] ^= 1
			if err := f.tick(t); !errors.Is(err, domain.ErrForkDetected) {
				t.Fatalf("inconsistent head accepted: %v", err)
			}
			f.assertProgress(t, f.remote.head.Seq, "fork_detected")
		})
	}
}

func TestSyncHandoverRoutesNextTickToSuccessor(t *testing.T) {
	ctx := context.Background()
	h := newHandoverFixture(t)
	replica, ledger, repos := setupTestServices(t)
	if err := replica.BootstrapReplica(ctx, &application.BootstrapFederationReplicaInput{
		FederationID: h.id, LocalActorPTID: h.cfg.Stations[2].ActorPTID,
		LocalStationPeerID:                h.cfg.Stations[2].PeerID,
		ExpectedSequencerStationPeerID:    h.cfg.Stations[0].PeerID,
		ExpectedSequencerStationPublicKey: h.stationKey.PublicKey, Events: h.events,
	}); err != nil {
		t.Fatal(err)
	}
	stale, err := repos.Federation.GetByID(ctx, h.id)
	if err != nil {
		t.Fatal(err)
	}
	transfer, err := h.authority.HandoverSequencer(ctx, h.input)
	if err != nil {
		t.Fatal(err)
	}
	remote := &syncTestFetcher{head: transfer, page: func(uint64) ([]*pb.LedgerEvent, error) {
		return []*pb.LedgerEvent{transfer}, nil
	}}
	manager := NewLedgerSyncManager(ledger, repos.Federation, repos.LedgerEvent,
		repos.SyncCursor, repos.Membership, nil, remote, h.cfg.Stations[2].PeerID)
	if err := manager.syncFederation(ctx, stale); err != nil {
		t.Fatal(err)
	}
	if _, err := h.nextLedger.CommitRemoteEvent(ctx, transfer); err != nil {
		t.Fatal(err)
	}
	if _, err := h.successor.ApproveJoinAsSequencer(ctx, h.id, "after-handover", "Next", "http://next.example"); err != nil {
		t.Fatal(err)
	}
	next, err := h.nextRepos.LedgerEvent.GetHead(ctx, h.id)
	if err != nil || next == nil {
		t.Fatal(err)
	}
	remote.head, remote.page = next, func(uint64) ([]*pb.LedgerEvent, error) {
		return []*pb.LedgerEvent{next}, nil
	}
	if err := manager.syncFederation(ctx, stale); err != nil {
		t.Fatalf("successor sync with stale tick snapshot: %v", err)
	}
	if len(remote.target) != 2 || remote.target[0] != h.cfg.Stations[0].PeerID ||
		remote.target[1] != h.input.Successor.StationPeerID {
		t.Fatalf("routing did not follow committed handover: %v", remote.target)
	}
	head, err := repos.LedgerEvent.GetHead(ctx, h.id)
	if err != nil || !bytes.Equal(head.EventHash, next.EventHash) {
		t.Fatalf("successor event missing: %v %v", head, err)
	}
}
