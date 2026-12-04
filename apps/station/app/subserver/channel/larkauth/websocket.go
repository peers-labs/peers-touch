package larkauth

import (
	"context"
	"sync"

	larkcore "github.com/larksuite/oapi-sdk-go/v3/core"
	"github.com/larksuite/oapi-sdk-go/v3/event/dispatcher"
	larkws "github.com/larksuite/oapi-sdk-go/v3/ws"
)

// EstablishWS returns only after the platform has accepted a real connection.
// Cleanup joins all SDK workers, including during cancellation and failure.
func EstablishWS(parent context.Context, credential Credential, domain string) (func(), error) {
	ctx, cancel := context.WithCancel(parent)
	ready := make(chan struct{})
	done := make(chan error, 1)
	var once sync.Once
	options := []larkws.ClientOption{
		larkws.WithEventHandler(dispatcher.NewEventDispatcher("", "")),
		larkws.WithLogLevel(larkcore.LogLevelError),
		larkws.WithAutoReconnect(false),
		larkws.WithOnReady(func() { once.Do(func() { close(ready) }) }),
	}
	if domain != "" {
		options = append(options, larkws.WithDomain(domain))
	}
	if credential.Provider != nil {
		options = append(options, larkws.WithClientAssertionProvider(credential.Provider))
	}
	client := larkws.NewClient(credential.AppID, credential.AppSecret, options...)
	go func() { done <- client.Start(ctx) }()
	var closeOnce sync.Once
	cleanup := func() {
		closeOnce.Do(func() {
			cancel()
			client.Close()
			<-done
		})
	}
	select {
	case <-ready:
		return cleanup, nil
	case err := <-done:
		cancel()
		if err == nil {
			err = context.Canceled
		}
		return nil, err
	case <-ctx.Done():
		cleanup()
		return nil, ctx.Err()
	}
}
