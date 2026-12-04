// Package pluginlark owns Lark connection generations and message adaptation.
// The official SDK owns authentication, bootstrap, retries, ping and frames.
package pluginlark

import (
	"context"
	"errors"
	"net/http"
	"sync"

	larkcore "github.com/larksuite/oapi-sdk-go/v3/core"
	"github.com/larksuite/oapi-sdk-go/v3/event/dispatcher"
	larkws "github.com/larksuite/oapi-sdk-go/v3/ws"
)

type ConnectionState int

const (
	StateStopped ConnectionState = iota
	StateConnecting
	StateConnected
	StateReconnecting
	StateUnauthorized
	StateFailed
)

func (s ConnectionState) protoName() string {
	return [...]string{"stopped", "connecting", "connected", "reconnecting", "unauthorized", "failed"}[s]
}

type TerminalError struct{ Err error }

func (e *TerminalError) Error() string { return e.Err.Error() }
func (e *TerminalError) Unwrap() error { return e.Err }

type StateObserver func(ConnectionState, string)

type WSConfig struct {
	AppID      string
	AppSecret  string
	BaseURL    string
	Provider   larkcore.ClientAssertionProvider
	Dispatcher *dispatcher.EventDispatcher
	OnState    StateObserver
	HTTPClient *http.Client
}

type wsClient struct {
	client *larkws.Client
	cfg    WSConfig
	ctx    context.Context
	cancel context.CancelFunc
	done   chan struct{}
	once   sync.Once
}

func newWSClient(cfg WSConfig) *wsClient {
	ctx, cancel := context.WithCancel(context.Background())
	c := &wsClient{cfg: cfg, ctx: ctx, cancel: cancel, done: make(chan struct{})}
	handler := cfg.Dispatcher
	if handler == nil {
		handler = dispatcher.NewEventDispatcher("", "")
	}
	options := []larkws.ClientOption{
		larkws.WithEventHandler(handler),
		larkws.WithLogLevel(larkcore.LogLevelError),
		larkws.WithOnReady(func() { c.notify(StateConnected, "") }),
		larkws.WithOnReconnecting(func() { c.notify(StateReconnecting, "") }),
		larkws.WithOnReconnected(func() { c.notify(StateConnected, "") }),
	}
	if cfg.BaseURL != "" {
		options = append(options, larkws.WithDomain(cfg.BaseURL))
	}
	if cfg.HTTPClient != nil {
		options = append(options, larkws.WithHttpClient(cfg.HTTPClient))
	}
	if cfg.Provider != nil {
		options = append(options, larkws.WithClientAssertionProvider(cfg.Provider))
	}
	c.client = larkws.NewClient(cfg.AppID, cfg.AppSecret, options...)
	return c
}

func (c *wsClient) notify(state ConnectionState, reason string) {
	if c.cfg.OnState != nil {
		c.cfg.OnState(state, reason)
	}
}

func (c *wsClient) Run(parent context.Context) error {
	defer c.once.Do(func() { close(c.done) })
	defer c.cancel()
	stop := context.AfterFunc(parent, c.cancel)
	defer stop()
	c.notify(StateConnecting, "")
	err := c.client.Start(c.ctx)
	if c.ctx.Err() != nil {
		c.notify(StateStopped, "")
		return c.ctx.Err()
	}
	if err != nil {
		var clientError *larkws.ClientError
		if errors.As(err, &clientError) {
			c.notify(StateUnauthorized, "Lark rejected the selected application authentication or long-connection configuration.")
			return &TerminalError{Err: err}
		}
		c.notify(StateFailed, "Lark connection failed. Check network and application configuration.")
	}
	return err
}

func (c *wsClient) Stop() {
	c.cancel()
	c.client.Close()
	<-c.done
}
