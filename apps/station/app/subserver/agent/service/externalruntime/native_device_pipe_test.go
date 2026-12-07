package externalruntime

import (
	"bytes"
	"context"
	"errors"
	"io"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"
)

func nativeDeviceWorkspaceFixture() *WorkspaceExecution {
	return &WorkspaceExecution{
		Placement: &model.ExecutionPlacement{Target: model.ExecutionTarget_EXECUTION_TARGET_DESKTOP_DEVICE},
		Lease: &model.ClientCapabilityLease{Ptid: "ptid:actor", DeviceId: "device",
			CapabilitySessionId: "capability-session", LeaseId: "original-lease",
			ExpiresAt: timestamppb.New(time.Now().Add(time.Minute))},
		Resources: []*model.ClientResourceRef{{Ptid: "ptid:actor", DeviceId: "device",
			CapabilitySessionId: "capability-session", ResourceRef: "original-resource",
			CapabilityId: "file_read", PermissionGrantId: "original-grant",
			IntegrityHash: "original-root", ExpiresAt: timestamppb.New(time.Now().Add(time.Minute))}},
	}
}

func devicePipePoll(t *testing.T, manager *Manager, workspace *WorkspaceExecution,
	observations ...*model.NativeRuntimePipeObservation,
) []*model.NativeRuntimePipeFrame {
	t.Helper()
	frames, err := manager.PollNativeDevicePipes("ptid:actor", "device", workspace.Lease, observations)
	if err != nil {
		t.Fatal(err)
	}
	return frames
}

func devicePipeWait(t *testing.T, manager *Manager, workspace *WorkspaceExecution,
	predicate func(*model.NativeRuntimePipeFrame) bool,
) *model.NativeRuntimePipeFrame {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		for _, frame := range devicePipePoll(t, manager, workspace) {
			if predicate(frame) {
				return frame
			}
		}
		time.Sleep(time.Millisecond)
	}
	t.Fatal("native pipe did not reach its bounded condition")
	return nil
}

func TestNativeDevicePipePreservesChunksAndAcknowledgesOnlyConsumedOutput(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	manager, workspace := &Manager{}, nativeDeviceWorkspaceFixture()
	body := bytes.Repeat([]byte("original native bytes\n"), NativeDeviceChunkLimit/10)
	inputDone := make(chan struct{})
	sinkEntered, releaseSink := make(chan struct{}), make(chan struct{})
	finished := make(chan error, 1)
	go func() {
		_, err := manager.runNativeDevicePipe(ctx, "ptid:actor", "agent", "conversation", "attempt",
			workspace, func(_ context.Context, writer io.Writer) error {
				_, err := writer.Write(body)
				close(inputDone)
				return err
			}, func(ctx context.Context, output []byte) error {
				if !bytes.Equal(output, []byte("native output")) {
					return errors.New("output changed")
				}
				close(sinkEntered)
				select {
				case <-releaseSink:
					return nil
				case <-ctx.Done():
					return ctx.Err()
				}
			})
		finished <- err
	}()
	var received []byte
	var inputAck uint64
	frame := devicePipeWait(t, manager, workspace, func(frame *model.NativeRuntimePipeFrame) bool {
		return len(frame.Input) != 0
	})
	pipeID := frame.PipeId
	for len(received) < len(body) {
		if frame.InputSequence != inputAck+1 || len(frame.Input) > NativeDeviceChunkLimit ||
			frame.AttemptId != "attempt" || len(frame.Resources) != 1 {
			t.Fatal("input lost the original attempt or bounded sequence")
		}
		repeated := devicePipePoll(t, manager, workspace)[0]
		if !proto.Equal(frame, repeated) {
			t.Fatal("unacknowledged input was replaced")
		}
		received = append(received, frame.Input...)
		inputAck = frame.InputSequence
		devicePipePoll(t, manager, workspace, &model.NativeRuntimePipeObservation{PipeId: pipeID, InputAck: inputAck})
		if len(received) < len(body) {
			frame = devicePipeWait(t, manager, workspace, func(frame *model.NativeRuntimePipeFrame) bool {
				return frame.InputSequence > inputAck && len(frame.Input) != 0
			})
		}
	}
	<-inputDone
	if !bytes.Equal(received, body) {
		t.Fatal("input transport changed native bytes")
	}
	observation := &model.NativeRuntimePipeObservation{PipeId: pipeID, InputAck: inputAck,
		OutputSequence: 1, Output: []byte("native output")}
	devicePipePoll(t, manager, workspace, observation)
	<-sinkEntered
	start := time.Now()
	for i := 0; i < 20; i++ {
		frame = devicePipePoll(t, manager, workspace, observation)[0]
		if frame.OutputAck != 0 {
			t.Fatal("blocked native consumer was acknowledged")
		}
	}
	if time.Since(start) > time.Second {
		t.Fatal("blocked native consumer held polling or lease renewal")
	}
	close(releaseSink)
	frame = devicePipeWait(t, manager, workspace, func(frame *model.NativeRuntimePipeFrame) bool {
		return frame.OutputAck == 1
	})
	devicePipePoll(t, manager, workspace, &model.NativeRuntimePipeObservation{
		PipeId: pipeID, InputAck: inputAck, Exited: true})
	if err := <-finished; err != nil {
		t.Fatal(err)
	}
	manager.devicePipesMu.Lock()
	retained := len(manager.devicePipes)
	manager.devicePipesMu.Unlock()
	if retained != 0 {
		t.Fatal("completed attempt retained a transient pipe")
	}
	frame = devicePipePoll(t, manager, workspace, observation)[0]
	if !frame.StopRequested || len(frame.Resources) != 0 {
		t.Fatal("retired pipe was recreated")
	}
}

func TestNativeDevicePipeCancellationJoinsBlockedInputAndRefusesForeignScope(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	manager, workspace := &Manager{}, nativeDeviceWorkspaceFixture()
	inputJoined := make(chan struct{})
	finished := make(chan error, 1)
	go func() {
		_, err := manager.runNativeDevicePipe(ctx, "ptid:actor", "agent", "conversation", "attempt",
			workspace, func(_ context.Context, writer io.Writer) error {
				defer close(inputJoined)
				_, err := writer.Write(bytes.Repeat([]byte("x"), NativeDeviceChunkLimit*3))
				return err
			}, func(context.Context, []byte) error { return nil })
		finished <- err
	}()
	frame := devicePipeWait(t, manager, workspace, func(frame *model.NativeRuntimePipeFrame) bool {
		return len(frame.Input) != 0
	})
	foreign := proto.Clone(workspace.Lease).(*model.ClientCapabilityLease)
	foreign.Ptid = "ptid:foreign"
	if _, err := manager.PollNativeDevicePipes("ptid:foreign", "device", foreign,
		[]*model.NativeRuntimePipeObservation{{PipeId: frame.PipeId}}); err == nil {
		t.Fatal("foreign actor controlled an original native attempt")
	}
	cancel()
	select {
	case err := <-finished:
		if !errors.Is(err, context.Canceled) {
			t.Fatal("cancelled pipe became successful", err)
		}
	case <-time.After(time.Second):
		t.Fatal("blocked input did not join on cancellation")
	}
	select {
	case <-inputJoined:
	default:
		t.Fatal("transport returned before its input producer")
	}
}

func TestNativeDevicePipeRejectsChangedReplayAndDiscontinuousAcknowledgements(t *testing.T) {
	for _, failure := range []string{"input-future", "output-gap", "output-change", "duplicate", "oversized"} {
		t.Run(failure, func(t *testing.T) {
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			manager, workspace := &Manager{}, nativeDeviceWorkspaceFixture()
			finished := make(chan error, 1)
			go func() {
				_, err := manager.runNativeDevicePipe(ctx, "ptid:actor", "agent", "conversation", "attempt",
					workspace, func(ctx context.Context, writer io.Writer) error {
						_, err := writer.Write([]byte("original"))
						if err == nil {
							<-ctx.Done()
							err = ctx.Err()
						}
						return err
					}, func(ctx context.Context, _ []byte) error { <-ctx.Done(); return ctx.Err() })
				finished <- err
			}()
			frame := devicePipeWait(t, manager, workspace, func(frame *model.NativeRuntimePipeFrame) bool {
				return len(frame.Input) != 0
			})
			observed := &model.NativeRuntimePipeObservation{PipeId: frame.PipeId}
			switch failure {
			case "input-future":
				observed.InputAck = frame.InputSequence + 1
			case "output-gap":
				observed.OutputSequence, observed.Output = 2, []byte("gap")
			case "output-change":
				observed.OutputSequence, observed.Output = 1, []byte("original output")
				devicePipePoll(t, manager, workspace, observed)
				observed.Output = []byte("changed output")
			case "oversized":
				observed.OutputSequence, observed.Output = 1, make([]byte, NativeDeviceChunkLimit+1)
			}
			observations := []*model.NativeRuntimePipeObservation{observed}
			if failure == "duplicate" {
				observations = append(observations, proto.Clone(observed).(*model.NativeRuntimePipeObservation))
			}
			if _, err := manager.PollNativeDevicePipes("ptid:actor", "device", workspace.Lease, observations); err == nil {
				t.Fatal("invalid native pipe observation was accepted")
			}
			cancel()
			<-finished
		})
	}
}
