package gateway

import (
	"path/filepath"
	"sync"
	"testing"
	"time"
)

func TestAuditSinkDefaultsZeroTimeToNow(t *testing.T) {
	// Memory sink stamps zero time.
	mem := NewMemoryAuditSink()
	mem.Record(AuditEvent{RequestID: "zero", ResultCode: CodeAllow, Allowed: true})
	got := mem.Events()[0]
	if got.Time.IsZero() {
		t.Fatal("memory audit event must not keep zero time")
	}

	// An explicit decision time is preserved.
	fixed := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	mem.Record(AuditEvent{RequestID: "fixed", Time: fixed, ResultCode: CodeAllow, Allowed: true})
	if !mem.Events()[1].Time.Equal(fixed) {
		t.Fatalf("explicit time must be preserved, got %s", mem.Events()[1].Time)
	}

	// Durable file sink also persists a non-zero timestamp.
	path := filepath.Join(t.TempDir(), "audit.jsonl")
	sink, err := NewFileAuditSink(path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = sink.Close() })
	sink.Record(AuditEvent{RequestID: "file-zero", ResultCode: CodeAllow, Allowed: true})
	events, err := sink.ReadEvents()
	if err != nil {
		t.Fatal(err)
	}
	if len(events) != 1 || events[0].Time.IsZero() {
		t.Fatalf("file audit event must carry a timestamp: %+v", events)
	}
}

func TestFileAuditSinkRecordsJSONLAndReadsBack(t *testing.T) {
	path := filepath.Join(t.TempDir(), "audit.jsonl")
	sink, err := NewFileAuditSink(path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = sink.Close() })

	sink.Record(AuditEvent{RequestID: "r1", ResultCode: CodeAllow, Allowed: true, Capability: "notes.read"})
	sink.Record(AuditEvent{RequestID: "r2", ResultCode: CodeRoleForbidden, Allowed: false, Reason: "role"})

	events, err := sink.ReadEvents()
	if err != nil {
		t.Fatal(err)
	}
	if len(events) != 2 {
		t.Fatalf("expected 2 events, got %d", len(events))
	}
	if events[0].RequestID != "r1" || events[0].ResultCode != CodeAllow {
		t.Fatalf("first event wrong: %+v", events[0])
	}
	if events[1].Allowed || events[1].ResultCode != CodeRoleForbidden {
		t.Fatalf("second event wrong: %+v", events[1])
	}
}

func TestFileAuditSinkSurvivesReopenAppend(t *testing.T) {
	path := filepath.Join(t.TempDir(), "audit.jsonl")
	first, err := NewFileAuditSink(path)
	if err != nil {
		t.Fatal(err)
	}
	first.Record(AuditEvent{RequestID: "a", ResultCode: CodeAllow, Allowed: true})
	if err := first.Close(); err != nil {
		t.Fatal(err)
	}

	second, err := NewFileAuditSink(path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = second.Close() })
	second.Record(AuditEvent{RequestID: "b", ResultCode: CodeAllow, Allowed: true})

	events, err := second.ReadEvents()
	if err != nil {
		t.Fatal(err)
	}
	if len(events) != 2 || events[0].RequestID != "a" || events[1].RequestID != "b" {
		t.Fatalf("append across reopen failed: %+v", events)
	}
}

func TestFileAuditSinkConcurrentRecord(t *testing.T) {
	sink, err := NewFileAuditSink(filepath.Join(t.TempDir(), "audit.jsonl"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = sink.Close() })

	const goroutines = 16
	const perG = 25
	var wg sync.WaitGroup
	for g := 0; g < goroutines; g++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := 0; i < perG; i++ {
				sink.Record(AuditEvent{RequestID: "x", ResultCode: CodeAllow, Allowed: true})
			}
		}()
	}
	wg.Wait()

	events, err := sink.ReadEvents()
	if err != nil {
		t.Fatal(err)
	}
	if len(events) != goroutines*perG {
		t.Fatalf("expected %d events without loss, got %d", goroutines*perG, len(events))
	}
}

func TestFileAuditSinkRequiresPath(t *testing.T) {
	if _, err := NewFileAuditSink(""); err == nil {
		t.Fatal("empty audit path must fail")
	}
}

func TestConfigFromEnvWiresDurableAuditSink(t *testing.T) {
	auditPath := filepath.Join(t.TempDir(), "audit.jsonl")
	t.Setenv(EnvGatewayKey, "0123456789abcdef0123456789abcdef")
	t.Setenv(EnvAuditFile, auditPath)

	cfg, err := ConfigFromEnv()
	if err != nil {
		t.Fatal(err)
	}
	svc, err := cfg.NewService()
	if err != nil {
		t.Fatal(err)
	}
	sink, ok := svc.Audit.(*FileAuditSink)
	if !ok {
		t.Fatalf("expected FileAuditSink from env, got %T", svc.Audit)
	}
	t.Cleanup(func() { _ = sink.Close() })

	// The decision path records through svc.Audit; confirm the env-wired sink
	// durably persists that event and can be read back after a reopen.
	svc.Audit.Record(AuditEvent{RequestID: "env-1", ResultCode: CodeAllow, Allowed: true, Installation: "inst-env"})

	reopened, err := NewFileAuditSink(auditPath)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = reopened.Close() }()
	events, err := reopened.ReadEvents()
	if err != nil {
		t.Fatal(err)
	}
	if len(events) != 1 || events[0].RequestID != "env-1" || events[0].Installation != "inst-env" {
		t.Fatalf("env-wired audit event not durable: %+v", events)
	}
}
