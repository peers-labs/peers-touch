package federation

import (
	"context"
	"errors"
	"strings"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/federation/application"
	"github.com/peers-labs/peers-touch/station/app/subserver/federation/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/federation/infrastructure"
	pb "github.com/peers-labs/peers-touch/station/app/subserver/federation/pb"
	"github.com/peers-labs/peers-touch/station/frame/core/signedlog"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
)

func TestBootstrapPreservesLedgerAdminAndSeparatesLocalRecipients(t *testing.T) {
	ctx := context.Background()
	authority, ledger, repos := setupTestServices(t)
	cfg := defaultTestnetSeedConfig()
	if err := seedTestnet(t, ctx, cfg, authority, ledger); err != nil {
		t.Fatal(err)
	}
	feds, err := repos.Federation.ListByStation(ctx, "")
	if err != nil || len(feds) != 1 {
		t.Fatalf("seed: %v", err)
	}
	id := feds[0].FederationID
	events, err := ledger.FetchAllEvents(ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	owner := events[0]
	privateKey, err := domain.NewActorKeyService(repos.ActorSigningKey).GetPrivateKey(ctx, owner.ActorPtid)
	if err != nil {
		t.Fatal(err)
	}
	payload, err := signedlog.Canonical(&pb.AdminGrantedPayload{
		TargetActorPtid:            cfg.Stations[1].ActorPTID,
		TargetActorFederatedHandle: cfg.Stations[1].FederatedHandle,
		TargetStationPeerId:        cfg.Stations[1].PeerID, Role: "federation_admin",
		GrantedByActorPtid: owner.ActorPtid, GrantedByActorFederatedHandle: owner.ActorFederatedHandle,
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := ledger.AppendEvent(ctx, &application.AppendEventInput{
		FederationID: id, EventType: pb.EventType_ADMIN_GRANTED, PayloadBytes: payload,
		ActorPTID: owner.ActorPtid, ActorFederatedHandle: owner.ActorFederatedHandle,
		StationPeerID: owner.StationPeerId, ActorPrivateKey: privateKey,
	}); err != nil {
		t.Fatal(err)
	}
	events, err = ledger.FetchAllEvents(ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	replica, replicaLedger, replicaRepos := setupTestServices(t)
	input := &application.BootstrapFederationReplicaInput{
		FederationID: id, LocalActorPTID: cfg.Stations[1].ActorPTID,
		LocalStationPeerID:                cfg.Stations[1].PeerID,
		ExpectedSequencerStationPeerID:    owner.StationPeerId,
		ExpectedSequencerStationPublicKey: genesisStationPublicKey(t, events), Events: events,
	}
	for range 2 {
		if err := replica.BootstrapReplica(ctx, input); err != nil {
			t.Fatal(err)
		}
		role, err := replicaRepos.ActorRole.GetByActor(ctx, id, input.LocalActorPTID)
		if err != nil || role == nil || role.Role != "federation_admin" ||
			role.ActorFederatedHandle != cfg.Stations[1].FederatedHandle ||
			role.GrantedByEventID != events[len(events)-1].EventId {
			t.Fatalf("bootstrap lost authenticated grant: role=%v error=%v", role, err)
		}
		recipients, err := replicaRepos.LocalActor.List(ctx, id)
		if err != nil || len(recipients) != 1 || recipients[0] != input.LocalActorPTID {
			t.Fatalf("replica recipients contain remote authority or duplicates: %v %v", recipients, err)
		}
	}
	revocation, err := signedlog.Canonical(&pb.AdminRevokedPayload{
		TargetActorPtid: input.LocalActorPTID, RevokedRole: "federation_admin",
		RevokedByActorPtid: owner.ActorPtid, RevokedByActorFederatedHandle: owner.ActorFederatedHandle,
	})
	if err != nil {
		t.Fatal(err)
	}
	event, err := ledger.AppendEvent(ctx, &application.AppendEventInput{
		FederationID: id, EventType: pb.EventType_ADMIN_REVOKED, PayloadBytes: revocation,
		ActorPTID: owner.ActorPtid, ActorFederatedHandle: owner.ActorFederatedHandle,
		StationPeerID: owner.StationPeerId, ActorPrivateKey: privateKey,
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := replicaLedger.CommitRemoteEvent(ctx, event); err != nil {
		t.Fatal(err)
	}
	role, err := replicaRepos.ActorRole.GetByActor(ctx, id, input.LocalActorPTID)
	if err != nil || role != nil {
		t.Fatalf("revocation left governance authority: %v %v", role, err)
	}
	projection := application.NewProjectionService(replicaRepos.Federation, replicaRepos.Membership,
		replicaRepos.ActorRole, replicaRepos.SyncCursor)
	view, err := projection.ListFederations(ctx, input.LocalStationPeerID, input.LocalActorPTID)
	if err != nil || len(view.Federations) != 1 || view.Federations[0].MyRole != "federation_member" ||
		view.Federations[0].Capability.CanGrantAdmin || view.Federations[0].Capability.CanApproveJoin {
		t.Fatalf("ordinary member inherited governance capability: %v %v", view, err)
	}
	recipients, err := replicaRepos.LocalActor.List(ctx, id)
	if err != nil || len(recipients) != 1 {
		t.Fatalf("revocation removed the local recipient: %v %v", recipients, err)
	}
	left, err := authority.ApproveLeaveAsSequencer(ctx, id, input.LocalActorPTID,
		cfg.Stations[1].FederatedHandle, input.LocalStationPeerID, "leave")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := replicaLedger.CommitRemoteEvent(ctx, left); err != nil {
		t.Fatal(err)
	}
	recipients, err = replicaRepos.LocalActor.List(ctx, id)
	if err != nil || len(recipients) != 0 {
		t.Fatalf("inactive Station still receives ledger hints: %v %v", recipients, err)
	}
}

func TestSyncInvalidDuplicateCannotFreezeFederation(t *testing.T) {
	ctx := context.Background()
	for _, field := range []string{"actor-signature", "station-signature", "sequencer-signature", "predecessor"} {
		t.Run(field, func(t *testing.T) {
			f := newSyncFixture(t)
			corrupt := proto.Clone(f.initial[len(f.initial)-1]).(*pb.LedgerEvent)
			switch field {
			case "actor-signature":
				corrupt.ActorSignature[0] ^= 1
			case "station-signature":
				corrupt.StationSignature[0] ^= 1
			case "sequencer-signature":
				corrupt.SequencerSignature[0] ^= 1
			case "predecessor":
				corrupt.PrevHash[0] ^= 1
			}
			err := f.manager.ApplyRemoteEvent(ctx, corrupt)
			if err == nil || errors.Is(err, domain.ErrForkDetected) {
				t.Fatalf("unauthenticated duplicate classified as a fork: %v", err)
			}
			fed, err := f.repos.Federation.GetByID(ctx, f.id)
			if err != nil || fed.Status != "active" {
				t.Fatalf("invalid input changed Federation lifecycle: %v %v", fed, err)
			}
			if err := f.manager.ApplyRemoteEvent(ctx, f.pending[0]); err != nil {
				t.Fatalf("valid next event could not recover: %v", err)
			}
		})
	}
}

func TestSyncAuthenticatedHistoricalConflictDoesNotChangeLifecycle(t *testing.T) {
	ctx := context.Background()
	f := newHandoverFixture(t)
	conflict := proto.Clone(f.events[len(f.events)-1]).(*pb.LedgerEvent)
	conflict.CreatedAtUnixMs++
	key, err := domain.NewActorKeyService(f.repos.ActorSigningKey).GetPrivateKey(ctx, conflict.ActorPtid)
	if err != nil {
		t.Fatal(err)
	}
	signTestLedgerEvent(t, conflict, key, f.stationKey.PrivateKey)
	manager := NewLedgerSyncManager(f.ledger, f.repos.Federation, f.repos.LedgerEvent,
		f.repos.SyncCursor, f.repos.Membership, nil, nil, f.cfg.Stations[0].PeerID)
	if err := manager.ApplyRemoteEvent(ctx, conflict); !errors.Is(err, domain.ErrForkDetected) {
		t.Fatalf("authenticated historical conflict was not detected: %v", err)
	}
	state, err := f.repos.Federation.GetByID(ctx, f.id)
	if err != nil || state.Status != "active" {
		t.Fatalf("transport conflict changed lifecycle: %v %v", state, err)
	}
	if _, err := f.authority.HandoverSequencer(ctx, f.input); err != nil {
		t.Fatalf("trusted authority cannot continue after transport conflict: %v", err)
	}
}

func TestLedgerConflictsUseHistoricalAuthorityAndPinnedGenesis(t *testing.T) {
	ctx := context.Background()
	f := newHandoverFixture(t)
	if _, err := f.authority.HandoverSequencer(ctx, f.input); err != nil {
		t.Fatal(err)
	}
	key, err := domain.NewActorKeyService(f.repos.ActorSigningKey).GetPrivateKey(ctx, f.events[0].ActorPtid)
	if err != nil {
		t.Fatal(err)
	}
	conflict := proto.Clone(f.events[len(f.events)-1]).(*pb.LedgerEvent)
	conflict.CreatedAtUnixMs++
	signTestLedgerEvent(t, conflict, key, f.stationKey.PrivateKey)
	if _, err := f.repos.LedgerCommitter.Commit(ctx, conflict); !errors.Is(err, domain.ErrForkDetected) {
		t.Fatalf("historical conflict was checked against the successor instead of old authority: %v", err)
	}
	// A new self-signed genesis is not proof that the original authority
	// forked, even when it reuses the same public identifiers.
	genesis := proto.Clone(f.events[0]).(*pb.LedgerEvent)
	payload := &pb.FederationCreatedPayload{}
	if err := signedlog.Decode(genesis.PayloadBytes, payload); err != nil {
		t.Fatal(err)
	}
	impostor := newStationTestKey(t)
	payload.CreatorStationPublicKey = impostor.PublicKey
	genesis.PayloadBytes, err = signedlog.Canonical(payload)
	if err != nil {
		t.Fatal(err)
	}
	signTestLedgerEvent(t, genesis, key, impostor.PrivateKey)
	if _, err := f.repos.LedgerCommitter.Commit(ctx, genesis); err == nil || errors.Is(err, domain.ErrForkDetected) {
		t.Fatalf("self-signed impostor genesis was treated as a trusted fork: %v", err)
	}
}

func TestLedgerWarmAppendAvoidsHistoryReplayAndUnchangedProjectionWrites(t *testing.T) {
	ctx := context.Background()
	f := newHandoverFixture(t)
	historyReads := 0
	if err := f.db.Callback().Query().After("gorm:query").Register("count_history_reads", func(tx *gorm.DB) {
		if strings.Contains(tx.Statement.SQL.String(), "federation_ledger_event") &&
			strings.Contains(tx.Statement.SQL.String(), "ORDER BY seq ASC") {
			historyReads++
		}
	}); err != nil {
		t.Fatal(err)
	}
	// An invitation changes neither membership nor roles. Any rewrite of
	// those rows must fail, so the assertion covers durable write cost.
	for _, table := range []string{"federation_station_membership", "federation_actor_role"} {
		if err := f.db.Exec("CREATE TRIGGER reject_" + table + " BEFORE INSERT ON " + table +
			" BEGIN SELECT RAISE(ABORT, 'unchanged projection rewrite'); END").Error; err != nil {
			t.Fatal(err)
		}
	}
	owner := f.events[0]
	key, err := domain.NewActorKeyService(f.repos.ActorSigningKey).GetPrivateKey(ctx, owner.ActorPtid)
	if err != nil {
		t.Fatal(err)
	}
	payload, err := signedlog.Canonical(&pb.StationInvitedPayload{
		TargetStationPeerId: "invited", InvitedByActorPtid: owner.ActorPtid,
		InvitedByActorFederatedHandle: owner.ActorFederatedHandle,
	})
	if err != nil {
		t.Fatal(err)
	}
	event, err := f.ledger.AppendEvent(ctx, &application.AppendEventInput{
		FederationID: f.id, EventType: pb.EventType_STATION_INVITED, PayloadBytes: payload,
		ActorPTID: owner.ActorPtid, ActorFederatedHandle: owner.ActorFederatedHandle,
		StationPeerID: owner.StationPeerId, ActorPrivateKey: key,
	})
	if err != nil || historyReads != 0 {
		t.Fatalf("warm append replayed history or rewrote projections: reads=%d error=%v", historyReads, err)
	}
	// A new committer has no cached trust and must replay before accepting
	// the next event. It still produces the same authenticated result.
	cold := infrastructure.NewRepos(f.db)
	next := proto.Clone(event).(*pb.LedgerEvent)
	next.EventId, next.Seq, next.PrevHash = "cold-next", event.Seq+1, event.EventHash
	signTestLedgerEvent(t, next, key, f.stationKey.PrivateKey)
	if inserted, err := cold.LedgerCommitter.Commit(ctx, next); err != nil || !inserted || historyReads != 1 {
		t.Fatalf("cold append failed to reconstruct trust: inserted=%v reads=%d error=%v", inserted, historyReads, err)
	}
	originalSignature := append([]byte(nil), f.events[0].ActorSignature...)
	originalSignature[0] ^= 1
	if err := f.db.Table("federation_ledger_event").Where("federation_id = ? AND seq = 0", f.id).
		Update("actor_signature", originalSignature).Error; err != nil {
		t.Fatal(err)
	}
	restarted := infrastructure.NewRepos(f.db)
	candidate := proto.Clone(next).(*pb.LedgerEvent)
	candidate.EventId, candidate.Seq, candidate.PrevHash = "after-restart", next.Seq+1, next.EventHash
	signTestLedgerEvent(t, candidate, key, f.stationKey.PrivateKey)
	if inserted, err := restarted.LedgerCommitter.Commit(ctx, candidate); err == nil || inserted {
		t.Fatal("cold startup trusted corrupted history")
	}
	head, err := restarted.LedgerEvent.GetHead(ctx, f.id)
	if err != nil || head.Seq != next.Seq {
		t.Fatalf("failed reconstruction advanced the durable ledger: %v %v", head, err)
	}
}
