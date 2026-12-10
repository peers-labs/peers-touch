package pluginlark_test

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	transport "github.com/peers-labs/peers-touch/packages/sdk/go/pluginrpc"
	"github.com/peers-labs/peers-touch/station/app/infrastructure/pluginruntime"
	"github.com/peers-labs/peers-touch/station/app/subserver/channel/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/channel/pluginrpc"

	"google.golang.org/protobuf/encoding/protojson"
)

func TestTSPLauncherKeepsInitializationLogsOffProtocolPipe(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("the optional TSP package requires Linux")
	}
	directory := t.TempDir()
	launcher, err := os.ReadFile(filepath.Join("..", "..", "..", "cmd", "lark-channel-plugin", "tsp", "launch.sh"))
	if err != nil {
		t.Fatal(err)
	}
	entry := filepath.Join(directory, "lark-channel-plugin")
	if err := os.WriteFile(entry, launcher, 0755); err != nil {
		t.Fatal(err)
	}
	// Simulate a dependency writing before main has an opportunity to set up
	// its logger, then respond through the inherited protocol descriptor.
	backend := "#!/bin/sh\nprintf '%s\\n' '[Metrics(v3)] startup'\nprintf '%s\\n' '{\"jsonrpc\":\"2.0\",\"id\":1,\"result\":{\"ok\":true}}' >&3\n"
	if err := os.WriteFile(filepath.Join(directory, "lark-channel-plugin-tsp"), []byte(backend), 0755); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, entry)
	var diagnostics bytes.Buffer
	cmd.Stderr = &diagnostics
	protocol, err := cmd.Output()
	if err != nil {
		t.Fatal(err)
	}
	if !json.Valid(bytes.TrimSpace(protocol)) || !bytes.Contains(protocol, []byte(`"ok":true`)) {
		t.Fatalf("initialization output broke the protocol: %q", protocol)
	}
	if !strings.Contains(diagnostics.String(), "[Metrics(v3)] startup") {
		t.Fatal("startup diagnostics were lost")
	}
}

func TestSDKErrorLogsStayOffProtocolPipe(t *testing.T) {
	server := newFakeLarkServer(t, []byte{0xff, 0xff})
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, buildLarkPlugin(t))
	logPath := filepath.Join(t.TempDir(), "stderr.log")
	logFile, err := os.Create(logPath)
	if err != nil {
		t.Fatal(err)
	}
	defer logFile.Close()
	cmd.Stderr = logFile
	input, err := cmd.StdinPipe()
	if err != nil {
		t.Fatal(err)
	}
	output, err := cmd.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	var protocol bytes.Buffer
	peer := transport.NewPeer(io.TeeReader(output, &protocol), input, 4)
	served := make(chan struct{})
	go func() {
		defer close(served)
		_ = peer.Serve(ctx)
	}()
	t.Cleanup(func() {
		cancel()
		_ = cmd.Process.Kill()
		_ = cmd.Wait()
		<-served
	})
	if _, err := peer.Call(ctx, transport.MethodInitialize, &transport.InitializeParams{ProtocolMin: 4, ProtocolMax: 4}); err != nil {
		t.Fatal(err)
	}
	if _, err := peer.Call(ctx, pluginrpc.MethodSetupConnectionOpen, &model.OpenChannelSetupConnectionRequest{
		ConnectionId: "logging",
		Credential: &model.CredentialResponse{
			AppId: "cli_logging", AppSecret: "test-only",
			Authentication: model.ChannelAppAuthentication_CHANNEL_APP_AUTHENTICATION_APP_SECRET,
		},
		Domain: server.baseURL(),
	}); err != nil {
		t.Fatal(err)
	}
	// A malformed real WS frame reaches the official SDK's error logger.
	waitFor(t, 2*time.Second, func() bool {
		data, _ := os.ReadFile(logPath)
		return strings.Contains(string(data), "websocket message decode failed")
	})
	if _, err := peer.Call(ctx, pluginrpc.MethodSetupConnectionClose, &model.CloseChannelSetupConnectionRequest{ConnectionId: "logging"}); err != nil {
		t.Fatal(err)
	}
	if _, err := peer.Call(ctx, transport.MethodHealth, nil); err != nil {
		t.Fatal(err)
	}
	if _, err := peer.Call(ctx, transport.MethodShutdown, nil); err != nil {
		t.Fatal(err)
	}
	if err := cmd.Wait(); err != nil {
		t.Fatal(err)
	}
	<-served
	for _, line := range strings.Split(strings.TrimSpace(protocol.String()), "\n") {
		if !json.Valid([]byte(line)) {
			t.Fatalf("SDK diagnostics entered protocol stdout: %q", line)
		}
	}
}

func TestAuthenticationRunsInsidePackagedPlugin(t *testing.T) {
	for _, key := range []string{"PT_CHANNEL_LARK_PSM", "PT_CHANNEL_LARK_TSP_ENV", "PT_CHANNEL_LARK_TSP_RUNTIME"} {
		t.Setenv(key, "")
	}
	server := newFakeLarkServer(t, nil)
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	state, err := pluginruntime.Start(ctx, pluginruntime.ProcessConfig{ExecPath: buildLarkPlugin(t)})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = state.Stop(context.Background()) })
	if state.Info().Protocol != 4 {
		t.Fatal("packaged authentication protocol was not negotiated")
	}
	credential := &model.CredentialResponse{
		AppId: "cli_auth_binary", AppSecret: "secret",
		Authentication: model.ChannelAppAuthentication_CHANNEL_APP_AUTHENTICATION_APP_SECRET,
	}
	raw, err := state.Call(ctx, pluginrpc.MethodValidateApplication, &model.ValidateChannelAppRequest{
		ProviderAppId: credential.AppId, AppSecret: credential.AppSecret, Authentication: credential.Authentication,
		Domain: server.baseURL(),
	})
	if err != nil {
		t.Fatal(err)
	}
	var check model.ValidateChannelAppResponse
	if err := protojson.Unmarshal(raw, &check); err != nil || !check.Valid || check.BotOpenId != "ou_plugin" || check.AvatarUrl != "https://cdn.example/plugin-bot.png" {
		t.Fatalf("plugin did not validate API and WS: %+v %v", check, err)
	}
	if _, err := state.Call(ctx, pluginrpc.MethodResolveAuthentication, &model.ResolveChannelAuthenticationRequest{
		Authentication:    model.ChannelAppAuthentication_CHANNEL_APP_AUTHENTICATION_CLIENT_ASSERTION,
		ConfigurationOnly: true,
	}); err == nil {
		t.Fatal("public plugin reported an unavailable TSP identity as configured")
	}
	request := &model.OpenChannelSetupConnectionRequest{ConnectionId: "setup", Credential: credential, Domain: server.baseURL()}
	if _, err := state.Call(ctx, pluginrpc.MethodSetupConnectionOpen, request); err != nil {
		t.Fatal(err)
	}
	if _, err := state.Call(ctx, pluginrpc.MethodSetupConnectionOpen, request); err == nil {
		t.Fatal("duplicate temporary connection accepted")
	}
	if _, err := state.Call(ctx, pluginrpc.MethodSetupConnectionClose, &model.CloseChannelSetupConnectionRequest{ConnectionId: "setup"}); err != nil {
		t.Fatal(err)
	}
	// Closing joins SDK workers and permits reuse of the same setup identity.
	if _, err := state.Call(ctx, pluginrpc.MethodSetupConnectionOpen, request); err != nil {
		t.Fatal(err)
	}
	if _, err := state.Call(ctx, pluginrpc.MethodSetupConnectionClose, &model.CloseChannelSetupConnectionRequest{ConnectionId: "setup"}); err != nil {
		t.Fatal(err)
	}
}
