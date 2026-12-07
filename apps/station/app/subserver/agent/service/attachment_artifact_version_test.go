package service

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	ossmodel "github.com/peers-labs/peers-touch/station/app/subserver/oss/db/model"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
)

func TestCapturedArtifactVersionUsesOriginalOwnerAndExactHistoricalBytes(t *testing.T) {
	for _, scenario := range []string{
		"historical", "another owned topic", "archived source", "foreign actor", "foreign topic", "foreign agent", "missing version",
		"changed export", "forged digest", "corrupt original", "missing body", "mixed workspace",
		"mixed tool", "line range", "deleted topic", "wrong original size", "wrong original MIME",
	} {
		t.Run(scenario, func(t *testing.T) {
			db := openLogicalArtifactDB(t, "captured_version_"+strings.ReplaceAll(scenario, " ", "_"))
			seedArtifactConversation(t, db)
			owner := newLogicalArtifactSvc(db)
			ctx := context.Background()
			original := []byte("# 原始成果\r\n第二行\r\n")
			artifact, version, err := owner.ClaimVersion(ctx, "ptid:actor-1", &model.ClaimArtifactVersionRequest{
				ConversationId: "conv-art", Kind: model.LogicalArtifactKind_LOGICAL_ARTIFACT_KIND_DOCUMENT,
				Name: "report.md", Origin: model.ArtifactVersionOrigin_ARTIFACT_VERSION_ORIGIN_IMPORT,
				Body: string(original), ContentType: "text/markdown", ClientIdempotencyKey: "capture-v1",
			})
			if err != nil {
				t.Fatal(err)
			}
			_, newer, err := owner.ClaimVersion(ctx, "ptid:actor-1", &model.ClaimArtifactVersionRequest{
				ConversationId: "conv-art", ArtifactId: artifact.ID, ExpectedBaseVersionId: version.ID,
				Origin: model.ArtifactVersionOrigin_ARTIFACT_VERSION_ORIGIN_HUMAN_EDIT,
				Body:   "# 新的成果\n", ContentType: "text/markdown", ClientIdempotencyKey: "capture-v2",
			})
			if err != nil {
				t.Fatal(err)
			}
			now := time.Now().UTC()
			ref := validAttachment(now)
			ref.AuthorizationScope = "conversation:conv-art"
			ref.MimeType, ref.Checksum, ref.SizeBytes = "text/plain", "sha256:"+version.SHA256, uint64(len(original))
			ref.Source = &model.AgentAttachmentSource{LogicalArtifactVersionId: version.ID, SourceSha256: version.SHA256}
			reader := &attachmentMetadataReaderStub{
				meta: &ossmodel.FileMeta{Key: "cas/01/object", Name: "report.md",
					OwnerPTID: "ptid:actor-1", Visibility: ossmodel.VisibilityPrivate,
					Mime: "text/plain", Sha256: version.SHA256, Size: int64(len(original))},
				body: append([]byte(nil), original...),
			}
			turns := &TurnService{}
			turns.SetLogicalArtifactService(owner)
			admission := NewAttachmentAdmissionService(reader).WithTurnArtifactSources(turns)
			turns.SetAttachmentAdmissionService(admission)
			actor, conversation := "ptid:actor-1", "conv-art"
			switch scenario {
			case "another owned topic", "archived source", "foreign topic":
				targetActor := actor
				if scenario == "foreign topic" {
					targetActor = "ptid:other"
				}
				if err := db.Create(&persistence.Conversation{
					ID: "other-topic", AgentID: "other-agent", ActorPTID: targetActor,
					Title: "other Topic", Version: 1, Status: "active",
				}).Error; err != nil {
					t.Fatal(err)
				}
				conversation, ref.AuthorizationScope = "other-topic", "conversation:other-topic"
				if scenario == "archived source" {
					if err := db.Model(&persistence.Conversation{}).Where("id = ?", "conv-art").Update("status", "archived").Error; err != nil {
						t.Fatal(err)
					}
				}
			case "foreign actor":
				actor, reader.meta.OwnerPTID = "ptid:other", "ptid:other"
			case "foreign agent":
				db.Model(&persistence.LogicalArtifact{}).Where("id = ?", artifact.ID).Update("agent_id", "other-agent")
			case "missing version":
				ref.Source.LogicalArtifactVersionId = "unknown-version"
			case "changed export", "forged digest":
				reader.body = []byte("# 假冒成果\r\n第二行\r\n")
				reader.meta.Sha256, reader.meta.Size = artifactBodySHA256(reader.body), int64(len(reader.body))
				ref.Checksum, ref.SizeBytes = "sha256:"+reader.meta.Sha256, uint64(len(reader.body))
				if scenario == "forged digest" {
					ref.Source.SourceSha256 = reader.meta.Sha256
				}
			case "corrupt original":
				db.Model(&persistence.ArtifactVersionBody{}).Where("version_id = ?", version.ID).Update("body", []byte("corrupted"))
			case "missing body":
				db.Delete(&persistence.ArtifactVersionBody{}, "version_id = ?", version.ID)
			case "mixed workspace":
				ref.Source.WorkspaceRelativePath = "report.md"
				ref.Source.Side = model.AgentAttachmentSourceSide_AGENT_ATTACHMENT_SOURCE_SIDE_WORKTREE
			case "mixed tool":
				ref.Source.SourceArtifactId = "tool-artifact"
			case "line range":
				ref.Source.StartLine, ref.Source.EndLine = 1, 2
			case "deleted topic":
				db.Delete(&persistence.Conversation{}, "id = ?", "conv-art")
			case "wrong original size":
				db.Model(&persistence.ArtifactVersion{}).Where("id = ?", version.ID).Update("size", 1)
			case "wrong original MIME":
				db.Model(&persistence.ArtifactVersionBody{}).Where("version_id = ?", version.ID).Update("content_type", "text/html")
			}
			capabilities := attachmentCapabilities(false, false, 4, 1024)
			admitted, err := admission.Admit(ctx, actor, conversation, []*model.AgentAttachmentRef{ref}, capabilities, nil)
			if scenario != "historical" && scenario != "another owned topic" && scenario != "archived source" {
				if err == nil {
					t.Fatal("forged, foreign or unavailable immutable source was admitted")
				}
				return
			}
			if err != nil || len(admitted) != 1 || string(admitted[0].Body) != string(original) ||
				!proto.Equal(admitted[0].Ref.Source, ref.Source) {
				t.Fatalf("exact historical version was not admitted: %v", err)
			}
			config := &TurnConfig{
				ActorID: actor, ConversationID: conversation, Attachments: []*model.AgentAttachmentRef{ref},
				RuntimeCapabilities: capabilities, AdmittedAttachments: admitted,
			}
			if err := turns.prepareExternalRuntimeInputs(config, &PromptAssemblyResult{}); err != nil {
				t.Fatal(err)
			}
			if len(config.nativeInputFiles) != 1 || string(config.nativeInputFiles[0].Content) != string(original) {
				t.Fatal("native input lost the original version bytes")
			}
			var captured model.AgentAttachmentRef
			if err := protojson.Unmarshal([]byte(config.nativeInputFiles[0].SourceMetadata), &captured); err != nil ||
				captured.GetSource().GetLogicalArtifactVersionId() != version.ID ||
				captured.GetSource().GetSourceSha256() != version.SHA256 {
				t.Fatalf("native input lost original immutable version provenance: %v", err)
			}
			if err := turns.validateExternalRuntimeInputAuthority(ctx, config); err != nil {
				t.Fatal(err)
			}
			// Actual launch rechecks the original Owner. Changing its immutable
			// body must invalidate the already-prepared native projection.
			if err := db.Model(&persistence.ArtifactVersionBody{}).Where("version_id = ?", version.ID).
				Update("body", []byte("changed after preparation")).Error; err != nil {
				t.Fatal(err)
			}
			if turns.validateExternalRuntimeInputAuthority(ctx, config) == nil {
				t.Fatal("launch accepted a changed original immutable source")
			}
			var current persistence.LogicalArtifact
			db.First(&current, "id = ?", artifact.ID)
			if current.CurrentVersion != newer.ID {
				t.Fatal("source validation rewrote the current version")
			}
		})
	}
}

func TestCapturedArtifactVersionRequiresOriginalAuthority(t *testing.T) {
	err := NewAttachmentAdmissionService(nil).validateArtifactVersionSelection(
		context.Background(), "actor", "topic",
		&model.AgentAttachmentSource{LogicalArtifactVersionId: "version"}, []byte("original"),
	)
	if err == nil {
		t.Fatal("artifact version was accepted without its original Owner")
	}
}

func TestLogicalArtifactBodyReadChecksActualImmutableMaterial(t *testing.T) {
	db := openLogicalArtifactDB(t, "captured_version_body_integrity")
	seedArtifactConversation(t, db)
	owner := newLogicalArtifactSvc(db)
	_, version, err := owner.ClaimVersion(context.Background(), "ptid:actor-1", &model.ClaimArtifactVersionRequest{
		ConversationId: "conv-art", Origin: model.ArtifactVersionOrigin_ARTIFACT_VERSION_ORIGIN_IMPORT,
		Body: "original body", ContentType: "text/markdown", ClientIdempotencyKey: "body-integrity",
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.Model(&persistence.ArtifactVersionBody{}).Where("version_id = ?", version.ID).
		Update("body", []byte("changed bytes with unchanged hash metadata")).Error; err != nil {
		t.Fatal(err)
	}
	if _, _, err := owner.GetVersionBody(context.Background(), "ptid:actor-1", version.ID); err == nil {
		t.Fatal("ordinary artifact read accepted unchanged metadata over corrupted body")
	}
}
