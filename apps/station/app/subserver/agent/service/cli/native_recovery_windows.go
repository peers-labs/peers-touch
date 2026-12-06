//go:build windows

package cli

import (
	"context"
	"encoding/hex"
	"errors"
	"os"
	"strings"
	"time"
	"unsafe"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli/environment"
	"golang.org/x/sys/windows"
)

const nativeWindowsJobPrefix = `Local\PeersTouchNative-`

var nativeOpenJob = windows.NewLazySystemDLL("kernel32.dll").NewProc("OpenJobObjectW")

func nativeWindowsBootID() (string, error) {
	var info struct {
		Identifier   windows.GUID
		FirmwareType uint32
		BootFlags    uint64
	}
	if err := windows.NtQuerySystemInformation(windows.SystemBootEnvironmentInformation,
		unsafe.Pointer(&info), uint32(unsafe.Sizeof(info)), nil); err != nil {
		return "", err
	}
	return hex.EncodeToString((*[16]byte)(unsafe.Pointer(&info.Identifier))[:]), nil
}

func openNativeRecovery(ctx context.Context, home, id string, create bool) (*os.Root, *os.File, error) {
	info, err := os.Lstat(home)
	if err != nil || !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
		return nil, nil, errors.New("native recovery HOME is not private")
	}
	homeRoot, err := os.OpenRoot(home)
	if err != nil {
		return nil, nil, err
	}
	defer homeRoot.Close()
	if err := environment.PrivateEntry(homeRoot, ".", 0700); err != nil {
		return nil, nil, err
	}
	if create {
		if err := environment.PrivateDirectory(homeRoot, ".native-recovery"); err != nil {
			return nil, nil, err
		}
	}
	if err := environment.PrivateEntry(homeRoot, ".native-recovery", 0700); err != nil {
		return nil, nil, err
	}
	root, err := homeRoot.OpenRoot(".native-recovery")
	if err != nil {
		return nil, nil, err
	}
	fail := func(file *os.File, err error) (*os.Root, *os.File, error) {
		if file != nil {
			file.Close()
		}
		root.Close()
		return nil, nil, err
	}
	// Recovery cannot create a replacement lock after the original vanished.
	flags := os.O_RDWR
	if create {
		flags |= os.O_CREATE | os.O_EXCL
	}
	file, err := root.OpenFile(id+".lock", flags, 0600)
	if create && errors.Is(err, os.ErrExist) {
		file, err = root.OpenFile(id+".lock", os.O_RDWR, 0600)
		create = false
	}
	if err != nil {
		return fail(nil, err)
	}
	if create {
		if err := environment.SetPrivatePermissions(file, 0600); err != nil {
			return fail(file, err)
		}
	}
	if err := environment.PrivateEntry(root, id+".lock", 0600); err != nil {
		return fail(file, err)
	}
	lockCtx, cancel := nativeRecoveryDeadline(ctx)
	defer cancel()
	for {
		if err := lockCtx.Err(); err != nil {
			return fail(file, errors.New("native recovery original invocation is still running"))
		}
		err := windows.LockFileEx(windows.Handle(file.Fd()),
			windows.LOCKFILE_EXCLUSIVE_LOCK|windows.LOCKFILE_FAIL_IMMEDIATELY, 0, 1, 0, &windows.Overlapped{})
		if err == nil {
			return root, file, nil
		}
		if !errors.Is(err, windows.ERROR_LOCK_VIOLATION) {
			return fail(file, err)
		}
		select {
		case <-lockCtx.Done():
			return fail(file, errors.New("native recovery original invocation is still running"))
		case <-time.After(10 * time.Millisecond):
		}
	}
}

func captureNativeRecoveryLock(file *os.File) (*nativeRecoveryLockIdentity, error) {
	var info windows.ByHandleFileInformation
	if file == nil {
		return nil, errors.New("native recovery original lock is unavailable")
	}
	if err := windows.GetFileInformationByHandle(windows.Handle(file.Fd()), &info); err != nil {
		return nil, err
	}
	return &nativeRecoveryLockIdentity{Device: uint64(info.VolumeSerialNumber),
		Inode: uint64(info.FileIndexHigh)<<32 | uint64(info.FileIndexLow)}, nil
}

func renameNativeRecovery(root *os.Root, from, to string) error {
	return root.Rename(from, to)
}

// Windows cannot FlushFileBuffers on a directory opened for reading. The
// capsule file was flushed before the root-confined atomic replacement.
func syncNativeRecoveryDirectory(*os.Root) error { return nil }

func nativeWindowsJobActiveProcesses(job windows.Handle) (uint32, error) {
	var accounting struct {
		TotalUserTime, TotalKernelTime, ThisPeriodTotalUserTime, ThisPeriodTotalKernelTime int64
		TotalPageFaultCount, TotalProcesses, ActiveProcesses, TotalTerminatedProcesses     uint32
	}
	if err := windows.QueryInformationJobObject(job, windows.JobObjectBasicAccountingInformation,
		uintptr(unsafe.Pointer(&accounting)), uint32(unsafe.Sizeof(accounting)), nil); err != nil {
		return 0, err
	}
	return accounting.ActiveProcesses, nil
}

// A named Job is an unguessable original kernel object, authenticated by the
// encrypted receipt. Recovery never enumerates or signals numeric PIDs.
func recoverNativeProcesses(ctx context.Context, original *nativeProcessIdentity, _ string) error {
	if original == nil || original.PID <= 0 || original.Group != original.PID || original.Start == 0 {
		return errors.New("native recovery original Start identity is invalid")
	}
	nonce, err := hex.DecodeString(strings.TrimPrefix(original.JobName, nativeWindowsJobPrefix))
	if err != nil || len(nonce) != 32 || original.JobName != nativeWindowsJobPrefix+hex.EncodeToString(nonce) {
		return errors.New("native recovery original Job identity is invalid")
	}
	originalBoot, err := hex.DecodeString(original.BootID)
	if err != nil || len(originalBoot) != 16 || hex.EncodeToString(originalBoot) != original.BootID {
		return errors.New("native recovery original boot identity is unavailable")
	}
	boot, err := nativeWindowsBootID()
	if err != nil {
		return errors.New("native recovery original boot identity is unavailable")
	}
	if boot != original.BootID {
		return nil // No original kernel Job or process can survive a reboot.
	}
	var session uint32
	if err := windows.ProcessIdToSessionId(windows.GetCurrentProcessId(), &session); err != nil ||
		session != original.WindowsSession {
		return errors.New("native recovery original Windows session is unavailable")
	}
	name, err := windows.UTF16PtrFromString(original.JobName)
	if err != nil {
		return err
	}
	// JOB_OBJECT_QUERY | JOB_OBJECT_TERMINATE, without inheritance.
	handle, _, _ := nativeOpenJob.Call(0x0004|0x0008, 0, uintptr(unsafe.Pointer(name)))
	if handle == 0 {
		// Last-handle closure requests termination, but a vanished name
		// alone cannot prove descendants have completed shutdown. The
		// original Desktop resource owner must retain this Job until join.
		return errors.New("native recovery process handle is unavailable")
	}
	job := windows.Handle(handle)
	defer windows.CloseHandle(job)
	var limits windows.JOBOBJECT_EXTENDED_LIMIT_INFORMATION
	if err := windows.QueryInformationJobObject(job, windows.JobObjectExtendedLimitInformation,
		uintptr(unsafe.Pointer(&limits)), uint32(unsafe.Sizeof(limits)), nil); err != nil ||
		limits.BasicLimitInformation.LimitFlags&windows.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE == 0 {
		return errors.New("native recovery original Job shutdown contract changed")
	}
	if err := windows.TerminateJobObject(job, 1); err != nil {
		return err
	}
	stopCtx, cancel := nativeRecoveryDeadline(ctx)
	defer cancel()
	for {
		active, err := nativeWindowsJobActiveProcesses(job)
		if err != nil || active == 0 {
			return err
		}
		select {
		case <-stopCtx.Done():
			return errors.New("native recovery process shutdown was not confirmed")
		case <-time.After(10 * time.Millisecond):
		}
	}
}
