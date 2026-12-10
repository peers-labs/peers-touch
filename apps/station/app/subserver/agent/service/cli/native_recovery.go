package cli

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli/environment"
)

// NativeRecoveryTicket is private original-attempt state, never a model input
// or a public Conversation projection. Its key authenticates location-owned
// launch facts even if the CLI rewrites files under its private HOME.
type NativeRecoveryTicket struct {
	ID, Key, HomeRef                   string
	ActorPTID, AgentID, ConversationID string
	AttemptID, LocationHash            string
	// Set only by the original reset owner after a joined recovery receipt.
	ShutdownConfirmed bool
}

func NewNativeRecoveryTicket(actor, agent, conversation, attempt, homeRef, locationHash string) (*NativeRecoveryTicket, error) {
	id, key := make([]byte, 16), make([]byte, 32)
	if _, err := rand.Read(id); err != nil {
		return nil, err
	}
	if _, err := rand.Read(key); err != nil {
		return nil, err
	}
	ticket := &NativeRecoveryTicket{ID: hex.EncodeToString(id), Key: hex.EncodeToString(key),
		ActorPTID: actor, AgentID: agent, ConversationID: conversation,
		AttemptID: attempt, HomeRef: homeRef, LocationHash: locationHash}
	return ticket, ticket.Validate()
}

func (ticket *NativeRecoveryTicket) Validate() error {
	if ticket == nil || ticket.ActorPTID == "" || ticket.AgentID == "" || ticket.ConversationID == "" ||
		ticket.AttemptID == "" || ticket.LocationHash == "" {
		return errors.New("native recovery original identity is missing")
	}
	for value, size := range map[string]int{ticket.ID: 16, ticket.Key: 32} {
		body, err := hex.DecodeString(value)
		if err != nil || len(body) != size || hex.EncodeToString(body) != value {
			return errors.New("native recovery identity is invalid")
		}
	}
	_, err := nativeLocationRelative(ticket.HomeRef)
	return err
}

// The actual task and its filesystem owner must agree with the original
// recovery capability before either creates a receipt or starts native work.
func ValidateNativeRecoveryTask(task *NativeTaskRequest, homeRef string) error {
	if task == nil || task.Recovery == nil {
		return nil
	}
	ticket := task.Recovery
	if ticket.Validate() != nil || ticket.ShutdownConfirmed || ticket.HomeRef != homeRef ||
		ticket.ActorPTID != task.ActorPTID || ticket.AgentID != task.AgentID ||
		ticket.ConversationID != task.ConversationID {
		return errors.New("native recovery differs from its original task and HOME")
	}
	return nil
}

type nativeProcessIdentity struct {
	PID, Group int
	BootID     string
	Start      uint64
	// Windows retains a secret kernel Job name, absent from argv and the
	// native environment. Only the encrypted original receipt exposes it.
	JobName        string `json:",omitempty"`
	WindowsSession uint32 `json:",omitempty"`
}

type nativeRecoveryLockIdentity struct {
	Device, Inode uint64
}

type nativeRecoveryRecord struct {
	Ticket      NativeRecoveryTicket
	Lock        *nativeRecoveryLockIdentity
	ProcessStop *nativeRecoveryLockIdentity `json:",omitempty"`
	State       string
	Process     *nativeProcessIdentity
	Program     string
	ProgramHash string
	Environment []string
	Home        string
	ReviewCwd   string
	Adapter     string
}

type NativeRecoveryOwner struct {
	root   *os.Root
	lock   *os.File
	ticket NativeRecoveryTicket
	record nativeRecoveryRecord
	// Only the location helper supplies this private owner-to-owner pipe.
	// It never contains vendor output or enters the native environment.
	custody io.Writer
}

func nativeRecoveryAEAD(ticket *NativeRecoveryTicket) (cipher.AEAD, error) {
	if err := ticket.Validate(); err != nil {
		return nil, err
	}
	key, _ := hex.DecodeString(ticket.Key)
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	return cipher.NewGCM(block)
}

// AcquireNativeRecovery holds an OS lock until the original RunProcess and
// daemon join. A replacement cleanup helper cannot race a live invocation.
func AcquireNativeRecovery(ctx context.Context, home string, ticket *NativeRecoveryTicket, reviewCwd string) (*NativeRecoveryOwner, error) {
	if ticket == nil {
		return nil, nil
	}
	if err := ticket.Validate(); err != nil || filepath.Base(home) != ticket.HomeRef {
		return nil, errors.New("native recovery HOME differs from the original ticket")
	}
	root, lock, err := openNativeRecovery(ctx, home, ticket.ID, true)
	if err != nil {
		return nil, err
	}
	owner := &NativeRecoveryOwner{root: root, lock: lock, ticket: *ticket,
		record: nativeRecoveryRecord{Ticket: *ticket, State: "preparing", Home: home, ReviewCwd: reviewCwd}}
	if _, err := root.Lstat(ticket.ID); !errors.Is(err, os.ErrNotExist) {
		owner.Close()
		return nil, errors.New("native recovery invocation already exists")
	}
	if err := owner.write(); err != nil {
		owner.Close()
		return nil, err
	}
	return owner, nil
}

func (owner *NativeRecoveryOwner) Close() {
	if owner != nil {
		_ = owner.lock.Close()
		_ = owner.root.Close()
	}
}

func (owner *NativeRecoveryOwner) write() error {
	lock, err := captureNativeRecoveryLock(owner.lock)
	if err != nil {
		return err
	}
	info, err := owner.root.Lstat(owner.ticket.ID + ".lock")
	opened, openedErr := owner.lock.Stat()
	if err != nil || openedErr != nil || !os.SameFile(info, opened) {
		return errors.New("native recovery original lock was replaced")
	}
	if owner.record.Lock == nil {
		owner.record.Lock = lock
	} else if *owner.record.Lock != *lock {
		return errors.New("native recovery original lock identity changed")
	}
	aead, err := nativeRecoveryAEAD(&owner.ticket)
	if err != nil {
		return err
	}
	body, err := json.Marshal(owner.record)
	if err != nil || len(body) > 256*1024 {
		return errors.New("native recovery record exceeds its bound")
	}
	nonce := make([]byte, aead.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return err
	}
	sealed := aead.Seal(nonce, nonce, body, []byte(owner.ticket.ID))
	// This exact ticket's lock excludes another writer. A crashed atomic
	// write can leave only its staging entry, which is never recovery input.
	if err := owner.root.Remove(owner.ticket.ID + ".pending"); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	file, err := owner.root.OpenFile(owner.ticket.ID+".pending", os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	defer owner.root.Remove(owner.ticket.ID + ".pending")
	if err := environment.SetPrivatePermissions(file, 0600); err != nil {
		file.Close()
		return err
	}
	_, writeErr := file.Write(sealed)
	syncErr, closeErr := file.Sync(), file.Close()
	if err := errors.Join(writeErr, syncErr, closeErr); err != nil {
		return err
	}
	if err := renameNativeRecovery(owner.root, owner.ticket.ID+".pending", owner.ticket.ID); err != nil {
		return err
	}
	return syncNativeRecoveryDirectory(owner.root)
}

// Bind wraps the sole process owner. The identity comes from command.Start,
// before any caller start notification. An interrupted start without that
// receipt remains explicitly unconfirmed; recovery never guesses its PID.
func (owner *NativeRecoveryOwner) Bind(launch ProcessRequest, adapter string) (ProcessRequest, error) {
	if owner == nil {
		return launch, nil
	}
	owner.record.Program, owner.record.Environment, owner.record.Adapter = launch.Command[0],
		append([]string{}, launch.Environment...), adapter
	hash, err := nativeRecoveryProgramHash(launch.Command[0])
	if err != nil {
		return ProcessRequest{}, err
	}
	owner.record.ProgramHash = hash
	owner.record.State = "launching"
	launch.Environment = append(launch.Environment, nativeRecoveryMarker+"="+owner.ticket.ID)
	if err := owner.write(); err != nil {
		return ProcessRequest{}, err
	}
	launch.processIdentityStarted = func(ctx context.Context, identity *nativeProcessIdentity) error {
		owner.record.Process, owner.record.State = identity, "running"
		if err := owner.write(); err != nil {
			return err
		}
		if owner.custody != nil {
			return handoffNativeProcess(ctx, identity, owner.custody, owner)
		}
		return ctx.Err()
	}
	return launch, nil
}

func (owner *NativeRecoveryOwner) Finish(resultErr error) error {
	if owner == nil || IsFailureKind(resultErr, FailureCleanup) {
		return nil
	}
	owner.record.State = "finished"
	return owner.write()
}

func readNativeRecovery(root *os.Root, ticket *NativeRecoveryTicket) (*nativeRecoveryRecord, error) {
	info, err := root.Lstat(ticket.ID)
	if err != nil || !info.Mode().IsRegular() || info.Size() > 257*1024 ||
		environment.PrivateEntry(root, ticket.ID, 0600) != nil {
		return nil, errors.New("native recovery launch receipt is unavailable")
	}
	file, err := root.Open(ticket.ID)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	sealed, err := io.ReadAll(io.LimitReader(file, 257*1024+1))
	aead, keyErr := nativeRecoveryAEAD(ticket)
	if err != nil || keyErr != nil || len(sealed) < aead.NonceSize() {
		return nil, errors.New("native recovery launch receipt is invalid")
	}
	body, err := aead.Open(nil, sealed[:aead.NonceSize()], sealed[aead.NonceSize():], []byte(ticket.ID))
	if err != nil {
		return nil, errors.New("native recovery launch receipt authentication failed")
	}
	var record nativeRecoveryRecord
	if decodeNativeLocation(body, &record) != nil || record.Ticket != *ticket {
		return nil, errors.New("native recovery original attempt changed")
	}
	return &record, nil
}

// RecoverNativeInvocation reuses only original launch facts and OS handles.
// It does not consult the currently selected Provider or allocate a workspace.
func RecoverNativeInvocation(ctx context.Context, home string, ticket *NativeRecoveryTicket) error {
	if err := ticket.Validate(); err != nil || filepath.Base(home) != ticket.HomeRef {
		return errors.New("native recovery original HOME is invalid")
	}
	root, lock, err := openNativeRecovery(ctx, home, ticket.ID, false)
	if err != nil {
		return err
	}
	owner := &NativeRecoveryOwner{root: root, lock: lock, ticket: *ticket}
	defer owner.Close()
	record, err := readNativeRecovery(root, ticket)
	if err != nil || record.Home != home {
		return errors.New("native recovery original launch receipt is unavailable")
	}
	lockIdentity, err := captureNativeRecoveryLock(lock)
	if err != nil || record.Lock == nil || *record.Lock != *lockIdentity {
		return errors.New("native recovery original lock was replaced")
	}
	owner.record = *record
	switch record.State {
	case "finished":
	case "running":
		if record.Process == nil || !filepath.IsAbs(record.Program) {
			return errors.New("native recovery process receipt is missing")
		}
		stopped, err := owner.readProcessStop()
		if err != nil {
			return err
		}
		if !stopped {
			if err := recoverNativeProcesses(ctx, record.Process, ticket.ID); err != nil {
				return err
			}
		}
		if record.Adapter == "trae" {
			hash, err := nativeRecoveryProgramHash(record.Program)
			if err != nil || hash != record.ProgramHash {
				return errors.New("native recovery original daemon executable changed")
			}
			stopEnvironment := append(append([]string{}, record.Environment...), nativeRecoveryMarker+"="+ticket.ID)
			if err := stopTraeDaemon(ctx, record.Program, home, stopEnvironment); err != nil {
				return err
			}
			// The native stop command and detached descendants must also join.
			if !stopped {
				if err := recoverNativeProcesses(ctx, record.Process, ticket.ID); err != nil {
					return err
				}
			}
		}
	default:
		return errors.New("native recovery actual start receipt was interrupted")
	}
	if record.ReviewCwd != "" {
		path := filepath.Clean(record.ReviewCwd)
		if filepath.Dir(path) != filepath.Clean(os.TempDir()) ||
			!strings.HasPrefix(filepath.Base(path), "peers-touch-native-review-") {
			return errors.New("native recovery Review cwd is invalid")
		}
		if err := os.RemoveAll(path); err != nil {
			return err
		}
	}
	return owner.Finish(nil)
}

const nativeRecoveryMarker = "PEERS_TOUCH_NATIVE_INVOCATION"

// Only fixed owner-generated categories may cross the pipe. Native program
// stderr, credential contents and filesystem error paths are never forwarded.
func nativeRecoveryFailureStage(err error) string {
	switch err.Error() {
	case "native recovery original launch receipt is unavailable":
		return "recovery-receipt"
	case "native recovery process handle is unavailable":
		return "recovery-process-handle"
	case "native recovery group membership cannot be verified",
		"native recovery original group lost its execution identity":
		return "recovery-process-membership"
	case "native recovery original daemon executable changed":
		return "recovery-daemon-executable"
	case "native recovery actual start receipt was interrupted":
		return "recovery-start-receipt"
	case "native recovery Review cwd is invalid":
		return "recovery-review-cwd"
	case "native recovery process shutdown was not confirmed":
		return "recovery-process-shutdown"
	default:
		return "recovery"
	}
}

func nativeRecoveryProgramHash(program string) (string, error) {
	if !filepath.IsAbs(program) {
		return "", errors.New("native recovery executable is not an original resolved path")
	}
	file, err := os.Open(program)
	if err != nil {
		return "", err
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil || !info.Mode().IsRegular() {
		return "", errors.New("native recovery executable is invalid")
	}
	hash := sha256.New()
	// Executables are not payload frames. Hash the complete opened file with
	// bounded memory and a read bound derived from its observed size.
	copied, err := io.Copy(hash, io.LimitReader(file, info.Size()))
	if err != nil {
		return "", err
	}
	current, err := file.Stat()
	if err != nil || copied != info.Size() || current.Size() != info.Size() ||
		!current.ModTime().Equal(info.ModTime()) {
		return "", errors.New("native recovery executable changed while hashing")
	}
	return hex.EncodeToString(hash.Sum(nil)), nil
}

func nativeRecoveryDeadline(ctx context.Context) (context.Context, context.CancelFunc) {
	return context.WithTimeout(ctx, 15*time.Second)
}
