package externalruntime

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"sync"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/proto"
)

const (
	NativeDeviceChunkLimit = 256 * 1024
	nativeDevicePipeLimit  = 64
	nativeDeviceScopeLimit = 8
	nativeDeviceSilence    = 15 * time.Second
)

// A stop-and-wait buffer belongs to one current Manager invocation. Acknowledged
// input is released, output is acknowledged only after its original consumer,
// and there is no replay after this invocation leaves the Manager.
type nativeDevicePipe struct {
	mu                     sync.Mutex
	ctx                    context.Context
	cancel                 context.CancelFunc
	actor, device, session string
	descriptor             *model.NativeRuntimePipeFrame
	inputAck               uint64
	outputAck              uint64
	output                 *model.NativeRuntimePipeObservation
	lastOutputHash         [sha256.Size]byte
	exited, failed         bool
	exitCode               int
	lastPoll               time.Time
	changed                chan struct{}
	inputChanged           chan struct{}
}

func (pipe *nativeDevicePipe) wake() {
	select {
	case pipe.changed <- struct{}{}:
	default:
	}
	select {
	case pipe.inputChanged <- struct{}{}:
	default:
	}
}

func (pipe *nativeDevicePipe) Write(body []byte) (int, error) {
	written := 0
	for len(body) != 0 {
		size := min(len(body), NativeDeviceChunkLimit)
		pipe.mu.Lock()
		if pipe.ctx.Err() != nil || pipe.exited {
			pipe.mu.Unlock()
			return written, io.ErrClosedPipe
		}
		pipe.descriptor.InputSequence++
		sequence := pipe.descriptor.InputSequence
		pipe.descriptor.Input = bytes.Clone(body[:size])
		pipe.mu.Unlock()
		for {
			pipe.mu.Lock()
			accepted := pipe.inputAck == sequence
			pipe.mu.Unlock()
			if accepted {
				break
			}
			select {
			case <-pipe.ctx.Done():
				return written, pipe.ctx.Err()
			case <-pipe.inputChanged:
			}
		}
		written += size
		body = body[size:]
	}
	return written, nil
}

func validateNativeDeviceWorkspace(actor string, workspace *WorkspaceExecution) error {
	if workspace == nil || workspace.Placement.GetTarget() != model.ExecutionTarget_EXECUTION_TARGET_DESKTOP_DEVICE ||
		workspace.Placement.GetWorkspaceRoot() != "" || workspace.Placement.GetSandboxRef() != "" ||
		workspace.Lease.GetPtid() != actor || workspace.Lease.GetDeviceId() == "" ||
		workspace.Lease.GetCapabilitySessionId() == "" || workspace.Lease.GetLeaseId() == "" ||
		workspace.Lease.GetExpiresAt() == nil || workspace.Lease.ExpiresAt.CheckValid() != nil ||
		!workspace.Lease.ExpiresAt.AsTime().After(time.Now()) ||
		len(workspace.Resources) == 0 || len(workspace.Resources) > 32 {
		return errors.New("native device pipe has no original workspace authority")
	}
	first := workspace.Resources[0]
	for _, resource := range workspace.Resources {
		if resource.GetPtid() != actor || resource.GetDeviceId() != workspace.Lease.GetDeviceId() ||
			resource.GetCapabilitySessionId() != workspace.Lease.GetCapabilitySessionId() ||
			resource.GetResourceRef() == "" || resource.GetCapabilityId() == "" ||
			resource.GetPermissionGrantId() == "" || resource.GetIntegrityHash() == "" ||
			resource.GetExpiresAt() == nil || resource.ExpiresAt.CheckValid() != nil ||
			!resource.ExpiresAt.AsTime().After(time.Now()) ||
			resource.GetIntegrityHash() != first.GetIntegrityHash() ||
			resource.GetPermissionGrantId() != first.GetPermissionGrantId() {
			return errors.New("native device pipe resources differ from the original root")
		}
	}
	return nil
}

func (m *Manager) runNativeDevicePipe(ctx context.Context, actor, agent, conversation, attempt string,
	workspace *WorkspaceExecution, input func(context.Context, io.Writer) error,
	sink func(context.Context, []byte) error,
) (int, error) {
	if agent == "" || conversation == "" || attempt == "" || input == nil || sink == nil {
		return -1, errors.New("native device pipe requires an original invocation")
	}
	if err := validateNativeDeviceWorkspace(actor, workspace); err != nil {
		return -1, err
	}
	identity := make([]byte, 16)
	if _, err := rand.Read(identity); err != nil {
		return -1, err
	}
	pipeCtx, cancel := context.WithCancel(ctx)
	defer cancel()
	pipe := &nativeDevicePipe{
		ctx: pipeCtx, cancel: cancel, actor: actor, device: workspace.Lease.DeviceId,
		session: workspace.Lease.CapabilitySessionId, changed: make(chan struct{}, 1), lastPoll: time.Now(),
		inputChanged: make(chan struct{}, 1),
		descriptor: &model.NativeRuntimePipeFrame{PipeId: hex.EncodeToString(identity),
			AgentId: agent, ConversationId: conversation, AttemptId: attempt,
			LeaseId: workspace.Lease.LeaseId},
	}
	for _, resource := range workspace.Resources {
		pipe.descriptor.Resources = append(pipe.descriptor.Resources, proto.Clone(resource).(*model.ClientResourceRef))
	}
	m.devicePipesMu.Lock()
	count := 0
	for _, active := range m.devicePipes {
		if active.actor == actor && active.device == pipe.device {
			count++
		}
	}
	if len(m.devicePipes) >= nativeDevicePipeLimit || count >= nativeDeviceScopeLimit {
		m.devicePipesMu.Unlock()
		return -1, errors.New("native device pipe admission is full")
	}
	if m.devicePipes == nil {
		m.devicePipes = make(map[string]*nativeDevicePipe)
	}
	m.devicePipes[pipe.descriptor.PipeId] = pipe
	m.devicePipesMu.Unlock()
	defer func() {
		m.devicePipesMu.Lock()
		delete(m.devicePipes, pipe.descriptor.PipeId)
		m.devicePipesMu.Unlock()
	}()
	inputDone := make(chan error, 1)
	go func() {
		err := input(pipeCtx, pipe)
		pipe.mu.Lock()
		pipe.descriptor.InputClosed = true
		pipe.mu.Unlock()
		inputDone <- err
		if err != nil {
			cancel()
		}
		pipe.wake()
	}()
	defer func() {
		cancel()
		<-inputDone
	}()
	tick := time.NewTicker(time.Second)
	defer tick.Stop()
	for {
		if pipeCtx.Err() != nil {
			return -1, pipeCtx.Err()
		}
		pipe.mu.Lock()
		output, exited, failed, exitCode := pipe.output, pipe.exited, pipe.failed, pipe.exitCode
		silent := time.Since(pipe.lastPoll) >= nativeDeviceSilence
		pipe.mu.Unlock()
		if output != nil {
			if err := sink(pipeCtx, output.Output); err != nil {
				return -1, err
			}
			pipe.mu.Lock()
			pipe.outputAck = output.OutputSequence
			pipe.lastOutputHash = sha256.Sum256(output.Output)
			pipe.output = nil
			pipe.mu.Unlock()
			continue
		}
		if exited {
			if failed {
				return exitCode, errors.New("native device helper did not confirm shutdown")
			}
			return exitCode, nil
		}
		if silent {
			return -1, errors.New("native device pipe lost its original worker")
		}
		select {
		case <-pipeCtx.Done():
			return -1, pipeCtx.Err()
		case <-pipe.changed:
		case <-tick.C:
		}
	}
}

// Called only after the existing signed pull has verified the actor/device and
// current lease. A renewed expiry can keep a pipe; a replacement lease cannot.
// The poll never waits for native stdin, an output consumer or model execution.
func (m *Manager) HasNativeDevicePipes(actor, device, session string) bool {
	m.devicePipesMu.Lock()
	defer m.devicePipesMu.Unlock()
	for _, pipe := range m.devicePipes {
		if pipe.actor == actor && pipe.device == device && pipe.session == session {
			return true
		}
	}
	return false
}

func (m *Manager) PollNativeDevicePipes(actor, device string, lease *model.ClientCapabilityLease,
	observations []*model.NativeRuntimePipeObservation,
) ([]*model.NativeRuntimePipeFrame, error) {
	if lease.GetPtid() != actor || lease.GetDeviceId() != device || len(observations) > nativeDeviceScopeLimit {
		return nil, errors.New("native device poll scope is invalid")
	}
	seen := make(map[string]bool)
	for _, observed := range observations {
		if observed.GetPipeId() == "" || seen[observed.GetPipeId()] ||
			len(observed.GetOutput()) > NativeDeviceChunkLimit ||
			(observed.GetOutputSequence() == 0 && len(observed.GetOutput()) != 0) {
			return nil, errors.New("native device observation is invalid")
		}
		seen[observed.PipeId] = true
	}
	m.devicePipesMu.Lock()
	defer m.devicePipesMu.Unlock()
	var frames []*model.NativeRuntimePipeFrame
	for _, observed := range observations {
		pipe := m.devicePipes[observed.PipeId]
		if pipe == nil {
			frames = append(frames, &model.NativeRuntimePipeFrame{
				PipeId: observed.PipeId, StopRequested: true, OutputAck: observed.OutputSequence})
			continue
		}
		if pipe.actor != actor || pipe.device != device || pipe.session != lease.GetCapabilitySessionId() {
			return nil, errors.New("native device observation belongs to another invocation owner")
		}
		pipe.mu.Lock()
		err := pipe.observe(observed)
		pipe.mu.Unlock()
		if err != nil {
			pipe.cancel()
			return nil, err
		}
		pipe.wake()
	}
	for _, pipe := range m.devicePipes {
		if pipe.actor != actor || pipe.device != device || pipe.session != lease.GetCapabilitySessionId() {
			continue
		}
		pipe.mu.Lock()
		frame := proto.Clone(pipe.descriptor).(*model.NativeRuntimePipeFrame)
		frame.OutputAck = pipe.outputAck
		frame.StopRequested = pipe.ctx.Err() != nil || frame.LeaseId != lease.GetLeaseId()
		pipe.lastPoll = time.Now()
		pipe.mu.Unlock()
		frames = append(frames, frame)
	}
	return frames, nil
}

func (pipe *nativeDevicePipe) observe(observed *model.NativeRuntimePipeObservation) error {
	if observed.InputAck < pipe.inputAck || observed.InputAck > pipe.descriptor.InputSequence {
		return errors.New("native input acknowledgement differs from the original sequence")
	}
	pipe.inputAck = observed.InputAck
	if pipe.inputAck == pipe.descriptor.InputSequence {
		pipe.descriptor.Input = nil
	}
	sequence := observed.OutputSequence
	switch {
	case sequence == 0:
	case pipe.output != nil:
		if sequence != pipe.output.OutputSequence || !bytes.Equal(observed.Output, pipe.output.Output) {
			return errors.New("native output changed before its acknowledgement")
		}
	case sequence == pipe.outputAck:
		if sha256.Sum256(observed.Output) != pipe.lastOutputHash {
			return errors.New("native output replay differs from its original bytes")
		}
	case sequence == pipe.outputAck+1:
		if len(observed.Output) == 0 {
			return errors.New("native output sequence has no bytes")
		}
		pipe.output = proto.Clone(observed).(*model.NativeRuntimePipeObservation)
	default:
		return errors.New("native output sequence is discontinuous")
	}
	if pipe.exited && (!observed.Exited || int(observed.ExitCode) != pipe.exitCode || observed.Failed != pipe.failed) {
		return errors.New("native helper shutdown observation changed")
	}
	if observed.Exited {
		pipe.exited, pipe.exitCode, pipe.failed = true, int(observed.ExitCode), observed.Failed
	}
	return nil
}
