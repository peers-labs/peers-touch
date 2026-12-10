package federation

import (
	"context"
	"crypto/ed25519"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/federation/application"
	"github.com/peers-labs/peers-touch/station/app/subserver/federation/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/federation/infrastructure"
	pb "github.com/peers-labs/peers-touch/station/app/subserver/federation/pb"
	"github.com/peers-labs/peers-touch/station/frame/core/signedlog"
	"google.golang.org/protobuf/proto"
)

// Re-sign with real keys to distinguish semantic/identity rejection from a
// checksum failure. The signer schema is the production schema.
func signTestLedgerEvent(t *testing.T, event *pb.LedgerEvent, actorKey, stationKey ed25519.PrivateKey) {
	t.Helper()
	hash, sig := domain.NewHashService(), domain.NewSignatureService()
	var err error
	event.PayloadHash, err = hash.ComputeEventPayloadHash(event.EventType, event.PayloadBytes)
	if err != nil {
		t.Fatal(err)
	}
	event.EventHash, err = hash.ComputeEventHash(&pb.EventHashInput{
		FederationId: event.FederationId, Seq: event.Seq, PrevHash: event.PrevHash,
		EventTypeName: event.EventType.String(), PayloadHash: event.PayloadHash,
	})
	if err != nil {
		t.Fatal(err)
	}
	event.ActorSignature, err = sig.SignActor(actorKey, &pb.ActorSignatureInput{
		FederationId: event.FederationId, ActorPtid: event.ActorPtid,
		ActorFederatedHandle: event.ActorFederatedHandle, EventTypeName: event.EventType.String(),
		PayloadHash: event.PayloadHash, TimestampUnixMs: event.CreatedAtUnixMs,
	})
	if err != nil {
		t.Fatal(err)
	}
	event.StationSignature, err = sig.SignStation(stationKey, &pb.StationSignatureInput{
		FederationId: event.FederationId, StationPeerId: event.StationPeerId,
		EventTypeName: event.EventType.String(), PayloadHash: event.PayloadHash,
		Seq: event.Seq, PrevHash: event.PrevHash, EventHash: event.EventHash,
	})
	if err != nil {
		t.Fatal(err)
	}
	event.SequencerSignature, err = sig.SignSequencer(stationKey, &pb.SequencerSignatureInput{
		FederationId: event.FederationId, Seq: event.Seq, EventHash: event.EventHash,
	})
	if err != nil {
		t.Fatal(err)
	}
}

func TestVerifiedReplayRejectsTamperedHistoryAcrossConsumers(t *testing.T) {
	ctx := context.Background()
	key := newStationTestKey(t)
	authority, ledger, repos := setupTestServicesWithKey(t, setupTestDB(t), key)
	cfg := defaultTestnetSeedConfig()
	if err := seedTestnet(t, ctx, cfg, authority, ledger); err != nil {
		t.Fatal(err)
	}
	feds, err := repos.Federation.ListByStation(ctx, "")
	if err != nil {
		t.Fatal(err)
	}
	id := feds[0].FederationID
	events, err := ledger.FetchAllEvents(ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	actorKey, err := domain.NewActorKeyService(repos.ActorSigningKey).GetPrivateKey(ctx, cfg.Stations[0].ActorPTID)
	if err != nil {
		t.Fatal(err)
	}
	cases := []struct {
		name   string
		mutate func(*pb.LedgerEvent)
	}{
		{"payload", func(e *pb.LedgerEvent) { e.PayloadBytes[0] ^= 1 }},
		{"payload-hash", func(e *pb.LedgerEvent) { e.PayloadHash[0] ^= 1 }},
		{"event-hash", func(e *pb.LedgerEvent) { e.EventHash[0] ^= 1 }},
		{"actor-signature", func(e *pb.LedgerEvent) { e.ActorSignature[0] ^= 1 }},
		{"station-signature", func(e *pb.LedgerEvent) { e.StationSignature[0] ^= 1 }},
		{"sequencer-signature", func(e *pb.LedgerEvent) { e.SequencerSignature[0] ^= 1 }},
		{"previous-hash", func(e *pb.LedgerEvent) { e.PrevHash[0] ^= 1 }},
		{"sequence", func(e *pb.LedgerEvent) { e.Seq++ }},
		{"federation", func(e *pb.LedgerEvent) { e.FederationId = "another-federation" }},
		{"unknown-type", func(e *pb.LedgerEvent) { e.EventType = 100 }},
		{"sequencer-claim", func(e *pb.LedgerEvent) { e.SequencerStationPeerId = "impostor" }},
		{"actor-claim-with-valid-signature", func(e *pb.LedgerEvent) {
			e.ActorPtid = cfg.Stations[1].ActorPTID
			signTestLedgerEvent(t, e, actorKey, key.PrivateKey)
		}},
		{"handle-claim-with-valid-signature", func(e *pb.LedgerEvent) {
			e.ActorFederatedHandle = "@impostor@station"
			signTestLedgerEvent(t, e, actorKey, key.PrivateKey)
		}},
		{"valid-signature-invalid-admission", func(e *pb.LedgerEvent) {
			p := &pb.StationJoinApprovedPayload{}
			if err := signedlog.Decode(e.PayloadBytes, p); err != nil {
				t.Fatal(err)
			}
			p.ApprovedStationUrl = ""
			e.PayloadBytes, err = signedlog.Canonical(p)
			if err != nil {
				t.Fatal(err)
			}
			signTestLedgerEvent(t, e, actorKey, key.PrivateKey)
		}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			chain := make([]*pb.LedgerEvent, len(events))
			for index, e := range events {
				chain[index] = proto.Clone(e).(*pb.LedgerEvent)
			}
			tc.mutate(chain[len(chain)-1])
			if err := ledger.ValidateBootstrapEvents(id, chain); err == nil {
				t.Fatal("bootstrap accepted tampered chain")
			}
			if err := ledger.ValidateRemoteEvent(ctx, chain[len(chain)-1]); err == nil {
				t.Fatal("incremental validation accepted tampered event")
			}
			if chain[len(chain)-1].FederationId != id {
				// The database partitions by Federation ID; it cannot return
				// this event in id's history. Ingress above checks the claim.
				return
			}
			// Raw repository insertion deliberately models damaged at-rest
			// history. Replay must fail without exposing materialized state.
			damagedDB := setupTestDB(t)
			damagedRepos := infrastructure.NewRepos(damagedDB)
			for _, event := range chain {
				// Damage is inserted directly into the test database. The
				// production repository exposes no unverified append port.
				row := map[string]interface{}{
					"event_id": event.EventId, "federation_id": event.FederationId,
					"seq": int64(event.Seq), "prev_hash": event.PrevHash, "event_hash": event.EventHash,
					"event_type": int32(event.EventType), "payload_bytes": event.PayloadBytes,
					"payload_hash": event.PayloadHash, "actor_ptid": event.ActorPtid,
					"actor_federated_handle": event.ActorFederatedHandle,
					"station_peer_id":        event.StationPeerId, "sequencer_station_peer_id": event.SequencerStationPeerId,
					"actor_signature": event.ActorSignature, "station_signature": event.StationSignature,
					"sequencer_signature": event.SequencerSignature, "created_at_unix_ms": event.CreatedAtUnixMs,
				}
				if err := damagedDB.Table("federation_ledger_event").Create(row).Error; err != nil {
					t.Fatal(err)
				}
			}
			state, err := domain.NewReplayService(damagedRepos.LedgerEvent,
				domain.NewHashService(), domain.NewSignatureService()).ReplayFromGenesis(ctx, id)
			if err == nil || state != nil {
				t.Fatalf("damaged replay exposed state: state=%v error=%v", state, err)
			}
		})
	}
	// Genesis cannot assert someone else's Actor identity even when the
	// original key has made fresh, cryptographically valid signatures.
	genesis := proto.Clone(events[0]).(*pb.LedgerEvent)
	genesis.ActorPtid = cfg.Stations[1].ActorPTID
	signTestLedgerEvent(t, genesis, actorKey, key.PrivateKey)
	if err := ledger.ValidateBootstrapEvents(id, []*pb.LedgerEvent{genesis}); err == nil {
		t.Fatal("genesis accepted an unbound Actor identity")
	}
	nilChain := []*pb.LedgerEvent{events[0], nil}
	if err := ledger.ValidateBootstrapEvents(id, nilChain); err == nil {
		t.Fatal("nil history event accepted")
	}
}

func TestVerifiedReplayGenesisProjectionFailureLeavesNoFederation(t *testing.T) {
	ctx := context.Background()
	db := setupTestDB(t)
	service, _, repos := setupTestServicesWithKey(t, db, newStationTestKey(t))
	if err := db.Exec(`CREATE TRIGGER reject_genesis_owner BEFORE INSERT ON federation_actor_role
		BEGIN SELECT RAISE(ABORT, 'injected genesis projection failure'); END`).Error; err != nil {
		t.Fatal(err)
	}
	creator := defaultTestnetSeedConfig().Stations[0]
	if _, err := service.CreateFederation(ctx, &application.CreateFederationInput{
		Name: "Atomic genesis", PolicyType: "single_admin",
		ActorPTID: creator.ActorPTID, ActorFederatedHandle: creator.FederatedHandle,
		StationPeerID: creator.PeerID, StationName: creator.Name, StationURL: creator.URL,
	}); err == nil {
		t.Fatal("genesis projection failure was ignored")
	}
	feds, err := repos.Federation.ListByStation(ctx, "")
	if err != nil || len(feds) != 0 {
		t.Fatalf("failed genesis left Federation projection: %v %v", feds, err)
	}
	for _, table := range []string{"federation_ledger_event", "federation_station_membership", "federation_actor_role"} {
		var count int64
		if err := db.Table(table).Count(&count).Error; err != nil || count != 0 {
			t.Fatalf("failed genesis left %s rows=%d error=%v", table, count, err)
		}
	}
}
