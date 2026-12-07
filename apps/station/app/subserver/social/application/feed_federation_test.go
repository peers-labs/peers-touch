package application

import (
	"context"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/social/infrastructure"
	"github.com/peers-labs/peers-touch/station/frame/core/federation/delivery"
	"github.com/peers-labs/peers-touch/station/frame/touch/model"
	dbmodel "github.com/peers-labs/peers-touch/station/frame/touch/model/db"
	"gorm.io/gorm"
)

type feedDatabaseIdentityFixture struct {
	FeedActorIdentity
	database *gorm.DB
}

func (i feedDatabaseIdentityFixture) ResolveActorHomeStationPeerID(ctx context.Context, actor string) (string, error) {
	var home string
	err := i.database.WithContext(ctx).Model(&dbmodel.Actor{}).
		Select("home_station_peer_id").Where("ptid = ?", actor).Scan(&home).Error
	return home, err
}

func TestFeedGraphReconciliationDoesNotReenterSingleSQLiteConnection(t *testing.T) {
	service, database, identity, _ := feedServiceFixture(t)
	if err := database.AutoMigrate(&dbmodel.Actor{}, &dbmodel.Follow{}); err != nil {
		t.Fatal(err)
	}
	for _, actor := range []dbmodel.Actor{
		{ID: 1, PTID: "viewer", Email: "viewer@example.test", PreferredUsername: "viewer", FederatedHandle: "viewer@station-a", HomeStationPeerID: "station-a"},
		{ID: 2, PTID: "author", Email: "author@example.test", PreferredUsername: "author", FederatedHandle: "author@station-a", HomeStationPeerID: "station-a"},
	} {
		if err := database.Create(&actor).Error; err != nil {
			t.Fatal(err)
		}
	}
	if err := database.Create(&dbmodel.Follow{ID: 1, FollowerID: 1, FollowingID: 2}).Error; err != nil {
		t.Fatal(err)
	}
	service.actors = feedDatabaseIdentityFixture{FeedActorIdentity: identity, database: database}
	service.pull = func(context.Context, string, string, *model.ReadFeedRequest) (*model.ReadFeedResponse, error) {
		t.Fatal("same-Station graph reconciliation must not pull a remote feed")
		return nil, nil
	}
	ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
	defer cancel()
	if err := service.ProcessFederation(ctx); err != nil {
		t.Fatal(err)
	}
	var subscription infrastructure.FeedSubscriptionRecord
	if err := database.Where("author_ptid = ? AND subscriber_ptid = ?", "author", "viewer").
		Take(&subscription).Error; err != nil || !subscription.Enabled {
		t.Fatalf("subscription not reconciled: %+v %v", subscription, err)
	}
	if changes, err := service.store.PendingGraphChanges(ctx, "station-a"); err != nil || len(changes) != 0 {
		t.Fatalf("graph reconciliation left pending work: %+v %v", changes, err)
	}
}

func TestFeedAuthorHomeFanoutIsNotMistakenForDirectVoterForwarding(t *testing.T) {
	s, database, _, request := feedServiceFixture(t)
	s.localStation = "station-b"
	s.projector = infrastructure.NewFeedProjector("station-b")
	receipt := &model.FeedInteraction{
		Genesis: request.Bundle.Genesis, WriterGrant: request.Bundle.WriterGrant,
		Event: request.Bundle.Events[0],
	}
	ctx := context.Background()
	if err := s.store.Execute(ctx, func(tx delivery.Transaction) error {
		_, err := s.receiveInteraction(ctx, tx, receipt, &delivery.Frame{
			SourceStationPeerId: "station-a", TargetStationPeerId: "station-b",
		})
		return err
	}); err != nil {
		t.Fatal(err)
	}
	var retained int64
	if err := database.Model(&infrastructure.FeedInteractionRecord{}).Count(&retained).Error; err != nil || retained != 1 {
		t.Fatal("author-Home fanout must retain the verified receipt until its parent arrives", retained, err)
	}
}
