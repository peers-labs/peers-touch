package infrastructure

import (
	"testing"

	"github.com/google/uuid"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

func TestMigrateSchemaCreatesAllFederationTables(t *testing.T) {
	db := openMigrationTestDB(t)

	for run := 0; run < 2; run++ {
		if err := MigrateSchema(db); err != nil {
			t.Fatalf("migrate federation schema run %d: %v", run, err)
		}
	}

	for _, model := range []any{
		&federationModel{},
		&ledgerEventModel{},
		&membershipModel{},
		&actorRoleModel{},
		&stationRoleAssignmentModel{},
		&actorSigningKeyModel{},
		&syncCursorModel{},
	} {
		if !db.Migrator().HasTable(model) {
			t.Fatalf("migration did not create table for %T", model)
		}
	}

	for _, column := range []struct {
		model any
		name  string
	}{
		{model: &federationModel{}, name: "created_by_actor_ptid"},
		{model: &ledgerEventModel{}, name: "actor_ptid"},
		{model: &actorRoleModel{}, name: "actor_ptid"},
		{model: &actorSigningKeyModel{}, name: "actor_ptid"},
	} {
		if !db.Migrator().HasColumn(column.model, column.name) {
			t.Fatalf("migration did not create %T.%s", column.model, column.name)
		}
	}
}

func TestMigrateSchemaEnforcesSingleColumnUniqueConstraints(t *testing.T) {
	db := openMigrationTestDB(t)
	if err := MigrateSchema(db); err != nil {
		t.Fatalf("migrate federation schema: %v", err)
	}

	federation := federationModel{
		FederationID: "fed-unique", Name: "Current federation",
		SequencerStationPeerID: "station-1",
		GenesisHash:            []byte("genesis"), HeadHash: []byte("head"),
		CreatedByActorPTID: "ptid:actor-1", CreatedByStationPeerID: "station-1",
	}
	if err := db.Create(&federation).Error; err != nil {
		t.Fatalf("insert federation: %v", err)
	}
	federation.ID = 0
	if err := db.Create(&federation).Error; err == nil {
		t.Fatal("schema does not enforce unique federation_id")
	}

	event := ledgerEventModel{
		EventID:                "event-1",
		FederationID:           "fed-1",
		Seq:                    1,
		PrevHash:               []byte("prev"),
		EventHash:              []byte("hash"),
		EventType:              1,
		PayloadBytes:           []byte("payload"),
		PayloadHash:            []byte("payload-hash"),
		ActorPTID:              "ptid:actor-1",
		ActorFederatedHandle:   "actor-1@example.test",
		StationPeerID:          "station-1",
		SequencerStationPeerID: "station-1",
		ActorSignature:         []byte("actor-signature"),
		StationSignature:       []byte("station-signature"),
		SequencerSignature:     []byte("sequencer-signature"),
		CreatedAtUnixMs:        1,
	}
	if err := db.Create(&event).Error; err != nil {
		t.Fatalf("insert ledger event: %v", err)
	}
	event.ID = 0
	event.Seq = 2
	if err := db.Create(&event).Error; err == nil {
		t.Fatal("migration no longer enforces unique event_id")
	}

	key := actorSigningKeyModel{
		ActorPTID: "ptid:actor-1",
		PublicKey: []byte("public"),
		Seed:      []byte("encrypted-private"),
	}
	if err := db.Create(&key).Error; err != nil {
		t.Fatalf("insert actor signing key: %v", err)
	}
	key.ID = 0
	if err := db.Create(&key).Error; err == nil {
		t.Fatal("migration no longer enforces unique actor_ptid")
	}
}

func openMigrationTestDB(t *testing.T) *gorm.DB {
	t.Helper()

	db, err := gorm.Open(
		sqlite.Open("file:"+uuid.NewString()+"?mode=memory&cache=shared"),
		&gorm.Config{},
	)
	if err != nil {
		t.Fatalf("open migration test database: %v", err)
	}

	sqlDB, err := db.DB()
	if err != nil {
		t.Fatalf("get migration test database: %v", err)
	}
	t.Cleanup(func() {
		if err := sqlDB.Close(); err != nil {
			t.Errorf("close migration test database: %v", err)
		}
	})

	return db
}
