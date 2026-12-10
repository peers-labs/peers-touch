//go:build !windows

package cli

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
)

// The real native child connects only to the location-local URL passed by the
// launcher. It cannot know or call the original Station listener directly.
func TestNativeLocationToolChild(t *testing.T) {
	if os.Getenv("PT_NATIVE_TOOL_CHILD") != "1" {
		return
	}
	for _, argument := range os.Args {
		if argument == "--version" {
			fmt.Fprintln(os.Stdout, "traecli 0.213.1")
			os.Exit(0)
		}
		if argument == "app-server" {
			os.Exit(0)
		}
	}
	var endpoint string
	for _, argument := range os.Args {
		if strings.HasPrefix(argument, "mcp_servers.peers_turn.url=") ||
			strings.HasPrefix(argument, "mcp_servers.peers_review.url=") {
			_, value, _ := strings.Cut(argument, "=")
			endpoint, _ = strconv.Unquote(value)
		}
	}
	_, _ = io.Copy(io.Discard, os.Stdin)
	cwd, err := os.Getwd()
	if err != nil || endpoint == os.Getenv("PT_ORIGINAL_MCP_URL") {
		os.Exit(5)
	}
	if os.Getenv("PT_NATIVE_REVIEW_ISOLATED") == "1" {
		relative, err := filepath.Rel(os.Getenv("PT_EXPECTED_NATIVE_CWD"), cwd)
		if err != nil || filepath.IsLocal(relative) {
			os.Exit(6)
		}
	} else if cwd != os.Getenv("PT_EXPECTED_NATIVE_CWD") {
		os.Exit(5)
	}
	tools := &NativeTools{URL: endpoint, Token: strings.TrimPrefix(os.Getenv(NativeToolTokenEnv), "Bearer ")}
	if status, _, err := nativeTestPost(context.Background(), tools,
		`{"jsonrpc":"2.0","id":0,"method":"tools/list","params":{}}`); err != nil || status != http.StatusOK {
		os.Exit(2)
	}
	for _, id := range []string{"original-first", "original-second"} {
		status, body, err := nativeTestPost(context.Background(), tools,
			`{"jsonrpc":"2.0","id":"`+id+`","method":"tools/call","params":{"name":"memory","arguments":{"action":"add"}}}`)
		var response struct {
			ID     string `json:"id"`
			Result struct {
				IsError bool `json:"isError"`
				Content []struct {
					Text string `json:"text"`
				} `json:"content"`
			} `json:"result"`
		}
		if status != http.StatusOK || err != nil || json.Unmarshal(body, &response) != nil ||
			response.ID != id || len(response.Result.Content) != 1 ||
			response.Result.Content[0].Text != "original-result:"+id {
			os.Exit(3)
		}
		expectedError := os.Getenv("PT_NATIVE_TOOL_REFUSAL") == "1" && id == "original-first"
		if response.Result.IsError != expectedError {
			os.Exit(4)
		}
	}
	fmt.Fprintln(os.Stdout, `{"type":"done","content":"actual native pipe tools"}`)
	os.Exit(0)
}

func TestNativeLocationToolPipeRunsOriginalOwnerForForegroundAndReview(t *testing.T) {
	binary, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	for _, review := range []bool{false, true} {
		t.Run(map[bool]string{false: "foreground-refusal", true: "review"}[review], func(t *testing.T) {
			var calls atomic.Int32
			dispatch := func(_ context.Context, id, name string, arguments json.RawMessage) (*domain.ToolResult, error) {
				calls.Add(1)
				if name != "memory" || string(arguments) != `{"action":"add"}` ||
					(id != "string:original-first" && id != "string:original-second") {
					return nil, errors.New("original wire identity changed")
				}
				return &domain.ToolResult{Content: "original-result:" + strings.TrimPrefix(id, "string:"),
					IsError: !review && id == "string:original-first"}, nil
			}
			start := StartNativeTaskTools
			if review {
				start = StartNativeTools
			}
			tools, err := start(context.Background(), nativeTestDefinitions(), 2, dispatch)
			if err != nil {
				t.Fatal(err)
			}
			defer tools.Close(context.Background())
			project, bin := t.TempDir(), t.TempDir()
			// Quote the known test-binary path for a shell wrapper only. All
			// native transport configuration still enters structured argv.
			script := "#!/bin/sh\nexec '" + strings.ReplaceAll(binary, "'", "'\\''") +
				"' -test.run=^TestNativeLocationToolChild$ -- \"$@\"\n"
			if err := os.WriteFile(filepath.Join(bin, "traecli"), []byte(script), 0700); err != nil {
				t.Fatal(err)
			}
			request := nativeLocationTestRequest()
			request.Task.Command = []string{"traecli"}
			request.Task.Model = "selected-native-model"
			// Race-instrumented child processes also wait at exit. Include
			// version validation, task and exact daemon stop in this bound.
			request.Task.Timeout = 10 * time.Second
			request.Task.Environment = map[string]string{"PT_NATIVE_TOOL_CHILD": "1"}
			request.Task.Environment["PT_EXPECTED_NATIVE_CWD"] = project
			request.Task.Environment["PT_ORIGINAL_MCP_URL"] = tools.URL
			if review {
				request.Task.Environment["PT_NATIVE_REVIEW_ISOLATED"] = "1"
				request.Task.Review = &NativeReviewConfig{URL: tools.URL, Token: tools.Token, MaxToolCalls: 2}
			} else {
				request.Task.Environment["PT_NATIVE_TOOL_REFUSAL"] = "1"
				request.Task.Tools = &NativeToolConfig{URL: tools.URL, Token: tools.Token, Names: []string{"memory"}, MaxToolCalls: 2}
			}
			var output strings.Builder
			transport := locationTestTransport(project, locationTestInstaller{bin: bin})
			if helper := os.Getenv("PT_NATIVE_LOCATION_HELPER"); helper != "" {
				transport = nativeLocationHelperTransport(helper, project, bin)
			}
			err = RunNativeLocation(context.Background(), request, transport,
				func(_ context.Context, reader io.Reader) error { _, err := io.Copy(&output, reader); return err }, nil)
			if err != nil || calls.Load() != 2 || !strings.Contains(output.String(), "actual native pipe tools") {
				t.Fatalf("original tools did not return to the real child: calls=%d err=%v output=%q", calls.Load(), err, output.String())
			}
			if err := tools.Close(context.Background()); err != nil {
				t.Fatal("original tool owner did not join", err)
			}
		})
	}
}

func TestNativeLocationToolPipeKeepsCancellationAndRejectsForeignAuth(t *testing.T) {
	entered, exited := make(chan struct{}), make(chan struct{})
	tools, err := StartNativeTaskTools(context.Background(), nativeTestDefinitions(), 1,
		func(ctx context.Context, id, _ string, _ json.RawMessage) (*domain.ToolResult, error) {
			if id != "string:cancel-original" {
				return nil, errors.New("cancellation wire ID changed")
			}
			close(entered)
			<-ctx.Done()
			close(exited)
			return nil, ctx.Err()
		})
	if err != nil {
		t.Fatal(err)
	}
	defer tools.Close(context.Background())
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	toHost, fromClient := io.Pipe()
	fromHost, toClient := io.Pipe()
	defer toHost.Close()
	defer fromClient.Close()
	defer fromHost.Close()
	defer toClient.Close()
	replyWriter := &nativeLocationWriter{out: fromClient}
	replies := make(chan NativeLocationFrame, 2)
	task := &NativeTaskRequest{Tools: &NativeToolConfig{URL: tools.URL, Token: tools.Token}}
	forwarder, err := newNativeLocationToolForwarder(ctx, task, replies)
	if err != nil {
		t.Fatal(err)
	}
	defer forwarder.close()
	proxy, err := startNativeLocationToolProxy(ctx, task, &nativeLocationWriter{out: toClient})
	if err != nil {
		t.Fatal(err)
	}
	defer proxy.close()
	close(proxy.ready)
	readDone := make(chan struct{})
	go func() {
		defer close(readDone)
		scanner := nativeLocationScanner(fromHost)
		for scanner.Scan() {
			var frame NativeLocationFrame
			if decodeNativeLocation(scanner.Bytes(), &frame) != nil || forwarder.accept(context.Background(), frame) != nil {
				cancel()
				return
			}
		}
	}()
	replyDone := make(chan struct{})
	go func() {
		defer close(replyDone)
		for {
			select {
			case reply := <-replies:
				forwarder.replied(reply.Tool.ID)
				if replyWriter.send(reply) != nil {
					return
				}
			case <-ctx.Done():
				return
			}
		}
	}()
	hostDone := make(chan struct{})
	go func() {
		defer close(hostDone)
		scanner := nativeLocationScanner(toHost)
		for scanner.Scan() {
			var frame NativeLocationFrame
			if decodeNativeLocation(scanner.Bytes(), &frame) != nil || proxy.accept(frame.Tool) != nil {
				cancel()
				return
			}
		}
	}()
	local := &NativeTools{URL: task.Tools.URL, Token: tools.Token}
	foreign := &NativeTools{URL: task.Tools.URL, Token: "foreign"}
	if status, _, err := nativeTestPost(ctx, foreign, `{"jsonrpc":"2.0","id":0,"method":"tools/list"}`); err != nil || status != 401 {
		t.Fatalf("foreign auth entered original owner: %d %v", status, err)
	}
	if status, _, err := nativeTestPost(ctx, local, `{"jsonrpc":"2.0","id":0,"method":"tools/list"}`); err != nil || status != 200 {
		t.Fatal(status, err)
	}
	callDone := make(chan struct{})
	go func() {
		defer close(callDone)
		_, _, _ = nativeTestPost(ctx, local,
			`{"jsonrpc":"2.0","id":"cancel-original","method":"tools/call","params":{"name":"memory","arguments":{}}}`)
	}()
	select {
	case <-entered:
	case <-ctx.Done():
		t.Fatal("original tool did not start")
	}
	_, _, _ = nativeTestPost(ctx, local,
		`{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":"cancel-original"}}`)
	select {
	case <-exited:
	case <-ctx.Done():
		t.Fatal("native cancellation did not reach original request")
	}
	<-callDone
	cancel()
	_ = fromHost.Close()
	_ = toHost.Close()
	<-readDone
	<-hostDone
	<-replyDone
}

func TestNativeLocationToolPipeRejectsForeignEndpointAndBounds(t *testing.T) {
	for _, endpoint := range []string{"http://example.com:80/mcp", "http://127.0.0.1:80/foreign",
		"http://127.0.0.1:80/mcp?redirect=1", "https://127.0.0.1:80/mcp"} {
		if _, err := newNativeLocationToolForwarder(context.Background(),
			&NativeTaskRequest{Tools: &NativeToolConfig{URL: endpoint, Token: "private"}},
			make(chan NativeLocationFrame, 2)); err == nil {
			t.Fatal("foreign endpoint was admitted")
		}
	}
	for _, exchange := range []*NativeLocationToolExchange{
		{ID: 1, Body: make([]byte, maxOutputBytes+1)},
		{ID: nativeLocationToolExchanges + 1},
		{ID: 1, Headers: map[string]string{"Authorization": "foreign"}},
	} {
		if validateNativeLocationTool(exchange, false) == nil {
			t.Fatal("unbounded or foreign request was admitted")
		}
	}
}
