package larkauth

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	larkcore "github.com/larksuite/oapi-sdk-go/v3/core"
)

// CheckStationIdentityConfiguration checks deployment settings and executable
// presence only. It does not obtain a token or check a concrete app's binding.
func CheckStationIdentityConfiguration() error {
	_, _, err := NewStationProvider()(context.Background(), "")
	return err
}

// NewStationProvider resolves the optional official TSP adapter on demand.
// Secret installations do not load the private SDK or need a runtime identity.
// The adapter is a child command of this request, not an independently running
// service. Assertion values travel on its pipes and are never command arguments.
func NewStationProvider() ProviderForApp {
	return func(_ context.Context, _ string) (larkcore.ClientAssertionProvider, string, error) {
		path := strings.TrimSpace(os.Getenv("PT_CHANNEL_LARK_ASSERTION_PROVIDER"))
		psm := strings.TrimSpace(os.Getenv("PT_CHANNEL_LARK_PSM"))
		region := strings.TrimSpace(os.Getenv("PT_CHANNEL_LARK_TSP_ENV"))
		runtime := strings.TrimSpace(os.Getenv("PT_CHANNEL_LARK_TSP_RUNTIME"))
		if path == "" || psm == "" || region == "" || runtime == "" {
			return nil, "", fmt.Errorf("Client Assertion requires Station settings PT_CHANNEL_LARK_ASSERTION_PROVIDER, PT_CHANNEL_LARK_PSM, PT_CHANNEL_LARK_TSP_ENV and PT_CHANNEL_LARK_TSP_RUNTIME; bind this App ID to the PSM in TSP and configure the deployment runtime identity")
		}
		if !filepath.IsAbs(path) {
			return nil, "", fmt.Errorf("PT_CHANNEL_LARK_ASSERTION_PROVIDER must be an absolute executable path")
		}
		info, err := os.Stat(path)
		if err != nil || info.IsDir() || info.Mode()&0111 == 0 {
			return nil, "", fmt.Errorf("Station's Client Assertion provider executable is unavailable")
		}
		return TokenProviderFunc(func(ctx context.Context, aud string) (*larkcore.Token, error) {
			ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
			defer cancel()
			input, _ := json.Marshal(map[string]string{
				"audience": aud, "psm": psm, "environment": region, "runtime": runtime,
			})
			command := exec.CommandContext(ctx, path)
			command.Stdin = bytes.NewReader(input)
			// SDK diagnostics can contain identity material. Do not relay them
			// into binding state, public errors or Station logs.
			output, err := command.Output()
			if err != nil {
				return nil, fmt.Errorf("Station could not obtain Client Assertion; check the App ID / PSM binding in TSP and the deployment runtime identity")
			}
			var token larkcore.Token
			if len(output) > 64<<10 || json.Unmarshal(output, &token) != nil || token.Value == "" {
				return nil, fmt.Errorf("Station's Client Assertion provider returned an invalid token")
			}
			return &token, nil
		}), psm, nil
	}
}
