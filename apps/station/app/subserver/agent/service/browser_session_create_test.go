package service

import (
	"context"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
)

func TestBrowserDraftSessionBindsOnlyItsOwnedConversation(t *testing.T) {
	fixture := newToolDispatchFixture(t)
	if err := fixture.db.AutoMigrate(&persistence.BrowserSession{}); err != nil {
		t.Fatal(err)
	}
	service := NewBrowserSessionService()
	service.SetDB(fixture.db)
	request := &model.CreateBrowserSessionRequest{
		SessionId:      "brows-01ARZ3NDEKTSV4RRFFQ69G5FAV",
		ConversationId: "draft:agent_bf5a964d24a2ccc9d18f8b2d:49e0cf6c-37a6-49e3-8131-a40c61934b4b",
		DeviceId:       fixture.deviceID, Engine: "google-chrome/156.0.8078.79",
	}
	row, err := service.Create(context.Background(), fixture.actorID, request)
	if err != nil || row.ConversationID != "" {
		t.Fatalf("draft must be persisted unbound: %+v %v", row, err)
	}
	if _, err := service.Create(context.Background(), "other-actor", request); err == nil {
		t.Fatal("another actor registered the same browser")
	}
	conversationID := "49e0cf6c-37a6-49e3-8131-a40c61934b4b"
	if err := fixture.db.Create(&persistence.Conversation{
		ID: conversationID, ActorPTID: fixture.actorID, Status: "active",
	}).Error; err != nil {
		t.Fatal(err)
	}
	request.ConversationId = conversationID
	row, err = service.Create(context.Background(), fixture.actorID, request)
	if err != nil || row.ConversationID != conversationID || row.ID != request.SessionId {
		t.Fatalf("promotion must bind the original browser: %+v %v", row, err)
	}
	request.DeviceId = "another-device"
	if _, err := service.Create(context.Background(), fixture.actorID, request); err == nil {
		t.Fatal("another device took over the browser")
	}
	request.DeviceId = fixture.deviceID
	request.ConversationId = ""
	if _, err := service.Create(context.Background(), fixture.actorID, request); err == nil {
		t.Fatal("a bound browser reverted to an unbound draft")
	}
}
