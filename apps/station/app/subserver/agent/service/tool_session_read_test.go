package service

import (
	"context"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/sandbox"
)

func TestExactToolSessionReadRetainsOriginalScope(t *testing.T) {
	db := openTerminalDB(t)
	if err := db.AutoMigrate(&persistence.BrowserSession{}); err != nil {
		t.Fatal(err)
	}
	for _, conversation := range []persistence.Conversation{
		{ID: "owned", ActorPTID: "actor", Status: "active"},
		{ID: "other-topic", ActorPTID: "actor", Status: "active"},
	} {
		if err := db.Create(&conversation).Error; err != nil {
			t.Fatal(err)
		}
	}
	for _, id := range []string{"original", "unrelated"} {
		if err := db.Create(&persistence.BrowserSession{ID: id, ConversationID: "owned", ActorPTID: "actor", TabsJSON: "[]"}).Error; err != nil {
			t.Fatal(err)
		}
		if err := db.Create(&persistence.TerminalSession{ID: id, ConversationID: "owned", ActorPTID: "actor"}).Error; err != nil {
			t.Fatal(err)
		}
	}
	browser, terminal := NewBrowserSessionService(), NewTerminalSessionService()
	browser.SetDB(db)
	terminal.SetDB(db)
	for _, status := range []string{"active", "archived", "compressed"} {
		if err := db.Model(&persistence.Conversation{}).Where("id = ?", "owned").Update("status", status).Error; err != nil {
			t.Fatal(err)
		}
		browsers, err := browser.List(context.Background(), "actor", "owned", "original")
		if err != nil || len(browsers) != 1 || browsers[0].ID != "original" {
			t.Fatalf("exact browser %s: %+v %v", status, browsers, err)
		}
		terminals, err := terminal.List(context.Background(), "actor", "owned", "original")
		if err != nil || len(terminals) != 1 || terminals[0].ID != "original" {
			t.Fatalf("exact terminal %s: %+v %v", status, terminals, err)
		}
	}
	for _, scope := range [][2]string{{"foreign", "owned"}, {"actor", "other-topic"}, {"actor", ""}} {
		if _, err := browser.ReadSession(context.Background(), scope[0], scope[1], "original"); err == nil {
			t.Fatal("foreign/detached browser read succeeded")
		}
		if _, err := terminal.ReadSession(context.Background(), scope[0], scope[1], "original"); err == nil {
			t.Fatal("foreign/detached terminal read succeeded")
		}
	}
	db.Model(&persistence.Conversation{}).Where("id = ?", "owned").Update("status", "deleted")
	if _, err := browser.ReadSession(context.Background(), "actor", "owned", "original"); err == nil {
		t.Fatal("deleted browser conversation remained readable")
	}
	if _, err := terminal.ReadSession(context.Background(), "actor", "owned", "original"); err == nil {
		t.Fatal("deleted terminal conversation remained readable")
	}
}

func TestScopedSandboxToolReadRejectsForeignConversationAndOversizedOutput(t *testing.T) {
	db := openTerminalDB(t)
	if err := db.Create(&persistence.Conversation{ID: "owned", ActorPTID: "actor", Status: "active"}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&persistence.TerminalSession{ID: "original", ConversationID: "owned",
		ActorPTID: "actor", ExecutionTarget: terminalTargetSandbox, SandboxRef: "sandbox", Status: terminalStatusRunning}).Error; err != nil {
		t.Fatal(err)
	}
	svc := NewTerminalSessionService()
	svc.SetDB(db)
	bridge := &fakePtyBridge{read: &sandbox.PtyRead{State: "running", Data: []byte("output"), NextCursor: 6}}
	svc.SetSandboxPtyBridge(bridge)
	request := &model.SandboxPtyReadRequest{SessionId: "original", ConversationId: "owned", MaxBytes: 16 * 1024}
	response, err := svc.SandboxPtyRead(context.Background(), "actor", request)
	if err != nil || string(response.GetData()) != "output" || response.NextCursor != 6 {
		t.Fatalf("original read %+v %v", response, err)
	}
	request.ConversationId = "foreign"
	if _, err := svc.SandboxPtyRead(context.Background(), "actor", request); err == nil {
		t.Fatal("foreign conversation obtained PTY output")
	}
	request.ConversationId = "owned"
	request.MaxBytes = 64*1024 + 1
	if _, err := svc.SandboxPtyRead(context.Background(), "actor", request); err == nil {
		t.Fatal("unbounded request succeeded")
	}
	request.MaxBytes = 4
	if _, err := svc.SandboxPtyRead(context.Background(), "actor", request); err == nil {
		t.Fatal("provisioner output exceeded requested read bound")
	}
	request.MaxBytes, request.Cursor = 16*1024, 7
	if _, err := svc.SandboxPtyRead(context.Background(), "actor", request); err == nil {
		t.Fatal("unexplained cursor regression succeeded")
	}
	bridge.read.Truncated = true
	if _, err := svc.SandboxPtyRead(context.Background(), "actor", request); err != nil {
		t.Fatalf("explicit resynchronization rejected: %v", err)
	}
}
