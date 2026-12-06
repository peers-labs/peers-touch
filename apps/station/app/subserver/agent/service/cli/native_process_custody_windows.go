//go:build windows

package cli

import (
	"context"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"strings"

	"golang.org/x/sys/windows"
)

const nativeWindowsAckPrefix = `Local\PeersTouchNativeAck-`

// This receipt names the original suspended Start and its kernel Job. It
// crosses only the helper's private diagnostic pipe after encrypted recording.
type nativeWindowsCustodyReceipt struct {
	Version   int                   `json:"native_job"`
	Name      string                `json:"name"`
	PID       uint32                `json:"pid"`
	Start     uint64                `json:"start"`
	StopFile  nativeWindowsStopFile `json:"stop_file"`
	StopProof string                `json:"stop_proof"`
}

type nativeWindowsStopFile struct {
	Handle uint64 `json:"handle"`
	Device uint64 `json:"device"`
	Inode  uint64 `json:"inode"`
}

func handoffNativeProcess(ctx context.Context, identity *nativeProcessIdentity, out io.Writer, owner *NativeRecoveryOwner) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if identity == nil || identity.PID <= 0 || identity.Start == 0 {
		return errors.New("native process custody has no original Start")
	}
	nonce := strings.TrimPrefix(identity.JobName, nativeWindowsJobPrefix)
	raw, err := hex.DecodeString(nonce)
	if err != nil || len(raw) != 32 || hex.EncodeToString(raw) != nonce ||
		identity.JobName != nativeWindowsJobPrefix+nonce {
		return errors.New("native process custody Job identity is invalid")
	}
	name, err := windows.UTF16PtrFromString(nativeWindowsAckPrefix + nonce)
	if err != nil {
		return err
	}
	ack, err := windows.CreateEvent(nil, 1, 0, name)
	// An existing event cannot authorize this invocation, even if signalled.
	if ack != 0 {
		defer windows.CloseHandle(ack)
	}
	if err != nil {
		return err
	}
	if owner == nil || owner.record.Process != identity {
		return errors.New("native process custody has no original recovery owner")
	}
	stopFile, proof, err := owner.prepareProcessStop()
	if err != nil {
		return err
	}
	defer stopFile.Close()
	body, err := json.Marshal(nativeWindowsCustodyReceipt{
		Version: 1, Name: identity.JobName, PID: uint32(identity.PID), Start: identity.Start,
		StopFile: nativeWindowsStopFile{Handle: uint64(stopFile.Fd()),
			Device: owner.record.ProcessStop.Device, Inode: owner.record.ProcessStop.Inode},
		StopProof: hex.EncodeToString(proof),
	})
	if err != nil || len(body) >= 4096 {
		return errors.New("native process custody receipt exceeds its bound")
	}
	// The record is one small write, never interleaved with native stderr.
	if n, err := out.Write(append(body, '\n')); err != nil || n != len(body)+1 {
		return errors.New("native process custody receipt could not be delivered")
	}
	// This waits inside RunProcess's existing execution context. It neither
	// resets the task deadline nor starts a second cancellation lifecycle.
	for {
		if err := ctx.Err(); err != nil {
			return err
		}
		state, err := windows.WaitForSingleObject(ack, 10)
		if err != nil {
			return err
		}
		if state == windows.WAIT_OBJECT_0 {
			return ctx.Err()
		}
		if state != uint32(windows.WAIT_TIMEOUT) {
			return errors.New("native process custody acknowledgement failed")
		}
	}
}
