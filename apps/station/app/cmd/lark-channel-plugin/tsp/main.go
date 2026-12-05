// This optional plugin build embeds the official private SDK. It runs the same
// backend and protocol as the public plugin, with no separate token command.
package main

import (
	"context"
	"fmt"
	"os"
	"strings"
	"sync"

	"code.byted.org/security/tsp-creds-provider-go/provider"
	larkcore "github.com/larksuite/oapi-sdk-go/v3/core"
	"github.com/peers-labs/peers-touch/station/app/subserver/channel/pluginlark/entry"
)

func main() {
	protocol := os.NewFile(3, "channel-rpc")
	defer protocol.Close()
	credentials := &tspIdentity{}
	entry.Run(credentials.ForApp, protocol, credentials.Close)
}

type tspIdentity struct {
	mu       sync.Mutex
	provider *provider.LarkCredentialsProvider
}

func (p *tspIdentity) ForApp(_ context.Context, _ string) (larkcore.ClientAssertionProvider, string, error) {
	psm, environment, runtime := settings()
	if psm == "" || environment == "" || runtime == "" {
		return nil, "", fmt.Errorf("configure the Lark plugin settings PT_CHANNEL_LARK_PSM, PT_CHANNEL_LARK_TSP_ENV and PT_CHANNEL_LARK_TSP_RUNTIME; bind the app to that service in TSP and configure its runtime identity")
	}
	// Include environment and runtime so moving a deployment cannot silently
	// reuse an identity accepted in a different trust domain.
	return p, strings.Join([]string{psm, environment, runtime}, "/"), nil
}

func settings() (string, string, string) {
	return strings.TrimSpace(os.Getenv("PT_CHANNEL_LARK_PSM")),
		strings.TrimSpace(os.Getenv("PT_CHANNEL_LARK_TSP_ENV")),
		strings.TrimSpace(os.Getenv("PT_CHANNEL_LARK_TSP_RUNTIME"))
}

func (p *tspIdentity) RetrieveToken(ctx context.Context, audience string) (*larkcore.Token, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if p.provider == nil {
		psm, environment, runtime := settings()
		credentials, err := provider.NewLarkCredentialsProvider(environment, runtime, psm)
		if err != nil {
			return nil, fmt.Errorf("Lark plugin runtime identity is unavailable; check TSP environment and service binding")
		}
		p.provider = credentials
	}
	token, err := p.provider.RetrieveToken(ctx, audience)
	if err != nil || token == nil || token.Value == "" {
		return nil, fmt.Errorf("Lark plugin could not obtain Client Assertion; check TSP service binding and runtime identity")
	}
	return token, nil
}

func (p *tspIdentity) Close() {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.provider != nil {
		_ = p.provider.Close()
		p.provider = nil
	}
}
