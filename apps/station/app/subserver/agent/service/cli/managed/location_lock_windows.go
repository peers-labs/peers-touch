//go:build windows

package managed

import (
	"context"
	"errors"
	"os"
	"runtime"
	"time"
	"unsafe"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli/environment"
	"golang.org/x/sys/windows"
)

// The original installation root and lock cannot be renamed or deleted while
// held. Open the lock relative to that directory handle, without following a
// reparse point. Independent helpers still use this Manager's one install owner.
func (m *Manager) lockInstallRoot(ctx context.Context) (func(), error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if err := os.MkdirAll(m.Root(), 0700); err != nil {
		return nil, err
	}
	before, err := os.Lstat(m.Root())
	if err != nil || !before.IsDir() || before.Mode()&os.ModeSymlink != 0 {
		return nil, errors.New("CLI installation root is not an original directory")
	}
	name, err := windows.UTF16PtrFromString(m.Root())
	if err != nil {
		return nil, err
	}
	handle, err := windows.CreateFile(name, windows.GENERIC_READ,
		windows.FILE_SHARE_READ|windows.FILE_SHARE_WRITE, nil, windows.OPEN_EXISTING,
		windows.FILE_FLAG_BACKUP_SEMANTICS|windows.FILE_FLAG_OPEN_REPARSE_POINT, 0)
	if err != nil {
		return nil, err
	}
	directory := os.NewFile(uintptr(handle), m.Root())
	failDirectory := func(err error) (func(), error) {
		directory.Close()
		return nil, err
	}
	opened, err := directory.Stat()
	if err != nil || !os.SameFile(before, opened) || !opened.IsDir() ||
		opened.Mode()&os.ModeSymlink != 0 {
		return failDirectory(errors.New("CLI installation root changed while opening"))
	}
	lockName, err := windows.NewNTUnicodeString(".location-install.lock")
	if err != nil {
		return failDirectory(err)
	}
	attributes := windows.OBJECT_ATTRIBUTES{
		RootDirectory: handle, ObjectName: lockName, Attributes: windows.OBJ_CASE_INSENSITIVE,
	}
	attributes.Length = uint32(unsafe.Sizeof(attributes))
	var status windows.IO_STATUS_BLOCK
	var lock windows.Handle
	err = windows.NtCreateFile(&lock, windows.FILE_GENERIC_READ|windows.FILE_GENERIC_WRITE,
		&attributes, &status, nil, windows.FILE_ATTRIBUTE_NORMAL,
		windows.FILE_SHARE_READ|windows.FILE_SHARE_WRITE, windows.FILE_OPEN_IF,
		windows.FILE_NON_DIRECTORY_FILE|windows.FILE_OPEN_REPARSE_POINT|windows.FILE_SYNCHRONOUS_IO_NONALERT,
		0, 0)
	runtime.KeepAlive(lockName)
	if err != nil {
		return failDirectory(err)
	}
	file := os.NewFile(uintptr(lock), ".location-install.lock")
	fail := func(err error) (func(), error) {
		file.Close()
		return failDirectory(err)
	}
	info, err := file.Stat()
	if err != nil || !info.Mode().IsRegular() || info.Mode()&os.ModeSymlink != 0 {
		return fail(errors.New("CLI installation lock is not an original file"))
	}
	// FILE_CREATED is the successful NtCreateFile creation disposition.
	if status.Information == 2 {
		if err := environment.SetPrivatePermissions(file, 0600); err != nil {
			return fail(err)
		}
	}
	if err := environment.CheckPrivatePermissions(file, 0600); err != nil {
		return fail(err)
	}
	overlapped := &windows.Overlapped{}
	for {
		if err := ctx.Err(); err != nil {
			return fail(err)
		}
		err := windows.LockFileEx(lock,
			windows.LOCKFILE_EXCLUSIVE_LOCK|windows.LOCKFILE_FAIL_IMMEDIATELY, 0, 1, 0, overlapped)
		if err == nil {
			return func() {
				_ = windows.UnlockFileEx(lock, 0, 1, 0, overlapped)
				_ = file.Close()
				_ = directory.Close()
			}, nil
		}
		if !errors.Is(err, windows.ERROR_LOCK_VIOLATION) {
			return fail(err)
		}
		select {
		case <-ctx.Done():
			return fail(ctx.Err())
		case <-time.After(25 * time.Millisecond):
		}
	}
}
