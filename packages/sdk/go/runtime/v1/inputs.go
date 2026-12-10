package runtimev1

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"strings"
	"unicode/utf8"

	"google.golang.org/protobuf/proto"
)

// InputHash identifies the complete delivered input, including its original
// provenance. A body checksum alone cannot authenticate an attachment source.
func InputHash(input proto.Message) (string, error) {
	if input == nil || !input.ProtoReflect().IsValid() {
		return "", errors.New("native input is missing")
	}
	body, err := (proto.MarshalOptions{Deterministic: true}).Marshal(input)
	if err != nil {
		return "", err
	}
	sum := sha256.Sum256(body)
	return hex.EncodeToString(sum[:]), nil
}

func inputBodyHash(body []byte) string {
	sum := sha256.Sum256(body)
	return hex.EncodeToString(sum[:])
}

func ValidateInputs(contexts []*ContextInput, files []*InputFile) error {
	if len(contexts) > 128 || len(files) > 16 {
		return errors.New("native input count exceeds its bound")
	}
	seen := make(map[string]bool)
	total := 0
	for _, input := range contexts {
		if input == nil {
			return errors.New("native context is missing")
		}
		switch input.Kind {
		case "identity", "policy", "config", "memory", "knowledge", "workspace_reference":
		default:
			return errors.New("native context kind is unsupported")
		}
		if len(input.SourceRefs) == 0 || len(input.SourceRefs) > 128 ||
			input.Content == "" || !utf8.ValidString(input.Content) ||
			len(input.Content) > 1024*1024 || input.Sha256 != inputBodyHash([]byte(input.Content)) {
			return errors.New("native context source or bytes are invalid")
		}
		for _, ref := range input.SourceRefs {
			if ref == "" || len(ref) > 4096 || strings.ContainsAny(ref, "\x00\r\n") {
				return errors.New("native context has an invalid source reference")
			}
		}
		digest, err := InputHash(input)
		if err != nil || seen[digest] {
			return errors.New("native context is duplicated")
		}
		seen[digest] = true
		total += len(input.Content)
	}
	for _, file := range files {
		if file == nil || file.ResourceId == "" || len(file.ResourceId) > 256 ||
			seen["file:"+file.ResourceId] || file.SourceRef == "" || len(file.SourceRef) > 4096 ||
			strings.ContainsAny(file.ResourceId+file.SourceRef+file.Filename, "\x00\r\n") ||
			len(file.Filename) > 512 || !utf8.ValidString(file.Filename) ||
			file.ExecutionOwner != "station" || len(file.Content) > 2*1024*1024 ||
			file.Size != uint64(len(file.Content)) || file.Sha256 != inputBodyHash(file.Content) ||
			len(file.SourceMetadata) > 8192 || !json.Valid([]byte(file.SourceMetadata)) {
			return errors.New("native file input source or bytes are invalid")
		}
		switch file.ContentType {
		case "text/plain", "image/png", "image/jpeg", "application/pdf":
		default:
			return errors.New("native file input MIME is unsupported")
		}
		if file.ContentType == "text/plain" && !utf8.Valid(file.Content) {
			return errors.New("native text file is not UTF-8")
		}
		var source map[string]json.RawMessage
		if json.Unmarshal([]byte(file.SourceMetadata), &source) != nil || len(source) == 0 {
			return errors.New("native file requires original source metadata")
		}
		seen["file:"+file.ResourceId] = true
		total += len(file.Content)
	}
	if total > 2*1024*1024 {
		return errors.New("native input bytes exceed the transport bound")
	}
	return nil
}

func InputReceipts(contexts []*ContextInput, files []*InputFile) ([]*InputReceipt, error) {
	receipts := make([]*InputReceipt, 0, len(contexts)+len(files))
	appendReceipt := func(kind string, input proto.Message) error {
		digest, err := InputHash(input)
		if err != nil {
			return err
		}
		receipts = append(receipts, &InputReceipt{Kind: kind, Sha256: digest, State: "delivered"})
		return nil
	}
	for _, input := range contexts {
		if err := appendReceipt("context", input); err != nil {
			return nil, err
		}
	}
	for _, file := range files {
		if err := appendReceipt("file", file); err != nil {
			return nil, err
		}
	}
	return receipts, nil
}

func validateInputReceipts(request *ExecuteRequest, result *ExecuteResponse, descriptor *DescribeResponse) error {
	receipts, err := InputReceipts(request.ContextInputs, request.InputFiles)
	if err != nil || len(receipts) != len(result.InputReceipts) {
		return errors.New("native input receipts are incomplete")
	}
	expected := make(map[string]bool)
	for _, receipt := range receipts {
		expected[receipt.Kind+":"+receipt.Sha256] = true
	}
	for _, receipt := range result.InputReceipts {
		key := receipt.GetKind() + ":" + receipt.GetSha256()
		if !expected[key] || (receipt.State != "delivered" &&
			(receipt.State != "loaded" || !HasCapability(descriptor, "input_readback"))) {
			return errors.New("native input receipt is foreign, duplicated or claims unsupported readback")
		}
		delete(expected, key)
	}
	return nil
}
