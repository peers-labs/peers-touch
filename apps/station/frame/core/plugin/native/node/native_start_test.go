package native

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/frame/core/node"
	"github.com/peers-labs/peers-touch/station/frame/core/option"
	"github.com/peers-labs/peers-touch/station/frame/core/registry"
	"github.com/peers-labs/peers-touch/station/frame/core/server"
)

type startupServerFixture struct {
	server.Server
	opts *server.Options
	http *httptest.Server
}

func (s *startupServerFixture) Options() *server.Options {
	return s.opts
}

func (s *startupServerFixture) Start(_ context.Context, opts ...option.Option) error {
	s.opts.Apply(opts...)
	handler := server.EndpointHandler(func(_ context.Context, _ server.Request, response server.Response) error {
		response.WriteHeader(http.StatusOK)
		return nil
	})
	for _, wrapper := range s.opts.GlobalWrappers {
		handler = wrapper(handler)
	}
	s.http = httptest.NewServer(http.HandlerFunc(func(response http.ResponseWriter, request *http.Request) {
		_ = handler(request.Context(), nil, startupResponseFixture{writer: response})
	}))
	s.opts.ReadyChan <- "startup fixture listening"
	return nil
}

type startupResponseFixture struct {
	server.Response
	writer http.ResponseWriter
}

func (r startupResponseFixture) WriteHeader(status int) {
	r.writer.WriteHeader(status)
}

func (r startupResponseFixture) Write(body []byte) (int, error) {
	return r.writer.Write(body)
}

type startupRegistryFixture struct {
	registry.Registry
}

func (startupRegistryFixture) Register(context.Context, *registry.Registration, ...registry.RegisterOption) error {
	return nil
}

func TestNativeAdmissionWaitsForStartupHooks(t *testing.T) {
	for _, fixture := range []struct {
		name    string
		hookErr error
	}{
		{name: "complete"},
		{name: "failed", hookErr: errors.New("startup owner failed")},
	} {
		t.Run(fixture.name, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			root := &option.Options{}
			root.Apply(option.WithRootCtx(ctx), server.WithGlobalWrappers())
			httpServer := &startupServerFixture{opts: server.GetOptions()}
			entered, release := make(chan struct{}), make(chan struct{})
			service := &native{opts: &node.Options{
				Options: root, Server: httpServer, Registry: startupRegistryFixture{},
				AfterStart: []func() error{func() error {
					close(entered)
					select {
					case <-release:
						return fixture.hookErr
					case <-ctx.Done():
						return ctx.Err()
					}
				}},
			}}
			result := make(chan error, 1)
			go func() { result <- service.Start(ctx) }()
			t.Cleanup(func() {
				cancel()
				if httpServer.http != nil {
					httpServer.http.Close()
				}
			})
			select {
			case <-entered:
			case <-ctx.Done():
				t.Fatal("startup hook was not reached")
			}
			requireStartupHTTPStatus(t, httpServer.http.URL, http.StatusServiceUnavailable)
			close(release)
			select {
			case err := <-result:
				if !errors.Is(err, fixture.hookErr) {
					t.Fatalf("Start error = %v, want %v", err, fixture.hookErr)
				}
			case <-ctx.Done():
				t.Fatal("Start did not complete after its hook")
			}
			wantStatus := http.StatusOK
			if fixture.hookErr != nil {
				wantStatus = http.StatusServiceUnavailable
			}
			requireStartupHTTPStatus(t, httpServer.http.URL, wantStatus)
		})
	}
}

func requireStartupHTTPStatus(t *testing.T, url string, want int) {
	t.Helper()
	client := &http.Client{Timeout: time.Second}
	response, err := client.Get(url)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	if response.StatusCode != want {
		t.Fatalf("startup endpoint status = %d, want %d", response.StatusCode, want)
	}
}
