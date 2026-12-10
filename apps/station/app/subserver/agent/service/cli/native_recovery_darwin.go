//go:build darwin

package cli

import (
	"bytes"
	"context"
	"encoding/binary"
	"errors"
	"os"
	"runtime"
	"strings"
	"sync"
	"time"
	"unsafe"

	"github.com/ebitengine/purego"
	"golang.org/x/sys/unix"
)

// These layouts and flavors are Apple's libproc ABI, not a process-name
// heuristic. libproc's audit-token signal acquires and checks a kernel process
// reference; kill(pid) cannot provide that guarantee after the original owner
// has disappeared. Missing symbols or denied OS access never fall back to kill.
// See xnu/bsd/sys/proc_info{,_private}.h and libsyscall/wrappers/libproc/libproc.c.
type nativeDarwinBSDInfo struct {
	Flags, Status, ExitStatus, PID, ParentPID                uint32
	UID, GID, RealUID, RealGID, SavedUID, SavedGID, Reserved uint32
	Command                                                  [16]byte
	Name                                                     [32]byte
	Files, Group, JobCount, Device, TerminalGroup            uint32
	Nice                                                     int32
	StartSeconds, StartMicroseconds                          uint64
}

type nativeDarwinUniqueInfo struct {
	UUID                   [16]byte
	Unique, ParentUnique   uint64
	Version, ParentVersion int32
	Reserved               [2]uint64
}

type nativeDarwinProcess struct {
	bsd    nativeDarwinBSDInfo
	unique nativeDarwinUniqueInfo
}

type nativeDarwinProcAPI struct {
	pidInfo  func(int32, int32, uint64, unsafe.Pointer, int32) int32
	listPIDs func(uint32, uint32, unsafe.Pointer, int32) int32
	signal   func(*[8]uint32, int32) int32
	errno    func() *int32
}

var nativeDarwinProcOnce sync.Once
var nativeDarwinProc nativeDarwinProcAPI
var nativeDarwinProcErr error
var errNativeDarwinIdentityChanged = errors.New("native recovery process identity changed during observation")

func openNativeRecovery(ctx context.Context, home, id string, create bool) (*os.Root, *os.File, error) {
	// Refuse an unsupported location before creating launch state or running
	// vendor code. The original POSIX directory/lock owner remains shared.
	if _, err := nativeDarwinAPI(); err != nil {
		return nil, nil, err
	}
	if _, err := nativeDarwinBootID(); err != nil {
		return nil, nil, err
	}
	return openNativeRecoveryPOSIX(ctx, home, id, create)
}

func nativeDarwinAPI() (*nativeDarwinProcAPI, error) {
	nativeDarwinProcOnce.Do(func() {
		library, err := purego.Dlopen("/usr/lib/libproc.dylib", purego.RTLD_NOW|purego.RTLD_LOCAL)
		if err != nil {
			nativeDarwinProcErr = errors.New("native recovery process handle is unavailable")
			return
		}
		// The system library stays loaded for the lifetime of these functions.
		for _, symbol := range []struct {
			name     string
			function any
		}{
			{"proc_pidinfo", &nativeDarwinProc.pidInfo},
			{"proc_listpids", &nativeDarwinProc.listPIDs},
			{"proc_signal_with_audittoken", &nativeDarwinProc.signal},
			{"__error", &nativeDarwinProc.errno},
		} {
			address, err := purego.Dlsym(library, symbol.name)
			if err != nil {
				nativeDarwinProcErr = errors.New("native recovery process handle is unavailable")
				_ = purego.Dlclose(library)
				return
			}
			purego.RegisterFunc(symbol.function, address)
		}
	})
	if nativeDarwinProcErr != nil {
		return nil, nativeDarwinProcErr
	}
	return &nativeDarwinProc, nil
}

func (api *nativeDarwinProcAPI) info(pid int, flavor int32, buffer unsafe.Pointer, size uintptr) error {
	// libproc returns zero on error and leaves errno in the calling OS thread.
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	*api.errno() = 0
	n := api.pidInfo(int32(pid), flavor, 0, buffer, int32(size))
	if n == int32(size) {
		return nil
	}
	if code := *api.errno(); n == 0 && code != 0 {
		return unix.Errno(code)
	}
	return errors.New("native recovery process identity is incomplete")
}

func nativeDarwinStat(pid int) (*nativeDarwinProcess, error) {
	api, err := nativeDarwinAPI()
	if err != nil {
		return nil, err
	}
	var before nativeDarwinUniqueInfo
	if err := api.info(pid, 17, unsafe.Pointer(&before), unsafe.Sizeof(before)); err != nil {
		return nil, err
	}
	var process nativeDarwinProcess
	if err := api.info(pid, 3, unsafe.Pointer(&process.bsd), unsafe.Sizeof(process.bsd)); err != nil {
		return nil, err
	}
	if err := api.info(pid, 17, unsafe.Pointer(&process.unique), unsafe.Sizeof(process.unique)); err != nil {
		return nil, err
	}
	if process.bsd.PID != uint32(pid) || process.unique.Unique == 0 {
		return nil, errors.New("native recovery process identity is invalid")
	}
	if process.unique.Unique != before.Unique || process.unique.Version != before.Version {
		return nil, errNativeDarwinIdentityChanged
	}
	return &process, nil
}

func nativeDarwinBootID() (string, error) {
	boot, err := unix.Sysctl("kern.bootsessionuuid")
	if err != nil || len(boot) != 36 {
		return "", errors.New("native recovery original boot identity is unavailable")
	}
	return strings.ToLower(boot), nil
}

func captureNativeProcess(process *os.Process) (*nativeProcessIdentity, error) {
	if process == nil {
		return nil, errors.New("native process Start handle is missing")
	}
	observed, err := nativeDarwinStat(process.Pid)
	if err != nil || observed.bsd.Group != uint32(process.Pid) {
		return nil, errors.New("native Start process group differs from its original handle")
	}
	boot, err := nativeDarwinBootID()
	if err != nil {
		return nil, err
	}
	return &nativeProcessIdentity{PID: process.Pid, Group: process.Pid,
		Start: observed.unique.Unique, BootID: boot}, nil
}

func nativeDarwinPIDs(kind, value uint32) ([]int32, error) {
	api, err := nativeDarwinAPI()
	if err != nil {
		return nil, err
	}
	// The bounded list must have spare capacity; a filled buffer is not
	// evidence that every original group member has been observed.
	pids := make([]int32, 65536)
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	*api.errno() = 0
	n := api.listPIDs(kind, value, unsafe.Pointer(&pids[0]), int32(len(pids)*4))
	if n < 0 || (n == 0 && *api.errno() != 0) {
		return nil, errors.New("native recovery group membership cannot be verified")
	}
	if n >= int32(len(pids)*4) || n%4 != 0 {
		return nil, errors.New("native recovery process list exceeds its bound")
	}
	return pids[:n/4], nil
}

func nativeDarwinEnvironmentHas(body []byte, marker string) (bool, error) {
	if len(body) < 5 || len(body) > 1024*1024 {
		return false, errors.New("native recovery process environment is invalid")
	}
	argc := int(binary.NativeEndian.Uint32(body[:4]))
	if argc < 1 || argc > len(body)/2 {
		return false, errors.New("native recovery process environment is invalid")
	}
	takeString := func() ([]byte, bool) {
		end := bytes.IndexByte(body, 0)
		if end < 0 {
			return nil, false
		}
		value := body[:end]
		body = body[end+1:]
		return value, true
	}
	body = body[4:]
	if _, ok := takeString(); !ok { // Original executable path, then padding.
		return false, errors.New("native recovery process environment is invalid")
	}
	body = bytes.TrimLeft(body, "\x00")
	for range argc {
		if _, ok := takeString(); !ok {
			return false, errors.New("native recovery process environment is invalid")
		}
	}
	want := nativeRecoveryMarker + "=" + marker
	for len(body) > 0 {
		value, ok := takeString()
		if !ok {
			return false, errors.New("native recovery process environment is invalid")
		}
		if string(value) == want {
			return true, nil
		}
	}
	return false, nil
}

func nativeDarwinTargets(original *nativeProcessIdentity, marker string, queue int) ([]*nativeDarwinProcess, error) {
	group, err := nativeDarwinPIDs(2, uint32(original.Group))
	if err != nil {
		return nil, err
	}
	user, err := nativeDarwinPIDs(4, uint32(os.Geteuid()))
	if err != nil {
		return nil, err
	}
	groupSet, seen := map[int32]bool{}, map[int32]bool{}
	for _, pid := range group {
		groupSet[pid] = true
	}
	var targets []*nativeDarwinProcess
	for _, pid := range append(group, user...) {
		if pid <= 0 || seen[pid] {
			continue
		}
		seen[pid] = true
		process, err := nativeDarwinStat(int(pid))
		if errors.Is(err, unix.ESRCH) {
			// A listed process could have forked before exiting. Observe a
			// fresh list instead of calling this incomplete snapshot empty.
			return nil, errNativeDarwinIdentityChanged
		}
		if errors.Is(err, errNativeDarwinIdentityChanged) {
			return nil, err
		}
		if err != nil {
			if groupSet[pid] {
				return nil, errors.New("native recovery group membership cannot be verified")
			}
			continue
		}
		if process.bsd.Status == 5 || process.unique.Unique < original.Start {
			continue // A zombie cannot execute or fork; older processes are not ours.
		}
		body, envErr := unix.SysctlRaw("kern.procargs2", int(pid))
		matched, markerErr := nativeDarwinEnvironmentHas(body, marker)
		current, err := nativeDarwinStat(int(pid))
		if errors.Is(err, unix.ESRCH) {
			return nil, errNativeDarwinIdentityChanged
		}
		if errors.Is(err, errNativeDarwinIdentityChanged) {
			return nil, err
		}
		if err != nil {
			if groupSet[pid] {
				return nil, errors.New("native recovery group membership cannot be verified")
			}
			continue
		}
		if current.unique.Unique != process.unique.Unique || current.unique.Version != process.unique.Version {
			return nil, errNativeDarwinIdentityChanged
		}
		if current.bsd.Status == 5 {
			return nil, errNativeDarwinIdentityChanged
		}
		if envErr != nil || markerErr != nil || !matched {
			if groupSet[pid] {
				return nil, errors.New("native recovery original group lost its execution identity")
			}
			continue
		}
		// Retain an exit-watch kernel reference and verify the identity again
		// after both environment read and registration. Signals themselves use
		// the exact current audit-token version, not this numeric list entry.
		event := unix.Kevent_t{Ident: uint64(pid), Filter: unix.EVFILT_PROC,
			Flags: unix.EV_ADD | unix.EV_ENABLE | unix.EV_CLEAR, Fflags: unix.NOTE_EXIT}
		if _, err := unix.Kevent(queue, []unix.Kevent_t{event}, nil, nil); err != nil {
			if errors.Is(err, unix.ESRCH) {
				return nil, errNativeDarwinIdentityChanged
			}
			return nil, errors.New("native recovery process handle is unavailable")
		}
		confirmed, err := nativeDarwinStat(int(pid))
		if errors.Is(err, unix.ESRCH) {
			return nil, errNativeDarwinIdentityChanged
		}
		if errors.Is(err, errNativeDarwinIdentityChanged) {
			return nil, err
		}
		if err != nil {
			return nil, errors.New("native recovery process handle is unavailable")
		}
		if confirmed.unique.Unique != process.unique.Unique || confirmed.unique.Version != process.unique.Version {
			return nil, errNativeDarwinIdentityChanged
		}
		targets = append(targets, confirmed)
	}
	return targets, nil
}

func nativeDarwinSignal(process *nativeDarwinProcess, signal unix.Signal) error {
	api, err := nativeDarwinAPI()
	if err != nil {
		return err
	}
	// XNU resolves only audit_token_to_pid and audit_token_to_pidversion for
	// target identity, then applies the caller's ordinary signal permissions.
	// Remaining audit fields cannot grant additional authority.
	token := [8]uint32{0, process.bsd.UID, process.bsd.GID, process.bsd.RealUID,
		process.bsd.RealGID, process.bsd.PID, 0, uint32(process.unique.Version)}
	if code := api.signal(&token, int32(signal)); code != 0 {
		return unix.Errno(code)
	}
	return nil
}

func recoverNativeProcesses(ctx context.Context, original *nativeProcessIdentity, marker string) error {
	if original == nil || original.PID <= 0 || original.Group != original.PID ||
		original.Start == 0 || original.BootID == "" || len(marker) != 32 {
		return errors.New("native recovery original Start identity is invalid")
	}
	boot, err := nativeDarwinBootID()
	if err != nil {
		return err
	}
	if boot != original.BootID {
		return nil
	}
	queue, err := unix.Kqueue()
	if err != nil {
		return errors.New("native recovery process handle is unavailable")
	}
	unix.CloseOnExec(queue)
	defer unix.Close(queue)
	stopCtx, cancel := nativeRecoveryDeadline(ctx)
	defer cancel()
	began := time.Now()
	for {
		if stopCtx.Err() != nil {
			return errors.New("native recovery process shutdown was not confirmed")
		}
		targets, err := nativeDarwinTargets(original, marker, queue)
		if errors.Is(err, errNativeDarwinIdentityChanged) {
			select {
			case <-stopCtx.Done():
			case <-time.After(10 * time.Millisecond):
			}
			continue
		}
		if err != nil || len(targets) == 0 {
			return err
		}
		signal := unix.SIGTERM
		if time.Since(began) >= defaultTerminationGrace {
			signal = unix.SIGKILL
		}
		for _, target := range targets {
			if err := nativeDarwinSignal(target, signal); err != nil && !errors.Is(err, unix.ESRCH) {
				return errors.New("native recovery could not stop its original process")
			}
		}
		var events [64]unix.Kevent_t
		wait := unix.NsecToTimespec((10 * time.Millisecond).Nanoseconds())
		if _, err := unix.Kevent(queue, nil, events[:], &wait); err != nil && !errors.Is(err, unix.EINTR) {
			return errors.New("native recovery process shutdown was not confirmed")
		}
		// An exit event or ESRCH for one version never proves group shutdown.
		// Re-enumerate original group and marker-bearing detached descendants.
	}
}
