package runtimev1

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"

	"google.golang.org/protobuf/proto"
)

func capturedInputs() ([]*ContextInput, []*InputFile) {
	context := &ContextInput{Kind: "memory", SourceRefs: []string{"memory:original:version=3"},
		Content: "original confirmed memory\n"}
	context.Sha256 = inputBodyHash([]byte(context.Content))
	file := &InputFile{ResourceId: "attachment-1", SourceRef: "oss:original-object",
		Filename: "original.txt", ContentType: "text/plain", Content: []byte("original captured bytes\r\n"),
		ExecutionOwner: "station", SourceMetadata: `{"attachment_id":"attachment-1","source":{"source_revision":"original"}}`}
	file.Size, file.Sha256 = uint64(len(file.Content)), inputBodyHash(file.Content)
	return []*ContextInput{context}, []*InputFile{file}
}

func TestNativeInputsRequireOriginalReceiptAndDeclaredReadback(t *testing.T) {
	for _, scenario := range []string{"delivered", "loaded", "missing", "duplicate", "foreign-source", "false-readback"} {
		t.Run(scenario, func(t *testing.T) {
			caps := []string{"context_inputs", "input_files"}
			if scenario != "false-readback" {
				caps = append(caps, "input_readback")
			}
			contexts, files := capturedInputs()
			root := t.TempDir()
			client := pair(t, testExecutor{capabilities: caps, execute: func(_ context.Context, req *ExecuteRequest, _ func(*Event) error) (*ExecuteResponse, error) {
				if req.ContextInputs[0].Content != contexts[0].Content ||
					req.InputFiles[0].SourceMetadata != files[0].SourceMetadata {
					t.Error("input provenance or context changed")
				}
				name := filepath.Join(root, "original.txt")
				if err := os.WriteFile(name, req.InputFiles[0].Content, 0400); err != nil {
					return nil, err
				}
				read, err := os.ReadFile(name)
				if err != nil || string(read) != string(files[0].Content) {
					t.Fatal("captured bytes did not reach native file", err)
				}
				if scenario == "foreign-source" {
					req.InputFiles[0].SourceRef = "oss:foreign-object"
				}
				receipts, err := InputReceipts(req.ContextInputs, req.InputFiles)
				if err != nil {
					return nil, err
				}
				if scenario != "delivered" {
					for _, receipt := range receipts {
						receipt.State = "loaded"
					}
				}
				switch scenario {
				case "missing":
					receipts = receipts[:1]
				case "duplicate":
					receipts[1] = proto.Clone(receipts[0]).(*InputReceipt)
				}
				return &ExecuteResponse{Status: "completed", Content: "native input consumed", InputReceipts: receipts}, nil
			}})
			req := request()
			req.ContextInputs, req.InputFiles = contexts, files
			out, err := client.Execute(context.Background(), descriptor(caps...), req, nil)
			if scenario == "loaded" || scenario == "delivered" {
				if err != nil || len(out.InputReceipts) != 2 {
					t.Fatalf("original input failed: %+v %v", out, err)
				}
			} else if err == nil {
				t.Fatal("invalid source or readback became success")
			}
		})
	}
}

func TestNativeInputsRefuseUnsupportedOrChangedInputBeforeExecute(t *testing.T) {
	var calls atomic.Int32
	caps := []string{"context_inputs", "input_files"}
	client := pair(t, testExecutor{capabilities: caps, execute: func(context.Context, *ExecuteRequest, func(*Event) error) (*ExecuteResponse, error) {
		calls.Add(1)
		return nil, nil
	}})
	for _, change := range []func(*ExecuteRequest){
		func(req *ExecuteRequest) { req.ContextInputs[0].Content = "changed" },
		func(req *ExecuteRequest) { req.ContextInputs[0].Kind = "history" },
		func(req *ExecuteRequest) { req.InputFiles[0].Content[0] = '!' },
		func(req *ExecuteRequest) { req.InputFiles[0].ExecutionOwner = "client_capability" },
		func(req *ExecuteRequest) { req.InputFiles[0].SourceMetadata = "broken" },
		func(req *ExecuteRequest) { req.InputFiles[0].SourceMetadata = "null" },
		func(req *ExecuteRequest) { req.InputFiles[0].Size++ },
		func(req *ExecuteRequest) {
			req.ContextInputs[0].Content = strings.Repeat("x", 1024*1024+1)
			req.ContextInputs[0].Sha256 = inputBodyHash([]byte(req.ContextInputs[0].Content))
		},
		func(req *ExecuteRequest) {
			// Valid raw byte bounds can still exceed the existing JSON frame
			// limit after escaping. Refuse before starting the executor.
			req.ContextInputs[0].Content = strings.Repeat("\x00", 1024*1024)
			req.ContextInputs[0].Sha256 = inputBodyHash([]byte(req.ContextInputs[0].Content))
		},
	} {
		req := request()
		req.ContextInputs, req.InputFiles = capturedInputs()
		change(req)
		if _, err := client.Execute(context.Background(), descriptor(caps...), req, nil); err == nil {
			t.Fatal("invalid native input was admitted")
		}
	}
	req := request()
	req.ContextInputs, req.InputFiles = capturedInputs()
	if _, err := client.Execute(context.Background(), descriptor(), req, nil); err == nil {
		t.Fatal("undeclared native input was admitted")
	}
	if calls.Load() != 0 {
		t.Fatal("refused native input started execution")
	}
}
