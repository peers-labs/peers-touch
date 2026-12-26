package service

import (
	"context"
	"encoding/json"
	"errors"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain/intervention"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/encoding/protojson"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

func newToolGrantServiceTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	dsn := "file:tool-grant-service-" + strings.ReplaceAll(t.Name(), "/", "_") + "?mode=memory&cache=shared"
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	if err := db.AutoMigrate(&persistence.AgentToolGrant{}); err != nil {
		t.Fatalf("migrate grant table: %v", err)
	}
	return db
}

var seedGrantCounter int

func seedToolGrant(
	t *testing.T,
	db *gorm.DB,
	actor, device, conversation string,
	scope intervention.Scope,
	expiresAt *time.Time,
	grant intervention.Grant,
) persistence.AgentToolGrant {
	t.Helper()
	seedGrantCounter++
	row, err := persistence.NewToolGrantStore(db).Put(
		actor, device,
		"decision-"+time.Now().Format("150405.000000")+"-"+strconv.Itoa(seedGrantCounter),
		"batch-1", "scope="+string(scope),
		conversation, grant, expiresAt,
	)
	if err != nil {
		t.Fatalf("seed grant: %v", err)
	}
	return row
}

func TestToolGrantServiceListRedactsSensitiveMaterial(t *testing.T) {
	db := newToolGrantServiceTestDB(t)
	svc := NewToolGrantService(db)
	now := time.Now().UTC()
	expires := now.Add(time.Hour)

	const (
		root        = "/srv/secret-workspace-root"
		prefix      = "/srv/secret-workspace-root/src/secret"
		fingerprint = "argv-fingerprint-secret-command"
		resourceRef = "resource-ref-secret-abcdef123456"
	)
	grant := intervention.Grant{
		Scope: intervention.ScopeSession, Family: "file",
		Capability: "local_file_edit", Root: root, Prefix: prefix,
		Fingerprint: fingerprint, ResourceRef: resourceRef, DeviceID: "device-1",
	}
	row := seedToolGrant(t, db, "actor-1", "device-1", "conversation-A",
		intervention.ScopeSession, &expires, grant)

	response, err := svc.ListToolGrants(context.Background(), "actor-1", "device-1",
		&model.ListToolGrantsRequest{ActiveOnly: true})
	if err != nil {
		t.Fatalf("list: %v", err)
	}
	if len(response.GetGrants()) != 1 {
		t.Fatalf("expected one grant, got %d", len(response.GetGrants()))
	}
	info := response.GetGrants()[0]
	if info.GetId() != row.ID {
		t.Fatalf("id mismatch: %q", info.GetId())
	}
	if info.GetScope() != "SESSION" || info.GetCapability() != "local_file_edit" {
		t.Fatalf("unexpected scope/capability: %+v", info)
	}
	if !info.GetConversationBound() {
		t.Fatal("SESSION grant must be conversation_bound")
	}
	if info.GetCreatedAtUnix() == 0 || info.GetExpiresAtUnix() == 0 {
		t.Fatalf("timestamps must be populated: %+v", info)
	}
	if info.GetStatus() != persistence.ToolGrantStatusActive {
		t.Fatalf("status = %q", info.GetStatus())
	}
	wantLabel := "ref-" + resourceRef[len(resourceRef)-8:]
	if info.GetResourceLabel() != wantLabel {
		t.Fatalf("resource_label = %q, want %q", info.GetResourceLabel(), wantLabel)
	}

	// Structural leak check across both protobuf JSON and plain JSON shapes.
	protoJSON, err := protojson.Marshal(response)
	if err != nil {
		t.Fatal(err)
	}
	plainJSON, err := json.Marshal(response)
	if err != nil {
		t.Fatal(err)
	}
	for _, encoded := range [][]byte{protoJSON, plainJSON} {
		text := string(encoded)
		for _, secret := range []string{root, prefix, fingerprint, resourceRef} {
			if strings.Contains(text, secret) {
				t.Fatalf("grant response leaks %q: %s", secret, text)
			}
		}
	}
}

func TestToolGrantServiceListIsolationAndConversation(t *testing.T) {
	db := newToolGrantServiceTestDB(t)
	svc := NewToolGrantService(db)

	wsGrant := intervention.Grant{
		Scope: intervention.ScopeWorkspace, Family: "file",
		Capability: "filesystem.write", ResourceRef: "ws-ref-0001", DeviceID: "device-1",
	}
	sessionGrant := intervention.Grant{
		Scope: intervention.ScopeSession, Family: "file",
		Capability: "local_file_edit", ResourceRef: "session-ref-0002", DeviceID: "device-1",
	}
	seedToolGrant(t, db, "actor-a", "device-1", "", intervention.ScopeWorkspace, nil, wsGrant)
	seedToolGrant(t, db, "actor-a", "device-1", "conv-A", intervention.ScopeSession, nil, sessionGrant)
	seedToolGrant(t, db, "actor-b", "device-1", "", intervention.ScopeWorkspace, nil, wsGrant)
	seedToolGrant(t, db, "actor-a", "device-2", "", intervention.ScopeWorkspace, nil, wsGrant)

	all, err := svc.ListToolGrants(context.Background(), "actor-a", "device-1",
		&model.ListToolGrantsRequest{ActiveOnly: true})
	if err != nil {
		t.Fatal(err)
	}
	if len(all.GetGrants()) != 2 {
		t.Fatalf("actor+device must return 2 rows, got %d", len(all.GetGrants()))
	}

	convA, err := svc.ListToolGrants(context.Background(), "actor-a", "device-1",
		&model.ListToolGrantsRequest{ConversationId: "conv-A", ActiveOnly: true})
	if err != nil {
		t.Fatal(err)
	}
	if len(convA.GetGrants()) != 2 {
		t.Fatalf("conv-A must see session+workspace, got %d", len(convA.GetGrants()))
	}

	convB, err := svc.ListToolGrants(context.Background(), "actor-a", "device-1",
		&model.ListToolGrantsRequest{ConversationId: "conv-B", ActiveOnly: true})
	if err != nil {
		t.Fatal(err)
	}
	if len(convB.GetGrants()) != 1 || convB.GetGrants()[0].GetScope() != "WORKSPACE" {
		t.Fatalf("conv-B must only see workspace grant, got %+v", convB.GetGrants())
	}

	if _, err := svc.ListToolGrants(context.Background(), "", "device-1",
		&model.ListToolGrantsRequest{}); !isBizStatus(err, 400) {
		t.Fatalf("missing actor must be 400, got %v", err)
	}
	if _, err := svc.ListToolGrants(context.Background(), "actor-a", "",
		&model.ListToolGrantsRequest{}); !isBizStatus(err, 400) {
		t.Fatalf("missing device must be 400, got %v", err)
	}
}

func TestToolGrantServiceRevokeOwnerCrossActorAndIdempotency(t *testing.T) {
	db := newToolGrantServiceTestDB(t)
	svc := NewToolGrantService(db)
	grant := intervention.Grant{
		Scope: intervention.ScopeWorkspace, Family: "file",
		Capability: "filesystem.write", ResourceRef: "revoke-ref-0003", DeviceID: "device-1",
	}
	row := seedToolGrant(t, db, "actor-a", "device-1", "", intervention.ScopeWorkspace, nil, grant)

	resp, err := svc.RevokeToolGrant(context.Background(), "actor-a", row.ID)
	if err != nil || !resp.GetRevoked() || resp.GetGrantId() != row.ID {
		t.Fatalf("first revoke: resp=%+v err=%v", resp, err)
	}

	// Idempotent replay stays successful and reports no transition.
	resp, err = svc.RevokeToolGrant(context.Background(), "actor-a", row.ID)
	if err != nil || resp.GetRevoked() {
		t.Fatalf("idempotent replay: resp=%+v err=%v", resp, err)
	}

	if _, err := svc.RevokeToolGrant(context.Background(), "actor-b", row.ID); !isBizStatus(err, 404) {
		t.Fatalf("cross-actor revoke must be 404, got %v", err)
	}
	if _, err := svc.RevokeToolGrant(context.Background(), "actor-a", "unknown-id"); !isBizStatus(err, 404) {
		t.Fatalf("unknown grant must be 404, got %v", err)
	}
	if _, err := svc.RevokeToolGrant(context.Background(), "actor-a", " "); !isBizStatus(err, 400) {
		t.Fatalf("empty grant id must be 400, got %v", err)
	}
}

func isBizStatus(err error, status int) bool {
	var biz *errcode.BizError
	if !errors.As(err, &biz) {
		return false
	}
	return biz.HTTPStatus == status
}
