//go:build linux

package cli

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"golang.org/x/sys/unix"
)

func openNativeRecovery(ctx context.Context, home, id string, create bool) (*os.Root, *os.File, error) {
	return openNativeRecoveryPOSIX(ctx, home, id, create)
}

func nativeLinuxStat(pid int) (*nativeProcessIdentity, byte, error) {
	body, err := os.ReadFile(fmt.Sprintf("/proc/%d/stat", pid))
	if err != nil {
		return nil, 0, err
	}
	// comm can itself contain spaces and parentheses; fields start after its
	// last closing parenthesis. Kernel starttime is field 22.
	end := bytes.LastIndexByte(body, ')')
	if end < 0 {
		return nil, 0, errors.New("native process identity is invalid")
	}
	fields := strings.Fields(string(body[end+1:]))
	if len(fields) < 20 || len(fields[0]) != 1 {
		return nil, 0, errors.New("native process identity is incomplete")
	}
	group, groupErr := strconv.Atoi(fields[2])
	start, startErr := strconv.ParseUint(fields[19], 10, 64)
	if groupErr != nil || startErr != nil || group <= 0 || start == 0 {
		return nil, 0, errors.New("native process identity is invalid")
	}
	return &nativeProcessIdentity{PID: pid, Group: group, Start: start}, fields[0][0], nil
}

func captureNativeProcess(process *os.Process) (*nativeProcessIdentity, error) {
	if process == nil {
		return nil, errors.New("native process Start handle is missing")
	}
	identity, _, err := nativeLinuxStat(process.Pid)
	if err != nil || identity.Group != process.Pid {
		return nil, errors.New("native Start process group differs from its original handle")
	}
	boot, err := os.ReadFile("/proc/sys/kernel/random/boot_id")
	if err != nil {
		return nil, errors.New("native process boot identity is unavailable")
	}
	identity.BootID = strings.TrimSpace(string(boot))
	return identity, nil
}

// Resolve only processes that inherited this original Start invocation's
// random marker and kernel start lineage. Signals use pidfds, not numeric PID
// or process-name killing. This also catches detached native descendants.
func nativeRecoveryHandles(original *nativeProcessIdentity, marker string) ([]int, error) {
	entries, err := os.ReadDir("/proc")
	if err != nil {
		return nil, err
	}
	var handles []int
	fail := func(err error) ([]int, error) {
		for _, handle := range handles {
			unix.Close(handle)
		}
		return nil, err
	}
	for _, entry := range entries {
		pid, err := strconv.Atoi(entry.Name())
		if err != nil || pid <= 0 {
			continue
		}
		stat, state, err := nativeLinuxStat(pid)
		if err != nil || state == 'Z' || state == 'X' || stat.Start < original.Start {
			continue
		}
		environment, err := os.ReadFile(filepath.Join("/proc", entry.Name(), "environ"))
		if err != nil {
			if stat.Group == original.Group && !errors.Is(err, os.ErrNotExist) {
				return fail(errors.New("native recovery group membership cannot be verified"))
			}
			continue
		}
		matched := false
		for _, item := range bytes.Split(environment, []byte{0}) {
			if string(item) == nativeRecoveryMarker+"="+marker {
				matched = true
				break
			}
		}
		if !matched {
			// A recycled PID is never acted on. A live original group member
			// that erased its marker cannot be silently declared stopped.
			if stat.Group == original.Group && (pid != original.PID || stat.Start == original.Start) {
				return fail(errors.New("native recovery original group lost its execution identity"))
			}
			continue
		}
		handle, err := unix.PidfdOpen(pid, 0)
		if errors.Is(err, unix.ESRCH) {
			continue
		}
		if err != nil {
			return fail(errors.New("native recovery process handle is unavailable"))
		}
		confirmed, _, err := nativeLinuxStat(pid)
		if err != nil || confirmed.Start != stat.Start {
			unix.Close(handle)
			continue
		}
		handles = append(handles, handle)
	}
	return handles, nil
}

func recoverNativeProcesses(ctx context.Context, original *nativeProcessIdentity, marker string) error {
	if original == nil || original.PID <= 0 || original.Group != original.PID ||
		original.Start == 0 || original.BootID == "" {
		return errors.New("native recovery original Start identity is invalid")
	}
	boot, err := os.ReadFile("/proc/sys/kernel/random/boot_id")
	if err != nil {
		return err
	}
	if strings.TrimSpace(string(boot)) != original.BootID {
		// Processes from the original boot cannot be alive on this kernel.
		return nil
	}
	stopCtx, cancel := nativeRecoveryDeadline(ctx)
	defer cancel()
	began := time.Now()
	for {
		handles, err := nativeRecoveryHandles(original, marker)
		if err != nil || len(handles) == 0 {
			return err
		}
		signal := unix.SIGTERM
		if time.Since(began) >= defaultTerminationGrace {
			signal = unix.SIGKILL
		}
		var signalErr error
		for _, handle := range handles {
			err := unix.PidfdSendSignal(handle, signal, nil, 0)
			if err != nil && !errors.Is(err, unix.ESRCH) {
				signalErr = errors.New("native recovery could not stop its original process")
			}
			unix.Close(handle)
		}
		if signalErr != nil {
			return signalErr
		}
		select {
		case <-stopCtx.Done():
			return errors.New("native recovery process shutdown was not confirmed")
		case <-time.After(10 * time.Millisecond):
		}
	}
}
