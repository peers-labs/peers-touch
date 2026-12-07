package runtimev1

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"

	"google.golang.org/protobuf/proto"
)

type outputExecutor struct {
	testExecutor
	read func(context.Context, *ReadNativeOutputRequest) (*ReadNativeOutputResponse, error)
}

func (e outputExecutor) ReadNativeOutput(ctx context.Context, request *ReadNativeOutputRequest) (*ReadNativeOutputResponse, error) {
	return e.read(ctx, request)
}

func outputReadRequest() *ReadNativeOutputRequest {
	return &ReadNativeOutputRequest{RequestId: "read", Identity: request().Identity,
		Connection: &Connection{}, Workspace: "/original/workspace", Reference: "original-file",
		Activity: &ToolActivity{Id: "file", Kind: "file_change", Status: "completed",
			SessionId: "original-session", NativeTurnId: "original-native-turn",
			NativeMethod: "vendor/files/changed", NativeParams: []byte("{ \"original\": true }"),
			Outputs: []*OutputReference{{Reference: "original-file", Role: "after", Path: "result.md",
				Name: "result.md", MimeType: "text/markdown", ChangeType: "created"}}}}
}

func outputChunk(request *ReadNativeOutputRequest, body []byte) *ReadNativeOutputResponse {
	sum := sha256.Sum256(body)
	end := min(uint64(len(body)), request.Offset+uint64(request.Limit))
	return &ReadNativeOutputResponse{Offset: request.Offset, Size: uint64(len(body)), Sha256: hex.EncodeToString(sum[:]),
		Content: append([]byte(nil), body[request.Offset:end]...)}
}

func outputDescriptor() *DescribeResponse {
	return descriptor("stream", "native_tools", "native_resume", "native_outputs", "output_reader")
}

func TestNativeOutputReaderPreservesOriginalFileAcrossBoundedChunks(t *testing.T) {
	root := t.TempDir()
	expected := bytes.Repeat([]byte("original bytes\n"), 160000)
	name := filepath.Join(root, "result.md")
	if err := os.WriteFile(name, expected, 0600); err != nil {
		t.Fatal(err)
	}
	reads := 0
	client := pair(t, outputExecutor{testExecutor: testExecutor{capabilities: outputDescriptor().Capabilities[2:]},
		read: func(_ context.Context, req *ReadNativeOutputRequest) (*ReadNativeOutputResponse, error) {
			if req.Workspace != root || !proto.Equal(req.Identity, request().Identity) ||
				req.Reference != "original-file" || req.Limit > NativeOutputReadChunk {
				t.Error("native reader lost its original identity or bounds")
			}
			body, err := os.ReadFile(name)
			if err != nil {
				return nil, err
			}
			reads++
			return outputChunk(req, body), nil
		}})
	req := outputReadRequest()
	req.Workspace = root
	actual, err := client.ReadNativeOutput(context.Background(), outputDescriptor(), req)
	if err != nil || !bytes.Equal(actual, expected) || reads < 2 {
		t.Fatalf("original byte read: %d bytes, %d chunks, %v", len(actual), reads, err)
	}
}

func TestNativeOutputReaderRejectsChangedOrForeignBytes(t *testing.T) {
	for _, scenario := range []string{"offset", "hash", "changed", "reported", "size", "empty-progress", "foreign", "dependency", "volume"} {
		t.Run(scenario, func(t *testing.T) {
			body := bytes.Repeat([]byte("x"), NativeOutputReadChunk+1)
			client := pair(t, outputExecutor{testExecutor: testExecutor{capabilities: outputDescriptor().Capabilities[2:]},
				read: func(_ context.Context, req *ReadNativeOutputRequest) (*ReadNativeOutputResponse, error) {
					out := outputChunk(req, body)
					switch scenario {
					case "offset":
						out.Offset++
					case "hash":
						out.Content[0] = 'y'
					case "changed":
						if req.Offset != 0 {
							out.Sha256 = hex.EncodeToString(make([]byte, 32))
						}
					case "empty-progress":
						out.Content = nil
					}
					return out, nil
				}})
			req := outputReadRequest()
			switch scenario {
			case "reported":
				req.Activity.Outputs[0].Sha256 = hex.EncodeToString(make([]byte, 32))
			case "size":
				req.Activity.Outputs[0].Size = 2
			case "foreign":
				req.Reference = "another-file"
			case "dependency":
				req.RelativePath = "../private/auth.json"
			case "volume":
				req.RelativePath = "C:/private/auth.json"
			}
			if _, err := client.ReadNativeOutput(context.Background(), outputDescriptor(), req); err == nil {
				t.Fatal("invalid original output read was admitted")
			}
		})
	}
}

func TestNativeOutputReadCancellationJoinsOriginalReader(t *testing.T) {
	released := make(chan struct{})
	client := pair(t, outputExecutor{testExecutor: testExecutor{capabilities: outputDescriptor().Capabilities[2:]},
		read: func(ctx context.Context, _ *ReadNativeOutputRequest) (*ReadNativeOutputResponse, error) {
			<-ctx.Done()
			close(released)
			return nil, ctx.Err()
		}})
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Millisecond)
	defer cancel()
	if _, err := client.ReadNativeOutput(ctx, outputDescriptor(), outputReadRequest()); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatal("original output read cancellation was lost", err)
	}
	select {
	case <-released:
	default:
		t.Fatal("native read returned before resource release")
	}
}
