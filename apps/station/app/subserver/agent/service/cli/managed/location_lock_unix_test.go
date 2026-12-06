//go:build !windows

package managed

import (
	"context"
	"errors"
	"testing"
	"time"
)

func TestLocationInstallerSerializesIndependentOwnersAndReleasesOnCancellation(t *testing.T) {
	base := t.TempDir()
	first, second := NewManager(base), NewManager(base)
	release, err := first.lockInstallRoot(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
	defer cancel()
	if other, err := second.lockInstallRoot(ctx); !errors.Is(err, context.DeadlineExceeded) || other != nil {
		t.Fatal("a second location helper could race the original installation", err)
	}
	release()
	release, err = second.lockInstallRoot(context.Background())
	if err != nil {
		t.Fatal("completed/cancelled helper retained the installation lock", err)
	}
	release()
}
