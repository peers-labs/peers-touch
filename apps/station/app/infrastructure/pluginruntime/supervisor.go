// Package pluginruntime owns Station's shared external-plugin process lifecycle.
package pluginruntime

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os/exec"
	"sync"
	"time"

	"github.com/peers-labs/peers-touch/packages/sdk/go/pluginrpc"
)

type ProcessConfig struct {
	ExecPath         string
	Args             []string
	HandshakeTimeout time.Duration
	StopGrace        time.Duration
	// Env replaces the inherited process environment when non-nil.
	Env []string
	Dir string
	// HostHandlers are registered on the peer before Serve starts, so a
	// reverse call the plugin may issue during initialize (PPL-D11
	// plugin.enroll) is structurally routable without a -32601 race.
	HostHandlers map[string]HostMethodHandler
}

type HostMethodHandler = pluginrpc.RequestHandler

type State struct {
	cfg     ProcessConfig
	cmd     *exec.Cmd
	stdin   io.WriteCloser
	stdout  io.ReadCloser
	peer    *pluginrpc.Peer
	exited  chan struct{}
	mu      sync.Mutex
	exitErr error
	info    pluginrpc.InitializeResult

	// lifetime is the State-owned process context. It detaches cancellation
	// from the probe/request that started the plugin so a long-lived managed
	// process is not killed when that caller returns; Stop cancels it after
	// the process has been reaped.
	lifetime       context.Context
	cancelLifetime context.CancelFunc
}

var (
	ErrNotRunning = errors.New("plugin process is not running")
	ErrHandshake  = errors.New("plugin handshake failed")
)

func Start(parent context.Context, cfg ProcessConfig) (*State, error) {
	if err := parent.Err(); err != nil {
		return nil, err
	}
	if cfg.HandshakeTimeout <= 0 {
		cfg.HandshakeTimeout = 10 * time.Second
	}
	if cfg.StopGrace <= 0 {
		cfg.StopGrace = 5 * time.Second
	}
	// The process outlives the initiating probe/request. Inherit values but
	// detach request cancellation; the State cancels this lifetime on Stop.
	lifetime, cancelLifetime := context.WithCancel(context.WithoutCancel(parent))
	cmd := exec.CommandContext(lifetime, cfg.ExecPath, cfg.Args...)
	cmd.Env, cmd.Dir = cfg.Env, cfg.Dir
	configureProcessGroup(cmd)
	stdin, err := cmd.StdinPipe()
	if err != nil {
		cancelLifetime()
		return nil, err
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		cancelLifetime()
		_ = stdin.Close()
		return nil, err
	}
	if err := cmd.Start(); err != nil {
		cancelLifetime()
		_ = stdin.Close()
		_ = stdout.Close()
		return nil, err
	}
	s := &State{cfg: cfg, cmd: cmd, stdin: stdin, stdout: stdout, exited: make(chan struct{}),
		lifetime: lifetime, cancelLifetime: cancelLifetime}
	s.peer = pluginrpc.NewPeer(stdout, stdin, 8)
	for method, handler := range cfg.HostHandlers {
		if handler != nil {
			s.peer.Handle(method, handler)
		}
	}
	go func() {
		_ = s.peer.Serve(context.Background())
		_ = s.kill()
	}()
	go func() {
		err := cmd.Wait()
		_ = stdin.Close()
		_ = stdout.Close()
		s.mu.Lock()
		s.exitErr = err
		s.mu.Unlock()
		close(s.exited)
	}()
	ctx, cancel := context.WithTimeout(parent, cfg.HandshakeTimeout)
	defer cancel()
	raw, err := s.Call(ctx, pluginrpc.MethodInitialize, pluginrpc.InitializeParams{
		ProtocolMin: pluginrpc.ProtocolMin, ProtocolMax: pluginrpc.ProtocolMax, HostName: "peers-touch-station",
	})
	if err == nil {
		err = json.Unmarshal(raw, &s.info)
	}
	if err == nil && (s.info.Protocol < pluginrpc.ProtocolMin || s.info.Protocol > pluginrpc.ProtocolMax) {
		err = fmt.Errorf("unsupported plugin protocol %d", s.info.Protocol)
	}
	if err != nil {
		_ = s.kill()
		<-s.exited
		s.cancelLifetime()
		// Remote error messages are not trusted diagnostics or credential-safe.
		return nil, ErrHandshake
	}
	return s, nil
}

func (s *State) Info() pluginrpc.InitializeResult                  { return s.info }
func (s *State) OnMethod(method string, handler HostMethodHandler) { s.peer.Handle(method, handler) }
func (s *State) InvalidFrames() int64                              { return s.peer.InvalidFrames() }
func (s *State) Exited() <-chan struct{}                           { return s.exited }
func (s *State) ExitError() error {
	<-s.exited
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.exitErr
}
func (s *State) Call(ctx context.Context, method string, params any) (json.RawMessage, error) {
	select {
	case <-s.exited:
		return nil, ErrNotRunning
	default:
	}
	return s.peer.Call(ctx, method, params)
}
func (s *State) Health(ctx context.Context) (pluginrpc.HealthResult, error) {
	raw, err := s.Call(ctx, pluginrpc.MethodHealth, struct{}{})
	var result pluginrpc.HealthResult
	if err == nil {
		err = json.Unmarshal(raw, &result)
	}
	return result, err
}
func (s *State) Stop(ctx context.Context) error {
	defer s.cancelLifetime()
	select {
	case <-s.exited:
		return nil
	default:
	}
	// Shutdown keeps a bounded independent budget even when the caller's
	// context is already canceled; inherit values for diagnostics.
	stopCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), s.cfg.StopGrace)
	defer cancel()
	_, _ = s.Call(stopCtx, pluginrpc.MethodShutdown, struct{}{})
	_ = s.stdin.Close()
	select {
	case <-s.exited:
	case <-stopCtx.Done():
		_ = s.kill()
		<-s.exited
	}
	return nil
}
