package service

import (
	"context"
	"errors"
	"net/http"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

func openRailOrderTestDB(t *testing.T, name string) *gorm.DB {
	t.Helper()
	db, err := gorm.Open(sqlite.Open("file:"+name+"?mode=memory&cache=shared"), &gorm.Config{})
	if err != nil {
		t.Fatalf("open rail order test database: %v", err)
	}
	if err := db.AutoMigrate(&persistence.AgentRailOrder{}); err != nil {
		t.Fatalf("migrate rail order test database: %v", err)
	}
	injectOrchestrationServiceTestStore(t, db)
	return db
}

func assertRailOrderConflict(t *testing.T, err error) {
	t.Helper()
	var biz *errcode.BizError
	if !errors.As(err, &biz) {
		t.Fatalf("expected BizError conflict, got %T: %v", err, err)
	}
	if biz.Code != errcode.AgentVersionConflict || biz.HTTPStatus != http.StatusConflict {
		t.Fatalf("expected %s/409, got %s/%d", errcode.AgentVersionConflict, biz.Code, biz.HTTPStatus)
	}
}

func TestRailOrderPersistsAndRevisesOptimistically(t *testing.T) {
	openRailOrderTestDB(t, "rail_order_lifecycle")
	svc := NewRailOrderService()
	ctx := context.Background()

	if _, found, err := svc.GetRailOrder(ctx, "actor-1"); err != nil || found {
		t.Fatalf("missing order should be found=false, got found=%v err=%v", found, err)
	}

	created, err := svc.SetRailOrder(ctx, "actor-1",
		[]string{"task:t1", "topic:c1"}, []string{"agent-a"}, 0)
	if err != nil {
		t.Fatalf("create rail order: %v", err)
	}
	if created.Revision != 1 {
		t.Fatalf("created revision = %d, want 1", created.Revision)
	}
	gotTasks, err := persistence.UnmarshalStringList(created.TaskKeys)
	if err != nil {
		t.Fatalf("decode task keys: %v", err)
	}
	gotAgents, err := persistence.UnmarshalStringList(created.AgentIDs)
	if err != nil {
		t.Fatalf("decode agent ids: %v", err)
	}
	if len(gotTasks) != 2 || gotTasks[0] != "task:t1" || gotTasks[1] != "topic:c1" {
		t.Fatalf("created task keys = %v", gotTasks)
	}
	if len(gotAgents) != 1 || gotAgents[0] != "agent-a" {
		t.Fatalf("created agent ids = %v", gotAgents)
	}

	updated, err := svc.SetRailOrder(ctx, "actor-1",
		[]string{"topic:c1", "task:t1"}, []string{"agent-b", "agent-a"}, 1)
	if err != nil {
		t.Fatalf("update rail order at current revision: %v", err)
	}
	if updated.Revision != 2 {
		t.Fatalf("updated revision = %d, want 2", updated.Revision)
	}

	// Stale revision must be rejected with the same conflict code as runtime
	// defaults (HTTP 409 / AGENT_4009).
	if _, err := svc.SetRailOrder(ctx, "actor-1",
		[]string{"task:t1"}, []string{"agent-a"}, 1); err == nil {
		t.Fatal("expected revision conflict for stale update")
	} else {
		assertRailOrderConflict(t, err)
	}

	loaded, found, err := svc.GetRailOrder(ctx, "actor-1")
	if err != nil || !found {
		t.Fatalf("reload rail order: found=%v err=%v", found, err)
	}
	if loaded.Revision != 2 {
		t.Fatalf("loaded revision = %d, want 2", loaded.Revision)
	}
	loadedTasks, _ := persistence.UnmarshalStringList(loaded.TaskKeys)
	if len(loadedTasks) != 2 || loadedTasks[0] != "topic:c1" {
		t.Fatalf("loaded task keys = %v", loadedTasks)
	}
	loadedAgents, _ := persistence.UnmarshalStringList(loaded.AgentIDs)
	if len(loadedAgents) != 2 || loadedAgents[0] != "agent-b" {
		t.Fatalf("loaded agent ids = %v", loadedAgents)
	}

	// expected_revision=0 must not silently overwrite an existing row.
	if _, err := svc.SetRailOrder(ctx, "actor-1",
		[]string{"task:t1"}, nil, 0); err == nil {
		t.Fatal("expected conflict when create-with-zero hits an existing row")
	} else {
		assertRailOrderConflict(t, err)
	}

	// A different actor keeps a fully independent row and revision.
	other, err := svc.SetRailOrder(ctx, "actor-2", []string{"task:other"}, nil, 0)
	if err != nil || other.Revision != 1 {
		t.Fatalf("other actor order = %+v err=%v", other, err)
	}
	otherLoaded, found, err := svc.GetRailOrder(ctx, "actor-2")
	if err != nil || !found || otherLoaded.Revision != 1 {
		t.Fatalf("other actor reload: row=%+v found=%v err=%v", otherLoaded, found, err)
	}
}

func TestRailOrderRejectsCreateAtNonZeroRevision(t *testing.T) {
	openRailOrderTestDB(t, "rail_order_revision")
	svc := NewRailOrderService()

	if _, err := svc.SetRailOrder(
		context.Background(), "actor-9", []string{"task:t1"}, nil, 7,
	); err == nil {
		t.Fatal("expected revision conflict when no row exists")
	} else {
		assertRailOrderConflict(t, err)
	}
}

func TestRailOrderEmptyListsRoundTrip(t *testing.T) {
	openRailOrderTestDB(t, "rail_order_empty")
	svc := NewRailOrderService()
	ctx := context.Background()

	row, err := svc.SetRailOrder(ctx, "actor-empty", nil, nil, 0)
	if err != nil {
		t.Fatalf("create empty rail order: %v", err)
	}
	tasks, err := persistence.UnmarshalStringList(row.TaskKeys)
	if err != nil {
		t.Fatalf("decode empty task keys: %v", err)
	}
	agents, err := persistence.UnmarshalStringList(row.AgentIDs)
	if err != nil {
		t.Fatalf("decode empty agent ids: %v", err)
	}
	if tasks == nil || len(tasks) != 0 || agents == nil || len(agents) != 0 {
		t.Fatalf("empty lists should be non-nil empty slices, got %#v %#v", tasks, agents)
	}
}
