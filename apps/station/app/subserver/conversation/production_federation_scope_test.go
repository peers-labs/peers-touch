package conversation

import (
	"context"
	"testing"

	"github.com/google/uuid"
	"github.com/peers-labs/peers-touch/station/app/internal/identity"
	conversationdomain "github.com/peers-labs/peers-touch/station/app/subserver/conversation/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/conversation/domain/valueobject"
	federationdomain "github.com/peers-labs/peers-touch/station/app/subserver/federation/domain"
	federationinfra "github.com/peers-labs/peers-touch/station/app/subserver/federation/infrastructure"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

func newScopeResolverTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	db, err := gorm.Open(
		sqlite.Open("file:scope-resolver-"+uuid.NewString()+"?mode=memory&cache=shared"),
		&gorm.Config{},
	)
	if err != nil {
		t.Fatal(err)
	}
	if err := federationinfra.MigrateSchema(db); err != nil {
		t.Fatal(err)
	}
	return db
}

func seedScopeFederation(
	t *testing.T,
	db *gorm.DB,
	status string,
	stations ...string,
) string {
	t.Helper()
	id := string(identity.NewFederationID())
	seedConversationTestFederation(t, db, id, status)
	ctx := context.Background()
	repos := federationinfra.NewRepos(db)
	for _, station := range stations {
		if err := repos.Membership.Upsert(ctx, &federationdomain.MembershipRecord{
			FederationID:  id,
			StationPeerID: station,
			Status:        "active",
		}); err != nil {
			t.Fatal(err)
		}
	}
	return id
}

func seedConversationTestFederation(t *testing.T, db *gorm.DB, id, status string) {
	t.Helper()
	if err := federationinfra.NewRepos(db).Federation.Create(
		context.Background(),
		&federationdomain.FederationRecord{
			FederationID: id,
			Status:       status,
			GenesisHash:  make([]byte, 32),
			HeadHash:     make([]byte, 32),
		},
	); err != nil {
		t.Fatal(err)
	}
}

func TestResolveSharedFederationReturnsUniqueActiveFederation(t *testing.T) {
	db := newScopeResolverTestDB(t)
	shared := seedScopeFederation(t, db, "active", "station-a", "station-b")
	seedScopeFederation(t, db, "active", "station-a")
	seedScopeFederation(t, db, "archived", "station-a", "station-b")

	resolved, err := newProductionFederationDirectory(db).ResolveSharedFederation(
		context.Background(),
		valueobject.StationID("station-a"),
		valueobject.StationID("station-b"),
	)
	if err != nil {
		t.Fatalf("ResolveSharedFederation() error = %v", err)
	}
	if resolved != valueobject.FederationID(shared) {
		t.Fatalf("resolved federation = %q, want %q", resolved, shared)
	}
}

func TestResolveSharedFederationRejectsNoSharedFederation(t *testing.T) {
	db := newScopeResolverTestDB(t)
	seedScopeFederation(t, db, "active", "station-a")
	seedScopeFederation(t, db, "active", "station-b")
	seedScopeFederation(t, db, "archived", "station-a", "station-b")

	_, err := newProductionFederationDirectory(db).ResolveSharedFederation(
		context.Background(),
		valueobject.StationID("station-a"),
		valueobject.StationID("station-b"),
	)
	if !conversationdomain.IsCode(err, conversationdomain.ErrorCodeFederationInactive) {
		t.Fatalf("stations without a shared active federation: got %v", err)
	}
}

func TestResolveSharedFederationRejectsAmbiguousSharedFederation(t *testing.T) {
	db := newScopeResolverTestDB(t)
	seedScopeFederation(t, db, "active", "station-a", "station-b")
	seedScopeFederation(t, db, "active", "station-a", "station-b")

	_, err := newProductionFederationDirectory(db).ResolveSharedFederation(
		context.Background(),
		valueobject.StationID("station-a"),
		valueobject.StationID("station-b"),
	)
	if !conversationdomain.IsCode(err, conversationdomain.ErrorCodeFederationInactive) {
		t.Fatalf("stations sharing multiple active federations: got %v", err)
	}
}

func TestIsActiveStationRequiresBothFederationAndMembershipActive(t *testing.T) {
	db := newScopeResolverTestDB(t)
	ctx := context.Background()
	repos := federationinfra.NewRepos(db)
	station := "station-a"
	id := seedScopeFederation(t, db, "active", station)
	directory := newProductionFederationDirectory(db)
	assertActive := func(want bool) {
		t.Helper()
		active, err := directory.IsActiveStation(ctx, valueobject.FederationID(id), valueobject.StationID(station))
		if err != nil || active != want {
			t.Fatalf("IsActiveStation() = %t, %v; want %t", active, err, want)
		}
	}
	assertActive(true)
	// Install an archived fixture; production lifecycle writes belong only
	// to authenticated ledger commits.
	if err := db.Table("federation").Where("federation_id = ?", id).
		Update("status", "archived").Error; err != nil {
		t.Fatal(err)
	}
	assertActive(false)
	id = seedScopeFederation(t, db, "active", station)
	if err := repos.Membership.UpdateStatus(ctx, id, station, "left"); err != nil {
		t.Fatal(err)
	}
	assertActive(false)
}
