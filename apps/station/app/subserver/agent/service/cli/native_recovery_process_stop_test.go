package cli

import (
	"bytes"
	"context"
	"os"
	"path/filepath"
	"runtime"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli/environment"
)

// These checks prove journal authentication, not a real Job shutdown. The
// Windows Go-to-Rust helper-loss test supplies the actual OS custody evidence.
func TestNativeRecoveryProcessStopRequiresPublishedOriginalProof(t *testing.T) {
	if runtime.GOOS != "linux" && runtime.GOOS != "windows" {
		t.Skip("original recovery lock owner is not implemented for this OS")
	}
	home := filepath.Join(t.TempDir(), "runtime-home-0123456789abcdef0123456789abcdef")
	if _, err := environment.Build(home, nil, nil); err != nil {
		t.Fatal(err)
	}
	ticket, err := NewNativeRecoveryTicket("actor", "agent", "conversation", "attempt", filepath.Base(home), "location")
	if err != nil {
		t.Fatal(err)
	}
	owner, err := AcquireNativeRecovery(context.Background(), home, ticket, "")
	if err != nil {
		t.Fatal(err)
	}
	defer owner.Close()
	owner.record.State = "running"
	owner.record.Process = &nativeProcessIdentity{PID: 1, Group: 1, Start: 1}
	file, proof, err := owner.prepareProcessStop()
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	if stopped, err := owner.readProcessStop(); err != nil || stopped {
		t.Fatal("prepared file became shutdown evidence", err)
	}
	if bytes.Contains(proof, []byte(ticket.Key)) || bytes.Contains(proof, []byte(ticket.ID)) {
		t.Fatal("original stop proof was not encrypted")
	}
	publish := func(body []byte) {
		t.Helper()
		if _, err := file.WriteAt(body, 0); err != nil {
			t.Fatal(err)
		}
		if err := file.Truncate(int64(len(body))); err != nil {
			t.Fatal(err)
		}
		if err := file.Sync(); err != nil {
			t.Fatal(err)
		}
	}
	publish(proof[:len(proof)-1])
	if stopped, err := owner.readProcessStop(); err == nil || stopped {
		t.Fatal("partial stop write authorized recovery")
	}
	changed := bytes.Clone(proof)
	changed[len(changed)-1] ^= 1
	publish(changed)
	if stopped, err := owner.readProcessStop(); err == nil || stopped {
		t.Fatal("tampered stop proof authorized recovery")
	}
	publish(proof)
	if stopped, err := owner.readProcessStop(); err != nil || !stopped {
		t.Fatal("published original proof was not readable", err)
	}
	owner.record.Program = "changed-original-program"
	if err := owner.write(); err != nil {
		t.Fatal(err)
	}
	if stopped, err := owner.readProcessStop(); err == nil || stopped {
		t.Fatal("proof from another launch capsule authorized recovery")
	}
}

func TestNativeRecoveryProcessStopRefusesReplacementFile(t *testing.T) {
	if runtime.GOOS != "linux" && runtime.GOOS != "windows" {
		t.Skip("original recovery lock owner is not implemented for this OS")
	}
	home := filepath.Join(t.TempDir(), "runtime-home-0123456789abcdef0123456789abcdef")
	if _, err := environment.Build(home, nil, nil); err != nil {
		t.Fatal(err)
	}
	ticket, err := NewNativeRecoveryTicket("actor", "agent", "conversation", "attempt", filepath.Base(home), "location")
	if err != nil {
		t.Fatal(err)
	}
	owner, err := AcquireNativeRecovery(context.Background(), home, ticket, "")
	if err != nil {
		t.Fatal(err)
	}
	defer owner.Close()
	file, proof, err := owner.prepareProcessStop()
	if err != nil {
		t.Fatal(err)
	}
	file.Close()
	name := ticket.ID + ".process-stop"
	if err := owner.root.Rename(name, name+".original"); err != nil {
		t.Fatal(err)
	}
	replacement, err := owner.root.OpenFile(name, os.O_CREATE|os.O_EXCL|os.O_RDWR, 0600)
	if err != nil {
		t.Fatal(err)
	}
	defer replacement.Close()
	if err := environment.SetPrivatePermissions(replacement, 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := replacement.Write(proof); err != nil {
		t.Fatal(err)
	}
	if stopped, err := owner.readProcessStop(); err == nil || stopped {
		t.Fatal("replacement file impersonated the original stop writer")
	}
}
