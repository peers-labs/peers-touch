package service

import (
	"strings"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/encoding/protojson"
)

// Receipt persistence and later reads share the same immutable dispatch check.
func validateToolArtifactSource(call *persistence.ToolCall, batch *persistence.ToolBatch, requestID string, artifact *model.TurnArtifact) (string, error) {
	source := artifact.GetToolSource()
	if source == nil || artifact.GetBrowserSource() != nil ||
		source.GetRequestId() == "" || source.GetFencingToken() == 0 ||
		source.GetConversationId() != batch.ConversationID ||
		source.GetTurnId() != call.TurnID || source.GetAttemptId() != call.AttemptID ||
		source.GetToolCallId() != call.ToolCallID || source.GetDeviceId() != call.TargetDeviceID ||
		source.GetCapabilitySessionId() != call.CapabilitySessionID ||
		source.GetRequestId() != requestID || source.GetFencingToken() != call.FencingToken ||
		source.GetRole() == model.ToolArtifactRole_TOOL_ARTIFACT_ROLE_UNSPECIFIED ||
		model.ToolArtifactRole_name[int32(source.GetRole())] == "" {
		return "", invalidToolRequest("tool artifact must bind the original admitted dispatch")
	}
	switch source.GetRole() {
	case model.ToolArtifactRole_TOOL_ARTIFACT_ROLE_STDOUT, model.ToolArtifactRole_TOOL_ARTIFACT_ROLE_STDERR:
		if call.CapabilityID != "shell.allowlist" {
			return "", invalidToolRequest("command streams require the original shell dispatch")
		}
	case model.ToolArtifactRole_TOOL_ARTIFACT_ROLE_BEFORE, model.ToolArtifactRole_TOOL_ARTIFACT_ROLE_AFTER:
		if call.CapabilityID != "filesystem.write" && call.CapabilityID != "filesystem.edit" && call.CapabilityID != "filesystem.patch" {
			return "", invalidToolRequest("file snapshots require the original mutation dispatch")
		}
	case model.ToolArtifactRole_TOOL_ARTIFACT_ROLE_MCP_RESOURCE:
		if !strings.HasPrefix(call.CapabilityID, "mcp.tool.") {
			return "", invalidToolRequest("MCP resources require the original MCP dispatch")
		}
	}
	if artifact.GetConversationId() != batch.ConversationID ||
		artifact.GetLocator().GetClientLocalRef() != artifact.GetArtifactId() ||
		artifact.GetLocator().GetClientDeviceId() != call.TargetDeviceID ||
		strings.TrimSpace(artifact.GetMimeType()) == "" {
		return "", invalidToolRequest("tool artifact read scope is invalid")
	}
	encoded, err := protojson.Marshal(source)
	if err != nil {
		return "", invalidToolRequest("tool artifact source is invalid")
	}
	return string(encoded), nil
}
