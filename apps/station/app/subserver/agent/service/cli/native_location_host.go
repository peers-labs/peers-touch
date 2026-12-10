package cli

import (
	"context"
	"encoding/hex"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"

	runtimev1 "github.com/peers-labs/peers-touch/packages/sdk/go/runtime/v1"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli/environment"
)

type NativeLocationInstaller interface {
	ManagedResolver
	EnsureReady(context.Context, string) error
	Stop(context.Context) error
}

// NativeLocationHome resolves only an opaque binding identity under the
// filesystem owner's project. os.Root rejects links left by earlier work.
func NativeLocationHome(project, ref string) (string, error) {
	relative, err := nativeLocationRelative(ref)
	if err != nil || !filepath.IsAbs(project) {
		return "", &ExecutionError{Kind: FailureInvalidCommand}
	}
	root, err := os.OpenRoot(project)
	if err != nil {
		return "", err
	}
	defer root.Close()
	if err := nativeSkillDirectory(root, relative); err != nil {
		return "", err
	}
	return filepath.Join(project, filepath.FromSlash(relative)), nil
}

func nativeLocationRelative(ref string) (string, error) {
	hash := strings.TrimPrefix(ref, "runtime-home-")
	digest, err := hex.DecodeString(hash)
	if !strings.HasPrefix(ref, "runtime-home-") || err != nil || len(digest) != 16 ||
		hex.EncodeToString(digest) != hash {
		return "", &ExecutionError{Kind: FailureInvalidCommand}
	}
	return ".peers-touch-runtime/native-runtimes/" + ref, nil
}

func removeNativeLocation(project, ref string, ephemeral bool) error {
	relative, err := nativeLocationRelative(ref)
	if err != nil {
		return err
	}
	root, err := os.OpenRoot(project)
	if err != nil {
		return err
	}
	defer root.Close()
	parent := ""
	for _, segment := range strings.Split(relative, "/") {
		parent = filepath.Join(parent, segment)
		info, err := root.Lstat(parent)
		if errors.Is(err, os.ErrNotExist) {
			return nil
		}
		if err != nil || !info.IsDir() || info.Mode()&os.ModeSymlink != 0 ||
			environment.PrivateEntry(root, parent, 0700) != nil {
			return errors.New("native cleanup root is not an owned private directory")
		}
	}
	if !ephemeral {
		home, err := root.OpenRoot(relative)
		if err != nil {
			return err
		}
		defer home.Close()
		return resetNativeStateRoot(home)
	}
	return removeNativeLocationEntry(root, relative)
}

func removeNativeLocationEntry(root *os.Root, name string) error {
	info, err := root.Lstat(name)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	if info.IsDir() {
		directory, err := root.OpenRoot(name)
		if err != nil {
			return err
		}
		defer directory.Close()
		reader, err := directory.Open(".")
		if err != nil {
			return err
		}
		defer reader.Close()
		for {
			entries, err := reader.ReadDir(128)
			for _, entry := range entries {
				if err := removeNativeLocationEntry(directory, entry.Name()); err != nil {
					return err
				}
			}
			if err == io.EOF {
				break
			}
			if err != nil {
				return err
			}
		}
	}
	// Remove links themselves without following their targets. Legitimate
	// native Skill discovery links must not delete retained/project content.
	return root.Remove(name)
}

// ServeNativeLocation is a pipe entry into the existing CLI preparation,
// managed installer and RunProcess owners. Project comes from the local
// resource/allocation owner, never from the wire.
func ServeNativeLocation(ctx context.Context, project string, input io.ReadCloser, output io.Writer,
	manager NativeLocationInstaller, custody io.Writer,
) (resultErr error) {
	scanner := nativeLocationScanner(input)
	if !scanner.Scan() {
		return errors.New("native location request is missing")
	}
	var request NativeLocationRequest
	if err := decodeNativeLocation(scanner.Bytes(), &request); err != nil {
		return err
	}
	if request.Version != NativeLocationProtocolVersion ||
		(request.Action != "run" && request.Action != "cleanup" && request.Action != "capture") {
		return errors.New("native location action is invalid")
	}
	writer := &nativeLocationWriter{out: output}
	if request.Action == "capture" {
		if request.Task != nil || len(request.Recoveries) != 0 || request.Ephemeral {
			return errors.New("native capture cannot inherit execution or cleanup")
		}
		if _, err := nativeLocationRelative(request.HomeRef); err != nil {
			return err
		}
		captured, err := RecaptureNativeItemOutputs(ctx, project, request.Capture)
		if err == nil {
			err = writer.send(NativeLocationFrame{Type: "capture", Capture: captured})
		}
		return writer.send(NativeLocationFrame{Type: "complete", Failure: nativeLocationFailure(err)})
	}
	if request.Capture != nil {
		return errors.New("native capture is independent of execution")
	}
	if request.Action == "cleanup" {
		if request.Task != nil {
			return errors.New("native cleanup cannot inherit a task")
		}
		// The original reset/deletion fence owns quiescence. Remove only
		// this exact binding's state; project files and other slots remain.
		var err error
		stage := ""
		stopRead := context.AfterFunc(ctx, func() { _ = input.Close() })
		defer stopRead()
		for _, ticket := range request.Recoveries {
			if ticket.Validate() != nil {
				err = errors.New("native cleanup recovery identity is invalid")
				break
			}
			relative, _ := nativeLocationRelative(ticket.HomeRef)
			home := filepath.Join(project, filepath.FromSlash(relative))
			if !ticket.ShutdownConfirmed {
				stage = "recovery"
				if err = RecoverNativeInvocation(ctx, home, ticket); err != nil {
					stage = nativeRecoveryFailureStage(err)
					break
				}
				stage = "acknowledgement"
				if err = writer.send(NativeLocationFrame{Type: "recovered", RecoveryID: ticket.ID}); err != nil {
					break
				}
				var ack NativeLocationFrame
				if !scanner.Scan() || decodeNativeLocation(scanner.Bytes(), &ack) != nil ||
					ack.Type != "recovery-ack" || ack.RecoveryID != ticket.ID {
					err = errors.New("native recovery durable acknowledgement is missing")
					break
				}
			}
			if ticket.HomeRef != request.HomeRef {
				stage = "review-removal"
				// A Review HOME belongs to this exact original attempt too.
				if err = removeNativeLocation(project, ticket.HomeRef, true); err != nil {
					break
				}
			}
		}
		if err == nil {
			stage = "state-removal"
			err = removeNativeLocation(project, request.HomeRef, request.Ephemeral)
		}
		if err == nil {
			stage = ""
		}
		return writer.send(NativeLocationFrame{Type: "complete", Failure: nativeLocationFailure(err), FailureStage: stage})
	}
	home, err := NativeLocationHome(project, request.HomeRef)
	if err != nil {
		return err
	}
	native := request.Task
	if native == nil || native.ActorPTID == "" || native.AgentID == "" || native.ConversationID == "" ||
		native.RecordID == "" || len(native.Command) != 1 ||
		filepath.Base(native.Command[0]) != native.Command[0] || !NativeTaskSupported(native.Command) {
		return errors.New("native location requires an original builtin task")
	}
	if err := ValidateNativeRecoveryTask(native, request.HomeRef); err != nil {
		return err
	}
	native.Workspace = project
	var reviewCwd string
	reviewFinalized := false
	defer func() {
		if reviewCwd != "" && !reviewFinalized {
			_ = os.RemoveAll(reviewCwd)
		}
	}()
	if native.Review != nil {
		// Native rule readers walk cwd ancestors. A private directory under
		// the project still discovers its AGENTS.md, so Review needs an
		// invocation-owned cwd outside that ancestry, at the same location.
		reviewCwd, err = os.MkdirTemp("", "peers-touch-native-review-")
		if err != nil {
			return err
		}
		relative, relErr := filepath.Rel(project, reviewCwd)
		if relErr != nil || filepath.IsLocal(relative) {
			_ = os.RemoveAll(reviewCwd)
			return errors.New("native Review cwd cannot inherit the project ancestry")
		}
		native.Workspace = reviewCwd
	}
	recovery, err := AcquireNativeRecovery(ctx, home, native.Recovery, reviewCwd)
	if err != nil {
		return err
	}
	defer recovery.Close()
	if custody != nil {
		if recovery == nil {
			return errors.New("native process custody requires original recovery identity")
		}
		recovery.custody = custody
	}
	recoveryFinalized := false
	preparationOnly := true
	defer func() {
		if !recoveryFinalized && preparationOnly {
			// An orderly preparation failure has no live native process.
			// A crash or unconfirmed Start still retains its original record.
			if err := recovery.Finish(resultErr); err != nil {
				resultErr = errors.Join(&ExecutionError{Kind: FailureCleanup, Cause: err}, resultErr)
			}
		}
	}()
	taskCtx, cancel := context.WithCancel(ctx)
	defer cancel()
	tools, err := startNativeLocationToolProxy(taskCtx, native, writer)
	if err != nil {
		return err
	}
	toolsClosed := false
	defer func() {
		if !toolsClosed {
			_ = tools.close()
		}
	}()
	controls := make(chan NativeLocationFrame)
	sessionInputs := make(chan NativeLocationFrame, 1)
	if native.SessionInputRequired {
		native.SessionInput = func(inputCtx context.Context, sessionID string) ([]*runtimev1.ContextInput, error) {
			if err := writer.send(NativeLocationFrame{Type: "session-input-request", SessionID: sessionID}); err != nil {
				return nil, err
			}
			select {
			case reply := <-sessionInputs:
				if reply.SessionID != sessionID {
					return nil, errors.New("native session input reply changed its original session")
				}
				if _, err := nativeSessionInputContext(reply.ContextInputs); err != nil {
					return nil, err
				}
				return reply.ContextInputs, nil
			case <-inputCtx.Done():
				return nil, inputCtx.Err()
			}
		}
	}
	readerDone := make(chan struct{})
	go func() {
		defer close(readerDone)
		defer close(controls)
		launched := false
		inputReplied := false
		for scanner.Scan() {
			var control NativeLocationFrame
			if decodeNativeLocation(scanner.Bytes(), &control) != nil ||
				(control.Type != "launch" && control.Type != "cancel" && control.Type != "tool-response" &&
					control.Type != "approval-response" && control.Type != "session-input-response") {
				cancel()
				return
			}
			if control.Type == "cancel" {
				cancel()
				return
			}
			if control.Type == "session-input-response" {
				if !launched || !native.SessionInputRequired || inputReplied || control.SessionID == "" {
					cancel()
					return
				}
				inputReplied = true
				sessionInputs <- control
				continue
			}
			if control.Type == "tool-response" {
				if tools.accept(control.Tool) != nil {
					cancel()
					return
				}
				continue
			}
			if control.Type == "approval-response" {
				if tools.acceptApproval(control) != nil {
					cancel()
					return
				}
				continue
			}
			if launched {
				cancel()
				return
			}
			launched = true
			select {
			case controls <- control:
			case <-taskCtx.Done():
				return
			}
		}
		// Broken input is cancellation, not authorization to continue.
		cancel()
	}()
	defer func() {
		cancel()
		_ = input.Close()
		<-readerDone
	}()
	native.BeforeLaunch = func(checkCtx context.Context) error {
		if err := writer.send(NativeLocationFrame{Type: "prepared"}); err != nil {
			return err
		}
		select {
		case control, open := <-controls:
			if !open || control.Type != "launch" {
				return context.Canceled
			}
			return checkCtx.Err()
		case <-checkCtx.Done():
			return checkCtx.Err()
		}
	}
	native.SkillDelivered = func(_ context.Context, receipt *runtimev1.SkillReceipt) error {
		return writer.send(NativeLocationFrame{Type: "skill", Skill: receipt})
	}
	native.InputDelivered = func(_ context.Context, receipt *runtimev1.InputReceipt) error {
		return writer.send(NativeLocationFrame{Type: "input", Input: receipt})
	}
	if manager == nil {
		return errors.New("native location installer is unavailable")
	}
	providerID := adapterName(native.Command[0]) + "-cli"
	err = manager.EnsureReady(taskCtx, providerID)
	executor := NewExecutor()
	executor.SetManagedRuntime(manager)
	var launch ProcessRequest
	var process *ProcessResult
	if err == nil {
		launch, _, err = executor.PrepareNativeTask(taskCtx, native, home)
	}
	if err == nil {
		launch, err = recovery.Bind(launch, adapterName(native.Command[0]))
	}
	if err == nil {
		launch.Started = func() {
			if writer.send(NativeLocationFrame{Type: "started"}) != nil {
				cancel()
			}
			if tools != nil {
				close(tools.ready)
			}
		}
		preparationOnly = false
		process, err = RunProcess(taskCtx, launch, func(execCtx context.Context, stdout io.Reader) error {
			return ConsumeNativeTaskOutput(execCtx, native, stdout, func(_ context.Context, events io.Reader) error {
				buffer := make([]byte, 32*1024)
				for {
					n, readErr := events.Read(buffer)
					if n > 0 {
						if writeErr := writer.send(NativeLocationFrame{Type: "stdout", Data: buffer[:n]}); writeErr != nil {
							return writeErr
						}
					}
					if readErr == io.EOF {
						return nil
					}
					if readErr != nil {
						return readErr
					}
				}
			})
		})
	}
	toolErr := tools.close()
	toolsClosed = true
	if toolErr != nil {
		err = errors.Join(&ExecutionError{Kind: FailureCleanup, Cause: toolErr}, err)
	}
	stopCtx, stopCancel := context.WithTimeout(context.WithoutCancel(ctx), 15*time.Second)
	stopErr := manager.Stop(stopCtx)
	stopCancel()
	if stopErr != nil {
		err = errors.Join(&ExecutionError{Kind: FailureCleanup, Cause: stopErr}, err)
	}
	if reviewCwd != "" {
		reviewFinalized = true
		if !IsFailureKind(err, FailureCleanup) {
			if cleanupErr := os.RemoveAll(reviewCwd); cleanupErr != nil {
				err = errors.Join(&ExecutionError{Kind: FailureCleanup, Cause: cleanupErr}, err)
			}
		}
	}
	if finishErr := recovery.Finish(err); finishErr != nil {
		err = errors.Join(&ExecutionError{Kind: FailureCleanup, Cause: finishErr}, err)
	}
	recoveryFinalized = true
	// A transport completion is distinct from the vendor's Turn completion.
	// Account publication and this receipt follow the actual daemon shutdown.
	if process != nil && !IsFailureKind(err, FailureCleanup) {
		refreshErr := PublishNativeAccountRefresh(ctx, filepath.Join(home, "state"),
			native.AccountPaths, native.AccountFiles,
			func(_ context.Context, files []NativeAccountFile) error {
				return writer.send(NativeLocationFrame{Type: "account", Account: files})
			})
		err = errors.Join(err, refreshErr)
	}
	return writer.send(NativeLocationFrame{Type: "complete", Failure: nativeLocationFailure(err)})
}
