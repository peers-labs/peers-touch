package runtimev1

import (
	"bytes"
	"context"
	"errors"
	"testing"
	"time"
)

type directoryExecutor struct {
	testExecutor
	list func(context.Context, *ListNativeModelsRequest) (*ListNativeModelsResponse, error)
}

func (e directoryExecutor) ListNativeModels(ctx context.Context, req *ListNativeModelsRequest) (*ListNativeModelsResponse, error) {
	return e.list(ctx, req)
}

func directoryRequest() *ListNativeModelsRequest {
	return &ListNativeModelsRequest{
		RequestId: "directory", Connection: &Connection{}, Workspace: "/private/account",
		Identity: &ConfigurationIdentity{OwnerScope: "station", RecordId: "original-record",
			ConfigVersion: "3", AdapterId: "native-test", AdapterVersion: "1", TargetId: "default"},
	}
}

func TestNativeDirectoryIsDeclaredOptionalAndOwnerBound(t *testing.T) {
	executor := directoryExecutor{testExecutor: testExecutor{capabilities: []string{"native_models"}},
		list: func(_ context.Context, req *ListNativeModelsRequest) (*ListNativeModelsResponse, error) {
			if req.Identity.RecordId != "original-record" || req.Identity.OwnerActorPtid != "" ||
				req.Identity.ConfigVersion != "3" || req.Workspace != "/private/account" {
				t.Fatal("directory identity replaced its original configuration")
			}
			return &ListNativeModelsResponse{Models: []*NativeModel{{Id: "known-native"}}}, nil
		}}
	client := pair(t, executor)
	d, err := client.Describe(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	out, err := client.ListNativeModels(context.Background(), d, directoryRequest())
	if err != nil || len(out.Models) != 1 || out.Models[0].ContextWindow != 0 {
		t.Fatalf("native directory required an HTTP context: %+v %v", out, err)
	}
	req := directoryRequest()
	req.Identity.OwnerActorPtid = "foreign-actor"
	if _, err := client.ListNativeModels(context.Background(), d, req); err == nil {
		t.Fatal("shared directory accepted a foreign account")
	}
	undeclared := pair(t, directoryExecutor{testExecutor: testExecutor{}, list: func(context.Context, *ListNativeModelsRequest) (*ListNativeModelsResponse, error) {
		t.Fatal("undeclared native directory was called")
		return nil, nil
	}})
	if _, err := undeclared.transport.Call(context.Background(), MethodListNativeModels, directoryRequest()); err == nil {
		t.Fatal("undeclared directory was exposed on wire")
	}
}

func TestNativeDirectoryCancellationJoinsActualResources(t *testing.T) {
	released := make(chan struct{})
	client := pair(t, directoryExecutor{testExecutor: testExecutor{capabilities: []string{"native_models"}},
		list: func(ctx context.Context, _ *ListNativeModelsRequest) (*ListNativeModelsResponse, error) {
			<-ctx.Done()
			close(released)
			return nil, ctx.Err()
		}})
	d, err := client.Describe(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
	defer cancel()
	if _, err := client.ListNativeModels(ctx, d, directoryRequest()); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("native directory cancellation=%v", err)
	}
	select {
	case <-released:
	default:
		t.Fatal("directory cancellation returned before native resource release")
	}
}

func TestNativeDirectoryRejectsMalformedOrUnboundedResults(t *testing.T) {
	for _, models := range [][]*NativeModel{
		{nil}, {{Id: ""}}, {{Id: "duplicate"}, {Id: "duplicate"}}, make([]*NativeModel, 257),
	} {
		if err := validateNativeModels(&ListNativeModelsResponse{Models: models}); err == nil {
			t.Fatal("invalid native directory accepted")
		}
	}
	if err := Serve(context.Background(), bytes.NewReader(nil), &bytes.Buffer{},
		testExecutor{capabilities: []string{"native_models"}}); err == nil {
		t.Fatal("declared directory without implementation passed startup")
	}
	if err := validateNativeModels(&ListNativeModelsResponse{}); err != nil {
		t.Fatal("empty optional directory is not a valid observation", err)
	}
}

func TestNativeDirectorySharesRequestIDWithExecute(t *testing.T) {
	started := make(chan struct{})
	client := pair(t, directoryExecutor{testExecutor: testExecutor{capabilities: []string{"native_models"}},
		list: func(ctx context.Context, _ *ListNativeModelsRequest) (*ListNativeModelsResponse, error) {
			close(started)
			<-ctx.Done()
			return nil, ctx.Err()
		}})
	d, err := client.Describe(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	done := make(chan error, 1)
	go func() { _, err := client.ListNativeModels(ctx, d, directoryRequest()); done <- err }()
	<-started
	execute := request()
	execute.RequestId = directoryRequest().RequestId
	if _, err := client.Execute(context.Background(), d, execute, nil); err == nil {
		t.Fatal("execute stole a pending directory request ID")
	}
	cancel()
	if err := <-done; !errors.Is(err, context.Canceled) {
		t.Fatal("directory request did not cancel", err)
	}
}
