package hertz

import (
	"bytes"
	"context"
	"io"
	"net/http"
	"testing"

	"github.com/peers-labs/peers-touch/station/frame/core/option"
	"github.com/peers-labs/peers-touch/station/frame/core/server"
)

func TestHertzStreamingWriteDoesNotRetainCallerBuffer(t *testing.T) {
	address := reserveTCPAddress(t)
	root := &option.Options{}
	root.Apply(option.WithRootCtx(context.Background()), server.WithAddress(address))
	router := NewServer()
	if err := router.Init(); err != nil {
		t.Fatal(err)
	}
	expected := bytes.Repeat([]byte("public-buffer-owned-by-caller\n"), 2048)
	wrapper := server.HTTPWrapperAdapter(func(_ context.Context, next http.Handler) http.Handler { return next })
	handler := server.NewHTTPHandler("public-buffer-ownership", "/public-buffer-ownership", server.GET,
		func(_ context.Context, _ server.Request, response server.Response) error {
			payload := bytes.Clone(expected)
			response.SetHeader("Content-Type", "text/event-stream")
			if _, err := response.Write(payload); err != nil {
				return err
			}
			// io.Writer callers may reuse their buffer as soon as Write returns.
			for index := range payload {
				payload[index] = 'x'
			}
			return response.Flush()
		}, wrapper)
	if err := router.Handle(handler); err != nil {
		t.Fatal(err)
	}
	if err := router.Start(context.Background()); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := router.Stop(context.Background()); err != nil {
			t.Error(err)
		}
		assertListenerReleased(t, address)
	})
	client := &http.Client{Transport: &http.Transport{DisableKeepAlives: true}}
	response, err := client.Get("http://" + address + "/public-buffer-ownership")
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	actual, err := io.ReadAll(response.Body)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(actual, expected) {
		t.Fatalf("Write retained caller buffer: receivedOriginal=%t receivedReused=%t length=%d",
			bytes.Equal(actual, expected), bytes.Equal(actual, bytes.Repeat([]byte("x"), len(expected))), len(actual))
	}
}
