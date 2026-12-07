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

var (
	nativeOpenJob        = windows.NewLazySystemDLL("kernel32.dll").NewProc("OpenJobObjectW")
	nativeIsProcessInJob = windows.NewLazySystemDLL("kernel32.dll").NewProc("IsProcessInJob")
)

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

func sealNativeWindowsJob(ctx context.Context, job windows.Handle) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	var limits windows.JOBOBJECT_EXTENDED_LIMIT_INFORMATION
	if err := windows.QueryInformationJobObject(job, windows.JobObjectExtendedLimitInformation,
		uintptr(unsafe.Pointer(&limits)), uint32(unsafe.Sizeof(limits)), nil); err != nil {
		return err
	}
	if limits.BasicLimitInformation.LimitFlags&windows.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE == 0 ||
		limits.BasicLimitInformation.LimitFlags&(windows.JOB_OBJECT_LIMIT_BREAKAWAY_OK|
			windows.JOB_OBJECT_LIMIT_SILENT_BREAKAWAY_OK) != 0 {
		return errors.New("native Windows Job shutdown ownership changed")
	}
	// Zero admits no new association, including a child of an existing member.
	// Changing this limit does not terminate or discard the existing members.
	limits.BasicLimitInformation.LimitFlags |= windows.JOB_OBJECT_LIMIT_ACTIVE_PROCESS
	limits.BasicLimitInformation.ActiveProcessLimit = 0
	if _, err := windows.SetInformationJobObject(job, windows.JobObjectExtendedLimitInformation,
		uintptr(unsafe.Pointer(&limits)), uint32(unsafe.Sizeof(limits))); err != nil {
		return err
	}
	var sealed windows.JOBOBJECT_EXTENDED_LIMIT_INFORMATION
	if err := windows.QueryInformationJobObject(job, windows.JobObjectExtendedLimitInformation,
		uintptr(unsafe.Pointer(&sealed)), uint32(unsafe.Sizeof(sealed)), nil); err != nil {
		return err
	}
	if sealed.BasicLimitInformation.LimitFlags&windows.JOB_OBJECT_LIMIT_ACTIVE_PROCESS == 0 ||
		sealed.BasicLimitInformation.ActiveProcessLimit != 0 {
		return errors.New("native Windows Job child admission was not closed")
	}
	return ctx.Err()
}

func nativeWindowsJobProcessIDs(ctx context.Context, job windows.Handle) ([]uintptr, error) {
	capacity := 16
	for {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		buffer := make([]byte, 8+capacity*int(unsafe.Sizeof(uintptr(0))))
		err := windows.QueryInformationJobObject(job, windows.JobObjectBasicProcessIdList,
			uintptr(unsafe.Pointer(&buffer[0])), uint32(len(buffer)), nil)
		counts := (*[2]uint32)(unsafe.Pointer(&buffer[0]))
		if errors.Is(err, windows.ERROR_MORE_DATA) {
			if capacity >= 1<<20 {
				return nil, errors.New("native Windows Job member inventory exceeds its bound")
			}
			capacity *= 2
			continue
		}
		if err != nil {
			return nil, err
		}
		if counts[0] != counts[1] || counts[1] > uint32(capacity) {
			return nil, errors.New("native Windows Job member inventory is incomplete")
		}
		ids := unsafe.Slice((*uintptr)(unsafe.Pointer(&buffer[8])), int(counts[1]))
		return append([]uintptr(nil), ids...), ctx.Err()
	}
}

// Accounting zero alone is not a process-handle terminal observation. The
// caller seals this original Job before capture, then retains every opened
// member even when another member cannot be verified.
func nativeWindowsJobMembers(ctx context.Context, job windows.Handle) ([]windows.Handle, error) {
	return captureNativeWindowsJobMembers(ctx, job, windows.OpenProcess)
}

func captureNativeWindowsJobMembers(ctx context.Context, job windows.Handle,
	open func(uint32, bool, uint32) (windows.Handle, error)) ([]windows.Handle, error) {
	ids, err := nativeWindowsJobProcessIDs(ctx, job)
	if err != nil {
		return nil, err
	}
	handles := make([]windows.Handle, 0, len(ids))
	for _, pid := range ids {
		for {
			if err := ctx.Err(); err != nil {
				return handles, err
			}
			if pid == 0 || uint64(pid) > uint64(^uint32(0)) {
				return handles, errors.New("native Windows Job member identity is invalid")
			}
			handle, err := open(windows.PROCESS_QUERY_LIMITED_INFORMATION|
				windows.SYNCHRONIZE, false, uint32(pid))
			if err != nil {
				if !errors.Is(err, windows.ERROR_INVALID_PARAMETER) {
					return handles, err
				}
				// A fully destroyed process has no openable PID. Confirm
				// removal from this sealed original Job; denied or foreign
				// handles never use this natural-exit revalidation.
				current, queryErr := nativeWindowsJobProcessIDs(ctx, job)
				if queryErr != nil {
					return handles, queryErr
				}
				found := false
				for _, currentPID := range current {
					found = found || currentPID == pid
				}
				if !found {
					break
				}
				select {
				case <-ctx.Done():
					return handles, ctx.Err()
				case <-time.After(time.Millisecond):
					continue
				}
			}
			var member int32
			ok, _, callErr := nativeIsProcessInJob.Call(uintptr(handle), uintptr(job),
				uintptr(unsafe.Pointer(&member)))
			if ok == 0 {
				_ = windows.CloseHandle(handle)
				return handles, callErr
			}
			actual, err := windows.GetProcessId(handle)
			if err != nil || actual != uint32(pid) || member == 0 {
				_ = windows.CloseHandle(handle)
				return handles, errors.New("native Windows process is not an original Job member")
			}
			handles = append(handles, handle)
			break
		}
	}
	return handles, ctx.Err()
}

func waitNativeWindowsJob(ctx context.Context, job windows.Handle, members []windows.Handle) error {
	for _, handle := range members {
		for {
			if err := ctx.Err(); err != nil {
				return errors.New("native Windows Job member shutdown was not confirmed")
			}
			state, err := windows.WaitForSingleObject(handle, 10)
			if err != nil {
				return err
			}
			if state == windows.WAIT_OBJECT_0 {
				break
			}
			if state != uint32(windows.WAIT_TIMEOUT) {
				return errors.New("native Windows Job member wait failed")
			}
		}
	}
	for {
		if err := ctx.Err(); err != nil {
			return err
		}
		active, err := nativeWindowsJobActiveProcesses(job)
		if err != nil || active == 0 {
			return err
		}
		select {
		case <-ctx.Done():
			return errors.New("native Windows Job shutdown was not confirmed")
		case <-time.After(10 * time.Millisecond):
		}
	}
}

// A named Job is an unguessable original kernel object, authenticated by the
// encrypted receipt. Recovery never scans global ancestry or signals numeric PIDs.
func recoverNativeProcesses(ctx context.Context, original *nativeProcessIdentity, _ string) error {
	stopCtx, cancel := nativeRecoveryDeadline(ctx)
	defer cancel()
	if err := stopCtx.Err(); err != nil {
		return err
	}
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
		return stopCtx.Err() // No original kernel Job or process can survive a reboot.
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
	// SET_ATTRIBUTES | QUERY | TERMINATE, only on the authenticated original.
	handle, _, _ := nativeOpenJob.Call(0x0002|0x0004|0x0008, 0, uintptr(unsafe.Pointer(name)))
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
	captureErr := sealNativeWindowsJob(stopCtx, job)
	var members []windows.Handle
	if captureErr == nil {
		members, captureErr = nativeWindowsJobMembers(stopCtx, job)
	}
	defer func() {
		for _, member := range members {
			_ = windows.CloseHandle(member)
		}
	}()
	terminateErr := windows.TerminateJobObject(job, 1)
	return errors.Join(captureErr, terminateErr, waitNativeWindowsJob(stopCtx, job, members))
}
