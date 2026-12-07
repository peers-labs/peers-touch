//go:build linux || darwin

package cli

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func TestNativeRecoveryMissingOriginalLockDoesNotCreateReplacement(t *testing.T) {
	home := filepath.Join(t.TempDir(), "runtime-home-0123456789abcdef0123456789abcdef")
	if err := os.Mkdir(home, 0700); err != nil {
		t.Fatal(err)
	}
	ticket, err := NewNativeRecoveryTicket("actor", "agent", "conversation", "attempt",
		filepath.Base(home), "location")
	if err != nil {
		t.Fatal(err)
	}
	owner, err := AcquireNativeRecovery(context.Background(), home, ticket, "")
	if err != nil {
		t.Fatal(err)
	}
	owner.Close()
	lock := filepath.Join(home, ".native-recovery", ticket.ID+".lock")
	if err := os.Remove(lock); err != nil {
		t.Fatal(err)
	}
	if err := RecoverNativeInvocation(context.Background(), home, ticket); err == nil {
		t.Fatal("missing original lock authorized recovery")
	}
	if _, err := os.Lstat(lock); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("replacement lock was created: %v", err)
	}
}
