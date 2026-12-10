package sandboxprov

import (
	"context"
	"crypto/rand"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"path"
	"strconv"
	"strings"
	"time"
)

// ErrCleanupUnconfirmed means the original exec may still own live work.
// Callers must retain its resources and cannot report a completed cancellation.
var ErrCleanupUnconfirmed = errors.New("sandboxprov: exec cleanup unconfirmed")

const (
	streamChunkBytes = 32 * 1024
	maxStreamBytes   = 64 * 1024 * 1024
	streamTimeout    = 10 * time.Minute
	streamStopWait   = 3 * time.Second
)

// ExecStreamSink consumes one bounded stdout/stderr chunk synchronously.
// Backpressure reaches the Docker stream; output is never queued or dropped.
type ExecStreamSink func(context.Context, string, []byte) error

// ExecStream keeps the non-TTY protocol pipes separate, unlike a terminal.
// The existing provisioner owns the Docker connection and exact process group.
func (b *OCICLIBBackend) ExecStream(
	ctx context.Context, req ExecRequest, input io.ReadCloser, sink ExecStreamSink,
) (result *ExecResult, resultErr error) {
	if err := ValidateStreamRequest(req); err != nil {
		return nil, err
	}
	if sink == nil {
		return nil, fmt.Errorf("%w: invalid stream request", ErrPolicyRejected)
	}
	if req.Cwd == "" {
		req.Cwd = "/workspace"
	}
	// This is a container path, never a Station or provisioner host path.
	if path.Clean(req.Cwd) != "/workspace" && !strings.HasPrefix(path.Clean(req.Cwd), "/workspace/") {
		return nil, fmt.Errorf("%w: cwd is outside the sandbox workspace", ErrPolicyRejected)
	}
	_, running, err := b.inspectState(ctx, req.SandboxRef)
	if err != nil {
		return nil, err
	}
	if !running {
		return nil, ErrNotRunning
	}
	ctx, cancel := context.WithTimeout(ctx, streamTimeout)
	defer cancel()
	token := make([]byte, 16)
	if _, err := rand.Read(token); err != nil {
		return nil, err
	}
	// The wrapper reports its group before reading any task input. The task
	// cannot run before the owner receives that group and acknowledges it.
	// No writable PID file or task-provided PID becomes cleanup authority.
	gate := hex.EncodeToString(token)
	// Docker's exec process may already lead its process group. setsid then
	// forks; --wait keeps the tracked exec alive until the actual child exits,
	// so Docker cannot close its duplex stream with a false zero exit.
	command := []string{"setsid", "--wait", "sh", "-c",
		`printf '%s:%s\n' "$1" "$$"; IFS= read -r gate; [ "$gate" = "$1" ] || exit 125; shift; exec "$@"`,
		"wbox-exec", gate, req.Command}
	command = append(command, req.Args...)
	docker := b.streamDocker
	execID, err := docker.execCreateWithConfig(ctx, containerName(req.SandboxRef), execCreateBody{
		AttachStdin: true, AttachStdout: true, AttachStderr: true,
		Cmd: command, WorkingDir: req.Cwd, Env: req.Env,
	})
	if err != nil {
		return nil, err
	}
	conn, err := docker.execStartStream(ctx, execID, false)
	if err != nil {
		return nil, errors.Join(err, b.stopStream(ctx, docker, req.SandboxRef, execID, 0))
	}
	defer conn.Close()
	stopHandshake := context.AfterFunc(ctx, func() { _ = conn.Close() })
	_ = conn.SetReadDeadline(time.Now().Add(5 * time.Second))
	group, handshakeErr := readStreamGroup(conn, gate)
	_ = conn.SetReadDeadline(time.Time{})
	stopHandshake()
	if handshakeErr != nil {
		return nil, errors.Join(handshakeErr, b.stopStream(ctx, docker, req.SandboxRef, execID, 0))
	}
	// Cancellation closes both protocol directions, then proves that the
	// container process stopped. Killing a host-side docker client is not proof.
	cleanupDone := make(chan error, 1)
	stopCleanup := context.AfterFunc(ctx, func() {
		_ = conn.Close()
		cleanupDone <- b.stopStream(ctx, docker, req.SandboxRef, execID, group)
	})
	defer func() {
		_ = conn.Close()
		var cleanupErr error
		if !stopCleanup() {
			cleanupErr = <-cleanupDone
		} else {
			cleanupErr = b.stopStream(ctx, docker, req.SandboxRef, execID, group)
		}
		if cleanupErr != nil {
			result = nil
			resultErr = errors.Join(resultErr, cleanupErr)
		}
	}()
	if _, err := io.WriteString(conn, gate+"\n"); err != nil {
		return nil, err
	}
	inputDone := make(chan error, 1)
	go func() {
		var inputErr error
		if input != nil {
			var n int64
			n, inputErr = io.Copy(conn, io.LimitReader(input, maxStreamBytes))
			if n == maxStreamBytes && inputErr == nil {
				var extra [1]byte
				if count, _ := io.ReadFull(input, extra[:]); count != 0 {
					inputErr = errors.New("sandbox stream input limit exceeded")
				}
			}
		}
		if inputErr == nil {
			if half, ok := conn.(interface{ CloseWrite() error }); ok {
				inputErr = half.CloseWrite()
			} else {
				inputErr = errors.New("docker stream cannot close stdin independently")
			}
		}
		if inputErr != nil {
			cancel()
		}
		inputDone <- inputErr
	}()
	// The caller owns the input reader and must close it on cancellation or
	// output completion. HTTP's request body satisfies that contract.
	defer func() {
		if input != nil {
			_ = input.Close()
		}
		_ = conn.Close()
		inputErr := <-inputDone
		if inputErr != nil && ctx.Err() == nil && resultErr == nil {
			result, resultErr = nil, inputErr
		}
	}()
	limit := req.MaxOutputBytes
	if limit == 0 {
		limit = maxStreamBytes
	}
	if err := readDockerStream(ctx, conn, limit, sink); err != nil {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		return nil, err
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	info, err := docker.execInspect(ctx, execID)
	if err != nil {
		return nil, fmt.Errorf("inspect sandbox stream exit: %w", err)
	}
	if info.Running {
		return nil, errors.New("sandbox stream ended without a proven exit")
	}
	return &ExecResult{ExitCode: info.ExitCode}, nil
}

// Docker Engine's non-TTY attach protocol uses an eight-byte stream header.
// A truncated/oversize frame is a protocol failure, never partial success.
func readDockerStream(ctx context.Context, stream io.Reader, limit int, sink ExecStreamSink) error {
	var header [8]byte
	buf := make([]byte, streamChunkBytes)
	total := 0
	for {
		_, err := io.ReadFull(stream, header[:])
		if err == io.EOF {
			return nil
		}
		if err != nil {
			return err
		}
		kind := "stdout"
		switch header[0] {
		case 1:
		case 2:
			kind = "stderr"
		default:
			return errors.New("invalid Docker output stream")
		}
		if header[1] != 0 || header[2] != 0 || header[3] != 0 {
			return errors.New("invalid Docker output header")
		}
		size := uint64(binary.BigEndian.Uint32(header[4:]))
		if size > uint64(limit-total) {
			return errors.New("sandbox stream output limit exceeded")
		}
		total += int(size)
		for size > 0 {
			if err := ctx.Err(); err != nil {
				return err
			}
			chunk := uint64(len(buf))
			if chunk > size {
				chunk = size
			}
			if _, err := io.ReadFull(stream, buf[:chunk]); err != nil {
				return err
			}
			if err := sink(ctx, kind, buf[:chunk]); err != nil {
				return err
			}
			size -= chunk
		}
	}
}

func readStreamGroup(stream io.Reader, gate string) (int, error) {
	var marker strings.Builder
	for marker.Len() <= 128 {
		var header [8]byte
		if _, err := io.ReadFull(stream, header[:]); err != nil {
			return 0, err
		}
		size := binary.BigEndian.Uint32(header[4:])
		if header[0] != 1 || header[1] != 0 || header[2] != 0 || header[3] != 0 ||
			size > uint32(128-marker.Len()) {
			return 0, errors.New("sandbox process group handshake is invalid")
		}
		buf := make([]byte, size)
		if _, err := io.ReadFull(stream, buf); err != nil {
			return 0, err
		}
		marker.Write(buf)
		if strings.HasSuffix(marker.String(), "\n") {
			token, number, ok := strings.Cut(strings.TrimSuffix(marker.String(), "\n"), ":")
			group, err := strconv.Atoi(number)
			if !ok || token != gate || err != nil || group <= 1 {
				return 0, errors.New("sandbox process group handshake is invalid")
			}
			return group, nil
		}
	}
	return 0, errors.New("sandbox process group handshake is too large")
}

func (b *OCICLIBBackend) stopStream(
	parent context.Context, docker *dockerClient, ref, execID string, group int,
) error {
	// Cleanup must finish after request cancellation; inherit values but keep
	// the original bounded shutdown budget.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(parent), streamStopWait)
	defer cancel()
	for {
		groupStopped := group == 0
		if group > 1 {
			// A successful probe requires the group to be gone, including
			// children that survived the original command's exit.
			_, stopErr := b.run(ctx, b.docker, "exec", containerName(ref), "sh", "-c",
				`kill -KILL -- -"$1" 2>/dev/null; ! kill -0 -- -"$1" 2>/dev/null`,
				"wbox-stop", strconv.Itoa(group))
			groupStopped = stopErr == nil
		}
		info, err := docker.execInspect(ctx, execID)
		if err == nil && !info.Running && groupStopped {
			return nil
		}
		select {
		case <-ctx.Done():
			return fmt.Errorf("%w: %s", ErrCleanupUnconfirmed, execID)
		case <-time.After(25 * time.Millisecond):
		}
	}
}

// ValidateStreamRequest bounds launch metadata before contacting Docker.
func ValidateStreamRequest(req ExecRequest) error {
	if strings.TrimSpace(req.SandboxRef) == "" || strings.TrimSpace(req.Command) == "" ||
		len(req.Stdin) != 0 || req.MaxOutputBytes < 0 || req.MaxOutputBytes > maxStreamBytes ||
		len(req.SandboxRef) > 256 || len(req.Command) > 4096 || len(req.Args) > 256 || len(req.Env) > 256 {
		return ErrPolicyRejected
	}
	cwd := path.Clean(req.Cwd)
	if req.Cwd != "" && cwd != "/workspace" && !strings.HasPrefix(cwd, "/workspace/") {
		return ErrPolicyRejected
	}
	for _, value := range append(append([]string{req.SandboxRef, req.Command, req.Cwd}, req.Args...), req.Env...) {
		if strings.ContainsRune(value, 0) || len(value) > 64*1024 {
			return ErrPolicyRejected
		}
	}
	return nil
}
