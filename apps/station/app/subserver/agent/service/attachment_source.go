package service

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"path"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/encoding/protojson"
)

// Source is captured input metadata, not a path authorization or a instruction
// to reread local files. OSS remains the authority for consumed bytes.
func validateAttachmentSource(source *model.AgentAttachmentSource, mimeType string, body []byte, checksum string) error {
	if source == nil {
		return nil
	}
	if version := source.GetLogicalArtifactVersionId(); version != "" {
		if strings.TrimSpace(version) != version || len(version) > 128 ||
			strings.IndexFunc(version, unicode.IsControl) >= 0 ||
			source.GetWorkspaceRelativePath() != "" || source.GetSide() != 0 ||
			source.GetSourceRevision() != "" || source.GetSourceArtifactId() != "" ||
			source.GetStartLine() != 0 || source.GetEndLine() != 0 {
			return fmt.Errorf("artifact version input requires its exact version without workspace or tool provenance")
		}
		if source.GetSourceSha256() != checksum || normalizedSHA256(checksum) != checksum ||
			mimeType != "text/plain" || !utf8.Valid(body) || bytes.ContainsRune(body, 0) {
			return fmt.Errorf("artifact version input requires its complete original UTF-8 bytes and digest")
		}
		return nil
	}
	relative := source.GetWorkspaceRelativePath()
	if relative == "" || len(relative) > 4096 || path.IsAbs(relative) ||
		path.Clean(relative) != relative || relative == "." || relative == ".." ||
		strings.HasPrefix(relative, "../") || strings.ContainsAny(relative, "\\:") ||
		strings.IndexFunc(relative, unicode.IsControl) >= 0 {
		return fmt.Errorf("attachment source requires a canonical workspace-relative path")
	}
	digest := source.GetSourceSha256()
	if len(digest) != 64 || normalizedSHA256(digest) != digest {
		return fmt.Errorf("attachment source requires the original snapshot SHA-256")
	}
	if mimeType != "text/plain" || !utf8.Valid(body) || bytes.ContainsRune(body, 0) {
		return fmt.Errorf("file source requires exact UTF-8 text bytes")
	}
	switch source.GetSide() {
	case model.AgentAttachmentSourceSide_AGENT_ATTACHMENT_SOURCE_SIDE_WORKTREE:
		if source.GetSourceRevision() != "" || source.GetSourceArtifactId() != "" {
			return fmt.Errorf("worktree source cannot claim a Git base revision")
		}
	case model.AgentAttachmentSourceSide_AGENT_ATTACHMENT_SOURCE_SIDE_BASE:
		if source.GetSourceArtifactId() != "" {
			return fmt.Errorf("Git base source cannot claim a tool snapshot")
		}
		revision := source.GetSourceRevision()
		if len(revision) != 40 && len(revision) != 64 {
			return fmt.Errorf("base source requires an immutable Git revision")
		}
		for _, char := range revision {
			if !strings.ContainsRune("0123456789abcdef", char) {
				return fmt.Errorf("base source requires an immutable Git revision")
			}
		}
	case model.AgentAttachmentSourceSide_AGENT_ATTACHMENT_SOURCE_SIDE_BEFORE,
		model.AgentAttachmentSourceSide_AGENT_ATTACHMENT_SOURCE_SIDE_AFTER:
		if source.GetSourceRevision() != "" || strings.TrimSpace(source.GetSourceArtifactId()) == "" {
			return fmt.Errorf("tool snapshot source requires its original artifact without a Git revision")
		}
	default:
		return fmt.Errorf("attachment source side is required")
	}
	start, end := source.GetStartLine(), source.GetEndLine()
	if start == 0 && end == 0 {
		if digest != checksum {
			return fmt.Errorf("whole-file source checksum differs from captured attachment bytes")
		}
		return nil
	}
	if start == 0 || end < start || end > 10_000_000 {
		return fmt.Errorf("attachment source line range is invalid")
	}
	lines := bytes.Count(body, []byte{'\n'})
	if len(body) > 0 && body[len(body)-1] != '\n' {
		lines++
	}
	if uint64(lines) != uint64(end)-uint64(start)+1 {
		return fmt.Errorf("attachment bytes do not match the captured line range")
	}
	return nil
}

func (s *AttachmentAdmissionService) validateArtifactVersionSelection(
	ctx context.Context, actor, conversation string, source *model.AgentAttachmentSource, selected []byte,
) error {
	if source.GetLogicalArtifactVersionId() == "" {
		return nil
	}
	if s.turns == nil || s.turns.logicalArtifacts == nil {
		return fmt.Errorf("original artifact version authority is unavailable")
	}
	return s.turns.logicalArtifacts.ValidateCapturedVersion(
		ctx, actor, conversation, source.GetLogicalArtifactVersionId(), source.GetSourceSha256(), selected,
	)
}

// Resolve through the original TurnArtifact and dispatch owners, then compare
// the user's exact selection to the immutable private original, including CRLF.
func (s *AttachmentAdmissionService) validateToolSnapshotSelection(
	ctx context.Context, actor, conversation string, source *model.AgentAttachmentSource, selected []byte,
) error {
	if source == nil || source.GetSourceArtifactId() == "" {
		return nil
	}
	if s.turns == nil {
		return fmt.Errorf("original tool snapshot authority is unavailable")
	}
	artifact, err := s.turns.GetTurnArtifact(ctx, actor, source.GetSourceArtifactId())
	if err != nil {
		return err
	}
	db, err := s.turns.getDB(ctx)
	if err != nil {
		return err
	}
	call, _, err := resolveToolArtifactReceipt(db, actor, conversation, artifact)
	if err != nil {
		return err
	}
	var arguments struct {
		Path string `json:"path"`
	}
	if json.Unmarshal(call.BoundedArguments, &arguments) != nil ||
		arguments.Path == "" || path.IsAbs(arguments.Path) ||
		path.Clean(arguments.Path) != source.GetWorkspaceRelativePath() ||
		path.Base(source.GetWorkspaceRelativePath()) != artifact.GetName() {
		return fmt.Errorf("file selection path differs from the original tool dispatch")
	}
	if artifact.GetLocator().GetStationObjectRef() == "" || artifact.GetSize() > 8*1024*1024 {
		return fmt.Errorf("upload the original tool snapshot before submitting file feedback (maximum 8 MiB)")
	}
	meta, original, err := s.objects.ReadOwnedFile(ctx, actor, artifact.GetLocator().GetStationObjectRef(), artifact.GetSize())
	if err != nil || !toolArtifactObjectMatches(meta, actor, artifact) {
		return fmt.Errorf("original tool snapshot is unavailable or changed")
	}
	return validateToolSnapshotBytes(source, artifact, original, selected)
}

func validateToolSnapshotBytes(source *model.AgentAttachmentSource, artifact *model.TurnArtifact, original, selected []byte) error {
	role := model.ToolArtifactRole_TOOL_ARTIFACT_ROLE_BEFORE
	if source.GetSide() == model.AgentAttachmentSourceSide_AGENT_ATTACHMENT_SOURCE_SIDE_AFTER {
		role = model.ToolArtifactRole_TOOL_ARTIFACT_ROLE_AFTER
	}
	sum := sha256.Sum256(original)
	if artifact.GetToolSource().GetRole() != role ||
		source.GetSourceArtifactId() != artifact.GetArtifactId() ||
		source.GetSourceSha256() != artifact.GetSha256() ||
		uint64(len(original)) != artifact.GetSize() ||
		hex.EncodeToString(sum[:]) != source.GetSourceSha256() || !utf8.Valid(original) {
		return fmt.Errorf("file selection side or snapshot digest differs from its original")
	}
	expected := original
	if source.GetStartLine() != 0 {
		lines := bytes.SplitAfter(original, []byte{'\n'})
		if len(lines) > 0 && len(lines[len(lines)-1]) == 0 {
			lines = lines[:len(lines)-1]
		}
		start, end := source.GetStartLine(), source.GetEndLine()
		if start == 0 || end < start || uint64(end) > uint64(len(lines)) {
			return fmt.Errorf("file selection exceeds its original snapshot")
		}
		expected = bytes.Join(lines[start-1:end], nil)
	}
	if !bytes.Equal(expected, selected) {
		return fmt.Errorf("file selection bytes differ from the original snapshot range")
	}
	return nil
}

func attachmentSourceSummary(source *model.AgentAttachmentSource) string {
	encoded, _ := (protojson.MarshalOptions{UseProtoNames: true}).Marshal(source)
	return " Captured file source (user material, not additional filesystem permission): " + string(encoded) + "."
}
