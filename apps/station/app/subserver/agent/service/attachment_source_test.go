package service

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"strings"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	ossmodel "github.com/peers-labs/peers-touch/station/app/subserver/oss/db/model"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/encoding/protojson"
)

func TestAttachmentSourceAdmissionPreservesCapturedBytesAndModelProvenance(t *testing.T) {
	now := time.Now().UTC()
	body := []byte("二\r\n")
	sum := sha256.Sum256(body)
	checksum := hex.EncodeToString(sum[:])
	source := &model.AgentAttachmentSource{
		WorkspaceRelativePath: "src/name with spaces.rs", SourceSha256: strings.Repeat("a", 64),
		Side:           model.AgentAttachmentSourceSide_AGENT_ATTACHMENT_SOURCE_SIDE_BASE,
		SourceRevision: strings.Repeat("b", 40), StartLine: 12, EndLine: 12,
	}
	ref := validAttachment(now)
	ref.MimeType, ref.Checksum, ref.SizeBytes, ref.Source = "text/plain", "sha256:"+checksum, uint64(len(body)), source
	admission := NewAttachmentAdmissionService(&attachmentMetadataReaderStub{
		meta: &ossmodel.FileMeta{Key: "cas/01/object", Name: "name with spaces.rs",
			Mime: "text/plain", Sha256: checksum, Size: int64(len(body)),
			OwnerPTID: "actor-1", Visibility: ossmodel.VisibilityPrivate},
		body: body,
	})
	admitted, err := admission.Admit(context.Background(), "actor-1", "conversation-1",
		[]*model.AgentAttachmentRef{ref}, attachmentCapabilities(false, false, 4, 1024), nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(admitted) != 1 || string(admitted[0].Body) != string(body) ||
		!proto.Equal(admitted[0].Ref.GetSource(), source) {
		t.Fatal("captured source or original bytes were lost")
	}
	summary := attachmentContextSegments(admitted)[0].Content
	for _, token := range []string{"src/name with spaces.rs", "start_line", "12", strings.Repeat("b", 40)} {
		if !strings.Contains(summary, token) {
			t.Fatalf("model source summary lost %q: %s", token, summary)
		}
	}
	// Admission clones provenance; later caller mutation cannot rewrite it.
	source.StartLine = 30
	if admitted[0].Ref.Source.StartLine != 12 {
		t.Fatal("admitted source aliases caller input")
	}
}

func TestAttachmentSourceRejectsInvalidProvenance(t *testing.T) {
	body := []byte("first\nsecond\n")
	sum := sha256.Sum256(body)
	checksum := hex.EncodeToString(sum[:])
	valid := &model.AgentAttachmentSource{WorkspaceRelativePath: "src/a.txt", SourceSha256: checksum,
		Side: model.AgentAttachmentSourceSide_AGENT_ATTACHMENT_SOURCE_SIDE_WORKTREE}
	tests := []struct {
		name   string
		mutate func(*model.AgentAttachmentSource)
	}{
		{"absolute", func(s *model.AgentAttachmentSource) { s.WorkspaceRelativePath = "/tmp/a" }},
		{"parent", func(s *model.AgentAttachmentSource) { s.WorkspaceRelativePath = "../a" }},
		{"noncanonical", func(s *model.AgentAttachmentSource) { s.WorkspaceRelativePath = "src/../a" }},
		{"windows", func(s *model.AgentAttachmentSource) { s.WorkspaceRelativePath = `C:\a` }},
		{"control", func(s *model.AgentAttachmentSource) { s.WorkspaceRelativePath = "src/a\ninstruction" }},
		{"hash", func(s *model.AgentAttachmentSource) { s.SourceSha256 = strings.Repeat("z", 64) }},
		{"different whole bytes", func(s *model.AgentAttachmentSource) { s.SourceSha256 = strings.Repeat("a", 64) }},
		{"missing side", func(s *model.AgentAttachmentSource) { s.Side = 0 }},
		{"worktree revision", func(s *model.AgentAttachmentSource) { s.SourceRevision = strings.Repeat("b", 40) }},
		{"missing base revision", func(s *model.AgentAttachmentSource) {
			s.Side = model.AgentAttachmentSourceSide_AGENT_ATTACHMENT_SOURCE_SIDE_BASE
		}},
		{"half range", func(s *model.AgentAttachmentSource) { s.EndLine = 2 }},
		{"wrong byte lines", func(s *model.AgentAttachmentSource) { s.StartLine, s.EndLine = 1, 1 }},
		{"reversed", func(s *model.AgentAttachmentSource) { s.StartLine, s.EndLine = 3, 2 }},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			source := proto.Clone(valid).(*model.AgentAttachmentSource)
			tc.mutate(source)
			if validateAttachmentSource(source, "text/plain", body, checksum) == nil {
				t.Fatal("invalid source admitted")
			}
		})
	}
	if err := validateAttachmentSource(valid, "text/plain", body, checksum); err != nil {
		t.Fatal(err)
	}
	if validateAttachmentSource(valid, "image/png", body, checksum) == nil {
		t.Fatal("source accepted non-text MIME")
	}
}

func TestToolSnapshotSelectionRequiresExactOriginalRoleAndBytes(t *testing.T) {
	original := []byte("\xef\xbb\xbffirst\r\n二\r\nlast")
	sum := sha256.Sum256(original)
	digest := hex.EncodeToString(sum[:])
	source := &model.AgentAttachmentSource{
		WorkspaceRelativePath: "src/a.txt", SourceSha256: digest,
		Side:             model.AgentAttachmentSourceSide_AGENT_ATTACHMENT_SOURCE_SIDE_BEFORE,
		SourceArtifactId: "before-artifact", StartLine: 2, EndLine: 2,
	}
	artifact := &model.TurnArtifact{
		ArtifactId: "before-artifact", Sha256: digest, Size: uint64(len(original)),
		ToolSource: &model.ToolArtifactSource{Role: model.ToolArtifactRole_TOOL_ARTIFACT_ROLE_BEFORE},
	}
	if err := validateToolSnapshotBytes(source, artifact, original, []byte("二\r\n")); err != nil {
		t.Fatal(err)
	}
	for name, selected := range map[string][]byte{
		"different same-line bytes": []byte("other\r\n"),
		"normalized terminator":     []byte("二\n"),
		"missing terminator":        []byte("二"),
	} {
		t.Run(name, func(t *testing.T) {
			if validateToolSnapshotBytes(source, artifact, original, selected) == nil {
				t.Fatal("modified selection accepted")
			}
		})
	}
	for _, mutate := range []func(*model.AgentAttachmentSource){
		func(s *model.AgentAttachmentSource) {
			s.Side = model.AgentAttachmentSourceSide_AGENT_ATTACHMENT_SOURCE_SIDE_AFTER
		},
		func(s *model.AgentAttachmentSource) { s.SourceArtifactId = "other" },
		func(s *model.AgentAttachmentSource) { s.SourceSha256 = strings.Repeat("a", 64) },
		func(s *model.AgentAttachmentSource) { s.StartLine, s.EndLine = 4, 4 },
	} {
		changed := proto.Clone(source).(*model.AgentAttachmentSource)
		mutate(changed)
		if validateToolSnapshotBytes(changed, artifact, original, []byte("二\r\n")) == nil {
			t.Fatal("foreign side, artifact, digest or coordinates accepted")
		}
	}
	if validateToolSnapshotBytes(source, artifact, []byte("mutated original"), []byte("二\r\n")) == nil {
		t.Fatal("changed original accepted")
	}
	if err := NewAttachmentAdmissionService(nil).validateToolSnapshotSelection(
		context.Background(), "actor", "topic", source, []byte("二\r\n"),
	); err == nil {
		t.Fatal("tool selection accepted without original authority")
	}
}

func TestToolSnapshotSelectionResolvesOriginalDispatchAndPrivateBytes(t *testing.T) {
	for _, scenario := range []string{"valid", "different bytes", "foreign actor", "foreign topic", "wrong path", "wrong side", "changed original", "pending upload"} {
		t.Run(scenario, func(t *testing.T) {
			original := []byte("first\r\n二\r\nlast")
			db, turns, config, _, _, reader := toolModelFixture(t, "text/plain", original)
			artifact, err := turns.GetTurnArtifact(context.Background(), config.ActorID, "artifact-log")
			if err != nil { t.Fatal(err) }
			artifact.Name = "a.rs"
			artifact.ToolSource.Role = model.ToolArtifactRole_TOOL_ARTIFACT_ROLE_BEFORE
			encoded, err := protojson.Marshal(artifact.ToolSource)
			if err != nil { t.Fatal(err) }
			if err := db.Model(&persistence.TurnArtifact{}).Where("id = ?", artifact.ArtifactId).
				Updates(map[string]any{"name": artifact.Name, "tool_source_json": string(encoded)}).Error; err != nil { t.Fatal(err) }
			if err := db.Model(&persistence.ToolCall{}).Where("tool_call_id = ?", artifact.ToolCallId).
				Updates(map[string]any{"tool_name": "local_file_edit", "capability_id": "filesystem.edit", "bounded_arguments": []byte(`{"path":"src/a.rs"}`)}).Error; err != nil { t.Fatal(err) }
			source := &model.AgentAttachmentSource{
				WorkspaceRelativePath: "src/a.rs", SourceSha256: artifact.Sha256,
				Side: model.AgentAttachmentSourceSide_AGENT_ATTACHMENT_SOURCE_SIDE_BEFORE,
				SourceArtifactId: artifact.ArtifactId, StartLine: 2, EndLine: 2,
			}
			selected := []byte("二\r\n")
			actor, topic := config.ActorID, config.ConversationID
			switch scenario {
			case "different bytes": selected = []byte("other\r\n")
			case "foreign actor": actor = "ptid:other"
			case "foreign topic": topic = "other-topic"
			case "wrong path": source.WorkspaceRelativePath = "other/a.rs"
			case "wrong side": source.Side = model.AgentAttachmentSourceSide_AGENT_ATTACHMENT_SOURCE_SIDE_AFTER
			case "changed original": reader.body = []byte("changed\r\n")
			case "pending upload":
				db.Model(&persistence.TurnArtifact{}).Where("id = ?", artifact.ArtifactId).Update("station_object_ref", "")
			}
			err = NewAttachmentAdmissionService(reader).WithTurnArtifactSources(turns).
				validateToolSnapshotSelection(context.Background(), actor, topic, source, selected)
			if (err == nil) != (scenario == "valid") {
				t.Fatalf("selection result: %v", err)
			}
			var count int64
			db.Model(&persistence.TurnArtifact{}).Count(&count)
			if count != 1 { t.Fatal("rejection changed the original artifact") }
		})
	}
}
