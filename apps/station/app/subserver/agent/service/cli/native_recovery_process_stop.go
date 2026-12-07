package cli

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"os"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli/environment"
)

const nativeProcessStopLimit = 1024

// This is one member of the original encrypted launch journal, not another
// recovery registry. Only the original Job custodian receives these prepared
// bytes, and can publish them after both Jobs and their pipe workers join.
type nativeProcessStopRecord struct {
	Version    int
	TicketID   string
	LaunchHash string
	File       nativeRecoveryLockIdentity
}

func (owner *NativeRecoveryOwner) prepareProcessStop() (*os.File, []byte, error) {
	file, err := owner.root.OpenFile(owner.ticket.ID+".process-stop", os.O_CREATE|os.O_EXCL|os.O_RDWR, 0600)
	if err != nil {
		return nil, nil, errors.New("native recovery original process stop file is unavailable")
	}
	prepared := false
	defer func() {
		if !prepared {
			file.Close()
		}
	}()
	if err := environment.SetPrivatePermissions(file, 0600); err != nil {
		return nil, nil, err
	}
	identity, err := captureNativeRecoveryLock(file)
	if err != nil {
		return nil, nil, err
	}
	owner.record.ProcessStop = identity
	if err := owner.write(); err != nil {
		return nil, nil, err
	}
	launch, err := owner.root.ReadFile(owner.ticket.ID)
	if err != nil {
		return nil, nil, err
	}
	sum := sha256.Sum256(launch)
	body, err := json.Marshal(nativeProcessStopRecord{
		Version: 1, TicketID: owner.ticket.ID, LaunchHash: hex.EncodeToString(sum[:]), File: *identity,
	})
	if err != nil {
		return nil, nil, err
	}
	aead, err := nativeRecoveryAEAD(&owner.ticket)
	if err != nil {
		return nil, nil, err
	}
	nonce := make([]byte, aead.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return nil, nil, err
	}
	sealed := aead.Seal(nonce, nonce, body, []byte(owner.ticket.ID+":process-stop"))
	if len(sealed) > nativeProcessStopLimit {
		return nil, nil, errors.New("native recovery process stop proof exceeds its bound")
	}
	prepared = true
	return file, sealed, nil
}

func (owner *NativeRecoveryOwner) readProcessStop() (bool, error) {
	if owner.record.ProcessStop == nil {
		return false, nil
	}
	name := owner.ticket.ID + ".process-stop"
	info, err := owner.root.Lstat(name)
	if err != nil || !info.Mode().IsRegular() || info.Size() > nativeProcessStopLimit ||
		environment.PrivateEntry(owner.root, name, 0600) != nil {
		return false, errors.New("native recovery original process stop file is unavailable")
	}
	file, err := owner.root.Open(name)
	if err != nil {
		return false, err
	}
	defer file.Close()
	identity, err := captureNativeRecoveryLock(file)
	opened, openedErr := file.Stat()
	if err != nil || openedErr != nil || !os.SameFile(info, opened) || *identity != *owner.record.ProcessStop {
		return false, errors.New("native recovery original process stop file was replaced")
	}
	sealed, err := io.ReadAll(io.LimitReader(file, nativeProcessStopLimit+1))
	if err != nil || len(sealed) > nativeProcessStopLimit {
		return false, errors.New("native recovery process stop proof is invalid")
	}
	if len(sealed) == 0 {
		return false, nil // Preparation is never evidence of shutdown.
	}
	aead, err := nativeRecoveryAEAD(&owner.ticket)
	if err != nil || len(sealed) < aead.NonceSize() {
		return false, errors.New("native recovery process stop proof is invalid")
	}
	body, err := aead.Open(nil, sealed[:aead.NonceSize()], sealed[aead.NonceSize():],
		[]byte(owner.ticket.ID+":process-stop"))
	if err != nil {
		return false, errors.New("native recovery process stop proof authentication failed")
	}
	var proof nativeProcessStopRecord
	launch, readErr := owner.root.ReadFile(owner.ticket.ID)
	sum := sha256.Sum256(launch)
	if decodeNativeLocation(body, &proof) != nil || readErr != nil || proof.Version != 1 ||
		proof.TicketID != owner.ticket.ID || proof.LaunchHash != hex.EncodeToString(sum[:]) ||
		proof.File != *identity {
		return false, errors.New("native recovery process stop proof differs from its original launch")
	}
	return true, nil
}
