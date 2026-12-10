package runtimev1

import (
	"encoding/hex"
	"errors"
	"path"
	"strings"

	"github.com/peers-labs/peers-touch/packages/sdk/go/pluginrpc"
	"google.golang.org/protobuf/encoding/protojson"
)

const NativeOutputFileLimit = 8 << 20
const NativeOutputReadChunk = 1 << 20

func boundedIdentity(value string) bool {
	return value != "" && len(value) <= 256 && strings.TrimSpace(value) == value &&
		!strings.ContainsAny(value, "\x00\r\n")
}

func validSHA256(value string) bool {
	body, err := hex.DecodeString(value)
	return err == nil && len(body) == 32 && strings.ToLower(value) == value
}

// ValidateToolActivity authenticates structure, not permission or success.
// Provider method/parameter bytes remain intact inside the original event.
func ValidateToolActivity(activity *ToolActivity) error {
	if activity == nil || !boundedIdentity(activity.Id) || !boundedIdentity(activity.Kind) ||
		len(activity.Title) > 4096 || len(activity.Detail) > 16384 || len(activity.NativeMethod) > 512 ||
		len(activity.NativeParams) > 1024*1024 || len(activity.Outputs) > 128 {
		return errors.New("native activity is incomplete or exceeds its bound")
	}
	switch activity.Status {
	case "running", "completed", "failed", "declined", "unknown":
	default:
		return errors.New("native activity has an invalid outcome")
	}
	if (activity.SessionId != "" && !boundedIdentity(activity.SessionId)) ||
		(activity.NativeTurnId != "" && !boundedIdentity(activity.NativeTurnId)) ||
		(len(activity.Outputs) != 0 && (!boundedIdentity(activity.SessionId) || !boundedIdentity(activity.NativeTurnId) ||
			(activity.Status != "completed" && activity.Status != "failed"))) {
		return errors.New("native outputs require their original terminal execution identity")
	}
	seen := make(map[string]bool)
	for _, output := range activity.Outputs {
		if output == nil || !boundedIdentity(output.Reference) || seen[output.Reference] ||
			output.Path == "" || len(output.Path) > 4096 || strings.ContainsAny(output.Path, "\x00\r\n") ||
			output.Name == "" || len(output.Name) > 512 || strings.ContainsAny(output.Name, "/\\\x00\r\n") ||
			output.MimeType == "" || len(output.MimeType) > 256 || output.Size > NativeOutputFileLimit ||
			(output.Sha256 != "" && !validSHA256(output.Sha256)) || len(output.UnifiedDiff) > 1024*1024 {
			return errors.New("native output reference is invalid")
		}
		if output.Role != "after" && output.Role != "output" {
			return errors.New("native output reference has an unsupported role")
		}
		switch output.ChangeType {
		case "", "created", "modified":
		default:
			return errors.New("native output reference has an invalid change")
		}
		seen[output.Reference] = true
	}
	body, err := protojson.Marshal(activity)
	if err != nil || len(body) > pluginrpc.MaxFrameBytes-4096 {
		return errors.New("native activity exceeds the existing RPC frame")
	}
	return nil
}

func outputReference(request *ReadNativeOutputRequest) (*OutputReference, error) {
	for _, output := range request.GetActivity().GetOutputs() {
		if output.Reference == request.Reference {
			return output, nil
		}
	}
	return nil, errors.New("native read does not name an original output reference")
}

func validateOutputRead(request *ReadNativeOutputRequest, descriptor *DescribeResponse) error {
	if !HasCapability(descriptor, "output_reader") || request.GetRequestId() == "" ||
		request.GetConnection() == nil || request.GetWorkspace() == "" {
		return errors.New("native output reader is unavailable")
	}
	id := request.GetIdentity()
	if id.GetActorPtid() == "" || id.GetAgentId() == "" || id.GetConversationId() == "" ||
		id.GetTurnId() == "" || id.GetAttemptId() == "" || id.GetRecordId() == "" ||
		id.GetConfigVersion() == "" || id.GetAdapterId() != descriptor.PluginId ||
		id.GetAdapterVersion() != descriptor.Version || id.GetTargetId() == "" || id.GetBindingEpoch() == 0 {
		return errors.New("native output reader has no original execution identity")
	}
	if err := ValidateToolActivity(request.Activity); err != nil {
		return err
	}
	if _, err := outputReference(request); err != nil {
		return err
	}
	name := request.RelativePath
	if name != "" && (len(name) > 4096 || path.IsAbs(name) || path.Clean(name) != name ||
		name == "." || name == ".." || strings.HasPrefix(name, "../") || strings.ContainsAny(name, ":\\\x00\r\n")) {
		return errors.New("native dependency read is outside its original entry")
	}
	if request.Limit == 0 || request.Limit > NativeOutputReadChunk || request.Offset > NativeOutputFileLimit {
		return errors.New("native output read exceeds its chunk bound")
	}
	return validateConnection(request.Connection)
}
