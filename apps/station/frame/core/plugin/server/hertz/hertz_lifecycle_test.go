package hertz

import (
	"context"
	"net"
	"net/http"
	"sync"
	"testing"
	"time"

	"github.com/cloudwego/hertz/pkg/app"
	"github.com/peers-labs/peers-touch/station/frame/core/option"
	"github.com/peers-labs/peers-touch/station/frame/core/server"
)

func startLifecycleServer(t *testing.T) (*Server, string) {
	t.Helper()
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	address := listener.Addr().String()
	if err := listener.Close(); err != nil {
		t.Fatal(err)
	}
	root := &option.Options{}
	root.Apply(option.WithRootCtx(context.Background()), server.WithAddress(address))
	s := NewServer()
	if err := s.Init(); err != nil {
		t.Fatal(err)
	}
	s.hertz.GET("/lifecycle", func(_ context.Context, c *app.RequestContext) {
		c.Status(http.StatusNoContent)
	})
	if err := s.Start(context.Background()); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if s.hertz.IsRunning() {
			_ = s.hertz.Close()
		}
	})
	client := &http.Client{
		Timeout: time.Second,
		Transport: &http.Transport{
			DisableKeepAlives: true,
		},
	}
	response, err := client.Get("http://" + address + "/lifecycle")
	if err != nil {
		t.Fatal(err)
	}
	response.Body.Close()
	if response.StatusCode != http.StatusNoContent {
		t.Fatalf("listener status = %d", response.StatusCode)
	}
	return s, address
}

func assertListenerReleased(t *testing.T, address string) {
	t.Helper()
	listener, err := net.Listen("tcp", address)
	if err != nil {
		t.Fatalf("listener was not released: %v", err)
	}
	listener.Close()
}

func TestHertzStopJoinsSuccessfulShutdownWithoutFalseTimeout(t *testing.T) {
	s, address := startLifecycleServer(t)
	start := time.Now()
	if err := s.Stop(context.Background()); err != nil {
		t.Fatalf("successful server shutdown returned %v after %s", err, time.Since(start))
	}
	if elapsed := time.Since(start); elapsed >= 4*time.Second {
		t.Fatalf("idle server shutdown waited %s", elapsed)
	}
	assertListenerReleased(t, address)
}

func TestHertzConcurrentStopDoesNotCloseListenerTwice(t *testing.T) {
	s, address := startLifecycleServer(t)
	const callers = 8
	results := make(chan error, callers)
	var group sync.WaitGroup
	for i := 0; i < callers; i++ {
		group.Add(1)
		go func() {
			defer group.Done()
			results <- s.Stop(context.Background())
		}()
	}
	group.Wait()
	close(results)
	for err := range results {
		if err != nil {
			t.Errorf("concurrent shutdown: %v", err)
		}
	}
	assertListenerReleased(t, address)
	if err := s.Start(context.Background()); err == nil {
		t.Fatal("stopped server restarted")
	}
	if err := s.Init(); err == nil {
		t.Fatal("stopped server reinitialized")
	}
}

func TestHertzStopBeforeInitIsSafe(t *testing.T) {
	s := &Server{}
	if err := s.Stop(context.Background()); err != nil {
		t.Fatal(err)
	}
	if err := s.Stop(context.Background()); err != nil {
		t.Fatal(err)
	}
}
