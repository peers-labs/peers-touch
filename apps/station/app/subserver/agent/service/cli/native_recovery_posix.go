//go:build linux || darwin

package cli

import (
	"context"
	"errors"
	"os"
	"time"

	"golang.org/x/sys/unix"
)

func syncNativeRecoveryDirectory(root *os.Root) error {
	directory, err := root.Open(".")
	if err != nil {
		return err
	}
	defer directory.Close()
	return directory.Sync()
}

func renameNativeRecovery(root *os.Root, from, to string) error {
	return root.Rename(from, to)
}

func captureNativeRecoveryLock(file *os.File) (*nativeRecoveryLockIdentity, error) {
	if file == nil {
		return nil, errors.New("native recovery original lock is unavailable")
	}
	var stat unix.Stat_t
	if err := unix.Fstat(int(file.Fd()), &stat); err != nil {
		return nil, err
	}
	return &nativeRecoveryLockIdentity{Device: uint64(stat.Dev), Inode: stat.Ino}, nil
}

func openNativeRecoveryPOSIX(ctx context.Context, home, id string, create bool) (*os.Root, *os.File, error) {
	info, err := os.Lstat(home)
	if err != nil || !info.IsDir() || info.Mode().Perm() != 0700 || info.Mode()&os.ModeSymlink != 0 {
		return nil, nil, errors.New("native recovery HOME is not private")
	}
	homeRoot, err := os.OpenRoot(home)
	if err != nil {
		return nil, nil, err
	}
	defer homeRoot.Close()
	if create {
		if err := homeRoot.Mkdir(".native-recovery", 0700); err != nil && !errors.Is(err, os.ErrExist) {
			return nil, nil, err
		}
	}
	info, err = homeRoot.Lstat(".native-recovery")
	if err != nil || !info.IsDir() || info.Mode().Perm() != 0700 || info.Mode()&os.ModeSymlink != 0 {
		return nil, nil, errors.New("native recovery receipt directory changed")
	}
	root, err := homeRoot.OpenRoot(".native-recovery")
	if err != nil {
		return nil, nil, err
	}
	flags := os.O_RDWR | unix.O_NOFOLLOW
	if create {
		flags |= os.O_CREATE
	}
	lock, err := root.OpenFile(id+".lock", flags, 0600)
	if err != nil {
		root.Close()
		return nil, nil, err
	}
	lockInfo, err := lock.Stat()
	if err != nil || !lockInfo.Mode().IsRegular() || lockInfo.Mode().Perm() != 0600 {
		lock.Close()
		root.Close()
		return nil, nil, errors.New("native recovery lock changed")
	}
	lockCtx, cancel := nativeRecoveryDeadline(ctx)
	defer cancel()
	for {
		if lockCtx.Err() != nil {
			lock.Close()
			root.Close()
			return nil, nil, errors.New("native recovery original invocation is still running")
		}
		err := unix.Flock(int(lock.Fd()), unix.LOCK_EX|unix.LOCK_NB)
		if err == nil {
			return root, lock, nil
		}
		if err != unix.EWOULDBLOCK && err != unix.EAGAIN {
			lock.Close()
			root.Close()
			return nil, nil, err
		}
		select {
		case <-lockCtx.Done():
		case <-time.After(10 * time.Millisecond):
		}
	}
}
