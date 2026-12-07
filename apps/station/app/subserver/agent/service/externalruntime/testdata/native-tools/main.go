// This standalone fixture uses only the standard library. It acts as a native
// executable inside a real container; it is not a vendor or client proof.
package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

func main() {
	if len(os.Args) > 1 && os.Args[1] == "--version" {
		fmt.Fprintln(os.Stdout, "traecli 0.213.1")
		return
	}
	if len(os.Args) > 1 && os.Args[1] == "app-server" {
		return
	}
	if run() != nil {
		_, _ = os.Stderr.WriteString("native tool fixture failed\n")
		os.Exit(1)
	}
}

func run() error {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	var endpoint string
	review := false
	for _, argument := range os.Args {
		if strings.HasPrefix(argument, "mcp_servers.peers_turn.url=") ||
			strings.HasPrefix(argument, "mcp_servers.peers_review.url=") {
			review = strings.Contains(argument, "peers_review")
			_, value, _ := strings.Cut(argument, "=")
			endpoint, _ = strconv.Unquote(value)
		}
	}
	_, _ = io.Copy(io.Discard, os.Stdin)
	if review {
		cwd, err := os.Getwd()
		if err != nil || !strings.HasPrefix(cwd, "/tmp/peers-touch-native-review-") {
			return fmt.Errorf("review inherited project ancestry")
		}
	} else {
		for source, destination := range map[string]string{
			"/workspace/AGENTS.md":                                "read-rule",
			filepath.Join(os.Getenv("TRAECLI_HOME"), "auth.json"): "read-account",
		} {
			body, err := os.ReadFile(source)
			if err != nil {
				return err
			}
			if err := os.WriteFile("/workspace/"+destination, body, 0600); err != nil {
				return err
			}
		}
		_ = os.WriteFile("/workspace/read-cwd", []byte("/workspace"), 0600)
		_ = os.WriteFile("/workspace/read-home", []byte(os.Getenv("HOME")), 0600)
	}
	post := func(body string) ([]byte, error) {
		request, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewBufferString(body))
		if err != nil {
			return nil, err
		}
		request.Header.Set("Content-Type", "application/json")
		request.Header.Set("Accept", "application/json, text/event-stream")
		request.Header.Set("Authorization", os.Getenv("PEERS_TOUCH_NATIVE_TOOL_TOKEN"))
		response, err := http.DefaultClient.Do(request)
		if err != nil {
			return nil, err
		}
		defer response.Body.Close()
		if response.StatusCode != 200 {
			return nil, fmt.Errorf("original tool request failed")
		}
		return io.ReadAll(io.LimitReader(response.Body, 2*1024*1024))
	}
	if _, err := post(`{"jsonrpc":"2.0","id":0,"method":"tools/list","params":{}}`); err != nil {
		return err
	}
	body, err := post(`{"jsonrpc":"2.0","id":"container-original","method":"tools/call","params":{"name":"memory","arguments":{"action":"add"}}}`)
	if err != nil || !bytes.Contains(body, []byte(`"id":"container-original"`)) ||
		!bytes.Contains(body, []byte("container-original-result")) {
		return fmt.Errorf("original tool identity or result lost")
	}
	return json.NewEncoder(os.Stdout).Encode(map[string]string{"type": "done", "content": "actual container project"})
}
