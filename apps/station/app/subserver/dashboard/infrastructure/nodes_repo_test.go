package infrastructure

import (
	"context"
	"testing"

	touchdb "github.com/peers-labs/peers-touch/station/frame/touch/model/db"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

func newNodesTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	return db
}

func TestNodesRepositoryMissingLegacyPeerTableReturnsEmpty(t *testing.T) {
	repo := NewNodesRepository(newNodesTestDB(t))

	peers, err := repo.ListPersistedPeers(context.Background())
	if err != nil {
		t.Fatalf("missing touch_peer table should degrade to empty list, got error: %v", err)
	}
	if len(peers) != 0 {
		t.Fatalf("expected no persisted peers, got %d", len(peers))
	}
}

func TestNodesRepositoryProjectsPeersAndAddresses(t *testing.T) {
	db := newNodesTestDB(t)
	if err := db.AutoMigrate(&touchdb.Peer{}, &touchdb.PeerAddress{}); err != nil {
		t.Fatalf("migrate peer schema: %v", err)
	}

	peer := touchdb.Peer{ID: 1, PeerID: "peer-a", Name: "Node A", Version: "1.2.3"}
	if err := db.Create(&peer).Error; err != nil {
		t.Fatalf("create peer: %v", err)
	}
	addresses := []touchdb.PeerAddress{
		{PeerID: "peer-a", Typ: "http", Addr: "/ip4/127.0.0.1/tcp/18680"},
		{PeerID: "peer-a", Typ: "stun", Addr: "stun:example:3478"},
	}
	for i := range addresses {
		if err := db.Create(&addresses[i]).Error; err != nil {
			t.Fatalf("create address: %v", err)
		}
	}

	repo := NewNodesRepository(db)
	peers, err := repo.ListPersistedPeers(context.Background())
	if err != nil {
		t.Fatalf("list persisted peers: %v", err)
	}
	if len(peers) != 1 {
		t.Fatalf("expected one peer, got %d", len(peers))
	}
	got := peers[0]
	if got.PeerID != "peer-a" || got.Name != "Node A" || got.Version != "1.2.3" {
		t.Fatalf("unexpected peer projection: %+v", got)
	}
	if len(got.Addresses) != 2 {
		t.Fatalf("expected two addresses, got %+v", got.Addresses)
	}
}

func TestNodesRepositoryMissingAddressTableKeepsPeer(t *testing.T) {
	db := newNodesTestDB(t)
	if err := db.AutoMigrate(&touchdb.Peer{}); err != nil {
		t.Fatalf("migrate peer table: %v", err)
	}
	if err := db.Create(&touchdb.Peer{ID: 1, PeerID: "peer-no-addr", Name: "No Address"}).Error; err != nil {
		t.Fatalf("create peer: %v", err)
	}

	repo := NewNodesRepository(db)
	peers, err := repo.ListPersistedPeers(context.Background())
	if err != nil {
		t.Fatalf("missing address table should not fail peer projection: %v", err)
	}
	if len(peers) != 1 || peers[0].PeerID != "peer-no-addr" {
		t.Fatalf("unexpected peers: %+v", peers)
	}
	if len(peers[0].Addresses) != 0 {
		t.Fatalf("expected empty addresses, got %+v", peers[0].Addresses)
	}
}
