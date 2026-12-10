//go:build !windows

package managed

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"time"

	"golang.org/x/sys/unix"
)

// Location-local helpers share this same installation root across processes.
// The OS lock extends the existing job deduplication/activation owner; a
// second helper cannot race Node extraction or the activation pointer.
func (m *Manager) lockInstallRoot(ctx context.Context) (func(), error) {
	if err := os.MkdirAll(m.Root(), 0700); err != nil {
		return nil, err
	}
	file, err := os.OpenFile(filepath.Join(m.Root(), ".location-install.lock"), os.O_CREATE|os.O_RDWR, 0600)
	if err != nil {
		return nil, err
	}
	for {
		if err := ctx.Err(); err != nil {
			file.Close()
			return nil, err
		}
		err := unix.Flock(int(file.Fd()), unix.LOCK_EX|unix.LOCK_NB)
		if err == nil {
			return func() { _ = unix.Flock(int(file.Fd()), unix.LOCK_UN); _ = file.Close() }, nil
		}
		if !errors.Is(err, unix.EWOULDBLOCK) && !errors.Is(err, unix.EAGAIN) {
			file.Close()
			return nil, err
		}
		select {
		case <-ctx.Done():
			file.Close()
			return nil, ctx.Err()
		case <-time.After(25 * time.Millisecond):
		}
	}
}
