package service

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	ossmodel "github.com/peers-labs/peers-touch/station/app/subserver/oss/db/model"
	ossservice "github.com/peers-labs/peers-touch/station/app/subserver/oss/service"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
)

type artifactSourceFixture struct {
	db      *gorm.DB
	svc     *LogicalArtifactService
	request *model.ClaimArtifactVersionRequest
	row     persistence.TurnArtifact
	body    []byte
	read    workspaceOSSReadFunc
}

func seedArtifactFileSource(t *testing.T, db *gorm.DB, id string, body []byte) persistence.TurnArtifact {
	t.Helper()
	now := time.Now().UTC()
	batch := persistence.ToolBatch{
		ID: "batch-" + id, ActorID: "ptid:actor-1", ConversationID: "conv-art", AgentID: "agent-1",
		TurnID: "turn-" + id, Status: "settled", CreatedAt: now, UpdatedAt: now,
	}
	call := persistence.ToolCall{
		ID: "call-" + id, ActorID: "ptid:actor-1", ConversationID: "conv-art", TurnID: batch.TurnID,
		ToolBatchID: batch.ID, ToolCallID: "provider-call-" + id, ToolName: "local_file_write",
		BoundedArguments: []byte(`{"path":"summary.md"}`), ResourceRefs: []byte("[]"),
		Status: persistence.ToolCallStatusSucceeded, TargetDeviceID: "device-1",
		SideEffectReceipt: "receipt-" + id, ResultPersisted: true, CreatedAt: now, UpdatedAt: now,
	}
	row := persistence.TurnArtifact{
		ID: id, ActorPTID: call.ActorID, ConversationID: batch.ConversationID, AgentID: batch.AgentID,
		TurnID: call.TurnID, ToolCallID: call.ToolCallID, Kind: "file", Name: "summary.md",
		Size: uint64(len(body)), SHA256: artifactBodySHA256(body), ClientDeviceID: call.TargetDeviceID,
		ClientLocalRef: "resource-" + id, StationObjectRef: "cas/" + id,
		CreatedAt: now, UpdatedAt: now,
	}
	for _, object := range []any{&batch, &call, &row} {
		if err := db.Create(object).Error; err != nil {
			t.Fatal(err)
		}
	}
	return row
}

func newArtifactSourceFixture(t *testing.T) *artifactSourceFixture {
	t.Helper()
	db := openLogicalArtifactDB(t, t.Name())
	if err := db.AutoMigrate(&persistence.TurnArtifact{}, &persistence.ToolCall{}, &persistence.ToolBatch{}); err != nil {
		t.Fatal(err)
	}
	seedArtifactConversation(t, db)
	f := &artifactSourceFixture{db: db, svc: newLogicalArtifactSvc(db), body: []byte("# Summary\n\n实际原件\n")}
	f.row = seedArtifactFileSource(t, db, "file-v1", f.body)
	f.request = &model.ClaimArtifactVersionRequest{
		ConversationId: "conv-art", Origin: model.ArtifactVersionOrigin_ARTIFACT_VERSION_ORIGIN_AGENT_OUTPUT,
		SourceTurnArtifactId: f.row.ID, ClientIdempotencyKey: "original-file-claim",
	}
	f.read = workspaceOSSReadFunc(func(_ context.Context, owner, key string, limit uint64) (*ossmodel.FileMeta, []byte, error) {
		if owner != f.row.ActorPTID || key != f.row.StationObjectRef || limit != f.row.Size {
			t.Fatalf("reader ownership changed: %s %s %d", owner, key, limit)
		}
		return &ossmodel.FileMeta{Size: int64(len(f.body))}, f.body, nil
	})
	f.svc.SetAttachmentReaderResolver(func() ossservice.AttachmentReader {
		if f.read == nil {
			return nil
		}
		return f.read
	})
	return f
}

func TestLogicalArtifactOriginalFileVersionAndFeedback(t *testing.T) {
	f := newArtifactSourceFixture(t)
	ctx := context.Background()
	artifact, v1, err := f.svc.ClaimVersion(ctx, f.row.ActorPTID, f.request)
	if err != nil {
		t.Fatal(err)
	}
	if artifact.Name != "summary.md" || v1.SourceTurnArtifactID != f.row.ID ||
		v1.SourceTurnID != f.row.TurnID || v1.SourceToolCallID != f.row.ToolCallID ||
		v1.SourceMessageID != "" || v1.SHA256 != f.row.SHA256 || v1.Size != f.row.Size {
		t.Fatalf("file source not retained: %+v %+v", artifact, v1)
	}
	projected := artifactVersionToProto(v1)
	if projected.GetSourceTurnArtifactId() != f.row.ID {
		t.Fatal("source reference not exposed in version protocol")
	}
	retry := proto.Clone(f.request).(*model.ClaimArtifactVersionRequest)
	retry.ArtifactId = artifact.ID
	retry.SourceTurnId, retry.SourceToolCallId = f.row.TurnID, f.row.ToolCallID
	if _, replay, err := f.svc.ClaimVersion(ctx, f.row.ActorPTID, retry); err != nil || replay.ID != v1.ID {
		t.Fatalf("exact retry: %+v %v", replay, err)
	}
	otherKey := proto.Clone(f.request).(*model.ClaimArtifactVersionRequest)
	otherKey.ClientIdempotencyKey = "another-command"
	if _, _, err := f.svc.ClaimVersion(ctx, f.row.ActorPTID, otherKey); !hasHTTPStatus(err, http.StatusConflict) {
		t.Fatalf("new command duplicated original source: %v", err)
	}
	feedback, err := f.svc.SubmitFeedback(ctx, f.row.ActorPTID, &model.SubmitArtifactFeedbackRequest{
		ArtifactId: artifact.ID, BaseVersionId: v1.ID, Kind: model.ArtifactFeedbackKind_ARTIFACT_FEEDBACK_KIND_SELECTION,
		AnchorText: "实际原件", Instruction: "扩展这段说明",
	})
	if err != nil {
		t.Fatal(err)
	}
	oldBody := append([]byte(nil), f.body...)
	f.body = []byte("# Summary v2\n\n实际原件增加了说明\n")
	f.row = seedArtifactFileSource(t, f.db, "file-v2", f.body)
	v2req := &model.ClaimArtifactVersionRequest{
		ConversationId: "conv-art", ArtifactId: artifact.ID, ExpectedBaseVersionId: v1.ID,
		Origin:               model.ArtifactVersionOrigin_ARTIFACT_VERSION_ORIGIN_FEEDBACK_REVISION,
		SourceTurnArtifactId: f.row.ID, FeedbackId: feedback.ID, ClientIdempotencyKey: "revision-file",
	}
	_, v2, err := f.svc.ClaimVersion(ctx, f.row.ActorPTID, v2req)
	if err != nil || v2.Seq != 2 || v2.ParentVersionID != v1.ID || v2.FeedbackID != feedback.ID {
		t.Fatalf("file revision: %+v %v", v2, err)
	}
	if _, replay, err := f.svc.ClaimVersion(ctx, f.row.ActorPTID, v2req); err != nil || replay.ID != v2.ID {
		t.Fatalf("settled feedback exact retry: %+v %v", replay, err)
	}
	for _, want := range []struct {
		id   string
		body []byte
	}{{v1.ID, oldBody}, {v2.ID, f.body}} {
		_, body, err := f.svc.GetVersionBody(ctx, f.row.ActorPTID, want.id)
		if err != nil || string(body.Body) != string(want.body) {
			t.Fatalf("immutable body %s: %+v %v", want.id, body, err)
		}
	}
	var linked persistence.ArtifactFeedback
	if err := f.db.First(&linked, "id = ?", feedback.ID).Error; err != nil || linked.ResultingVersionID != v2.ID {
		t.Fatalf("feedback link: %+v %v", linked, err)
	}
}

func TestLogicalArtifactOriginalFileSourceDenials(t *testing.T) {
	tests := []struct {
		name   string
		mutate func(*artifactSourceFixture)
	}{
		{"alternate_body", func(f *artifactSourceFixture) { f.request.Body = "not original" }},
		{"alternate_message", func(f *artifactSourceFixture) { f.request.SourceMessageId = "msg-v1" }},
		{"wrong_turn", func(f *artifactSourceFixture) { f.request.SourceTurnId = "turn-other" }},
		{"wrong_tool", func(f *artifactSourceFixture) { f.request.SourceToolCallId = "tool-other" }},
		{"wrong_origin", func(f *artifactSourceFixture) {
			f.request.Origin = model.ArtifactVersionOrigin_ARTIFACT_VERSION_ORIGIN_IMPORT
		}},
		{"wrong_content_type", func(f *artifactSourceFixture) { f.request.ContentType = "text/html" }},
		{"missing_command", func(f *artifactSourceFixture) { f.request.ClientIdempotencyKey = "" }},
		{"wrong_actor", func(f *artifactSourceFixture) { f.db.Model(&f.row).Update("actor_ptid", "ptid:other") }},
		{"wrong_topic", func(f *artifactSourceFixture) { f.db.Model(&f.row).Update("conversation_id", "conv-other") }},
		{"wrong_agent", func(f *artifactSourceFixture) { f.db.Model(&f.row).Update("agent_id", "agent-other") }},
		{"unsupported_name", func(f *artifactSourceFixture) { f.db.Model(&f.row).Update("name", "other.zip") }},
		{"path_name", func(f *artifactSourceFixture) { f.db.Model(&f.row).Update("name", "../report.md") }},
		{"wrong_kind", func(f *artifactSourceFixture) { f.db.Model(&f.row).Update("kind", "image") }},
		{"no_upload", func(f *artifactSourceFixture) { f.db.Model(&f.row).Update("station_object_ref", "") }},
		{"failed_tool", func(f *artifactSourceFixture) {
			f.db.Model(&persistence.ToolCall{}).Where("tool_call_id = ?", f.row.ToolCallID).Update("status", "failed")
		}},
		{"unsettled_tool", func(f *artifactSourceFixture) {
			f.db.Model(&persistence.ToolCall{}).Where("tool_call_id = ?", f.row.ToolCallID).Update("result_persisted", false)
		}},
		{"missing_receipt", func(f *artifactSourceFixture) {
			f.db.Model(&persistence.ToolCall{}).Where("tool_call_id = ?", f.row.ToolCallID).Update("side_effect_receipt", "")
		}},
		{"wrong_device", func(f *artifactSourceFixture) {
			f.db.Model(&persistence.ToolCall{}).Where("tool_call_id = ?", f.row.ToolCallID).Update("target_device_id", "device-other")
		}},
		{"wrong_batch", func(f *artifactSourceFixture) {
			f.db.Model(&persistence.ToolBatch{}).Where("id = ?", "batch-"+f.row.ID).Update("agent_id", "agent-other")
		}},
		{"missing_reader", func(f *artifactSourceFixture) { f.read = nil }},
		{"unreadable", func(f *artifactSourceFixture) {
			f.read = workspaceOSSReadFunc(func(context.Context, string, string, uint64) (*ossmodel.FileMeta, []byte, error) {
				return nil, nil, errors.New("unavailable")
			})
		}},
		{"changed_bytes", func(f *artifactSourceFixture) { f.body = []byte("# Changed file\n") }},
		{"invalid_utf8", func(f *artifactSourceFixture) {
			f.body = []byte{0xff}
			f.row.Size, f.row.SHA256 = 1, artifactBodySHA256(f.body)
			f.db.Save(&f.row)
		}},
		{"binary_nul", func(f *artifactSourceFixture) {
			f.body = []byte("text\x00binary")
			f.row.Size, f.row.SHA256 = uint64(len(f.body)), artifactBodySHA256(f.body)
			f.db.Save(&f.row)
		}},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			f := newArtifactSourceFixture(t)
			test.mutate(f)
			_, _, err := f.svc.ClaimVersion(context.Background(), "ptid:actor-1", f.request)
			if !hasHTTPStatus(err, http.StatusConflict) {
				t.Fatalf("source must be rejected: %v", err)
			}
			var n int64
			f.db.Model(&persistence.LogicalArtifact{}).Count(&n)
			if n != 0 {
				t.Fatal("failed source created an artifact")
			}
		})
	}
}

func TestLogicalArtifactNamedDocumentPreservesFormatAndBytes(t *testing.T) {
	for _, test := range []struct {
		name, contentType, body string
	}{
		{"分析-report.md", "text/markdown", "# 实际报告\n\n原件。\n"},
		{"Quarterly.MARKDOWN", "text/markdown", "# Report\n"},
		{"report.csv", "text/csv", "项目,金额\n\"含,逗号\",42\n"},
		{"report.tsv", "text/tab-separated-values", "项目\t金额\n结果\t42\n"},
		{"report.json", "application/json", "{\"实际\":true}\n"},
		{"results.jsonl", "application/x-ndjson", "{\"实际\":true}\n{\"第二行\":2}\n"},
		{"settings.yaml", "application/yaml", "实际: true\n"},
		{"config.toml", "application/toml", "actual = true\n"},
		{"result.xml", "application/xml", "<actual>true</actual>\n"},
		{"report.txt", "text/plain", "实际原件。\n"},
		{"result.rs", "text/plain", "fn main() {}\n"},
	} {
		t.Run(test.name, func(t *testing.T) {
			f := newArtifactSourceFixture(t)
			f.body = []byte(test.body)
			f.row.Name, f.row.Size, f.row.SHA256 = test.name, uint64(len(f.body)), artifactBodySHA256(f.body)
			if err := f.db.Save(&f.row).Error; err != nil {
				t.Fatal(err)
			}
			artifact, original, err := f.svc.ClaimVersion(context.Background(), f.row.ActorPTID, f.request)
			if err != nil {
				t.Fatal(err)
			}
			if artifact.Name != test.name || original.ContentType != test.contentType ||
				original.SHA256 != f.row.SHA256 || original.SourceTurnArtifactID != f.row.ID {
				t.Fatalf("original name/type/provenance changed: %+v %+v", artifact, original)
			}
			_, stored, err := f.svc.GetVersionBody(context.Background(), f.row.ActorPTID, original.ID)
			if err != nil || string(stored.Body) != test.body || stored.ContentType != test.contentType {
				t.Fatalf("original bytes changed: %+v %v", stored, err)
			}
			_, edit, err := f.svc.ClaimVersion(context.Background(), f.row.ActorPTID, &model.ClaimArtifactVersionRequest{
				ConversationId: f.row.ConversationID, ArtifactId: artifact.ID, ExpectedBaseVersionId: original.ID,
				Origin: model.ArtifactVersionOrigin_ARTIFACT_VERSION_ORIGIN_HUMAN_EDIT,
				Body:   test.body + "\n", ClientIdempotencyKey: "edit-named-source",
			})
			if err != nil || edit.ContentType != test.contentType || edit.ParentVersionID != original.ID {
				t.Fatalf("edit lost the original format: %+v %v", edit, err)
			}
			_, stored, err = f.svc.GetVersionBody(context.Background(), f.row.ActorPTID, original.ID)
			if err != nil || string(stored.Body) != test.body {
				t.Fatal("human editing changed original bytes")
			}
		})
	}
}

func TestLogicalArtifactClaimReplayRejectsChangedIdentity(t *testing.T) {
	for _, change := range []string{"bytes", "source", "topic", "target", "base", "feedback", "origin", "attachments", "legacy_hash"} {
		t.Run(change, func(t *testing.T) {
			f := newArtifactSourceFixture(t)
			ctx := context.Background()
			artifact, version, err := f.svc.ClaimVersion(ctx, f.row.ActorPTID, f.request)
			if err != nil {
				t.Fatal(err)
			}
			retry := proto.Clone(f.request).(*model.ClaimArtifactVersionRequest)
			switch change {
			case "bytes":
				f.body = []byte("# Same source changed\n")
				f.row.Size, f.row.SHA256 = uint64(len(f.body)), artifactBodySHA256(f.body)
				f.db.Save(&f.row)
			case "source":
				f.row = seedArtifactFileSource(t, f.db, "another-source", f.body)
				retry.SourceTurnArtifactId = f.row.ID
			case "topic":
				conversation := persistence.Conversation{ID: "conv-other", ActorPTID: f.row.ActorPTID, AgentID: "agent-1", Status: "active"}
				f.db.Create(&conversation)
				retry.SourceTurnArtifactId = ""
				retry.Body = string(f.body)
				retry.ConversationId = conversation.ID
			case "target":
				retry.ArtifactId = "another-artifact"
			case "base":
				retry.ExpectedBaseVersionId = version.ID
			case "feedback":
				retry.FeedbackId = "another-feedback"
			case "origin":
				retry.Origin = model.ArtifactVersionOrigin_ARTIFACT_VERSION_ORIGIN_FEEDBACK_REVISION
			case "attachments":
				retry.AdoptedAttachmentRefs = []string{"another-material"}
			case "legacy_hash":
				f.db.Model(version).Update("claim_payload_hash", "")
			}
			if _, _, err := f.svc.ClaimVersion(ctx, f.row.ActorPTID, retry); !hasHTTPStatus(err, http.StatusConflict) {
				t.Fatalf("different %s replay accepted: %v", change, err)
			}
			if countArtifactVersions(t, f.db, artifact.ID) != 1 {
				t.Fatal("rejected replay created another version")
			}
		})
	}
}

func TestLogicalArtifactFeedbackRejectsStaleOrForeignBase(t *testing.T) {
	for _, change := range []string{"stale", "foreign_feedback", "missing_feedback", "wrong_feedback_base", "wrong_target_topic"} {
		t.Run(change, func(t *testing.T) {
			f := newArtifactSourceFixture(t)
			ctx := context.Background()
			artifact, v1, err := f.svc.ClaimVersion(ctx, f.row.ActorPTID, f.request)
			if err != nil {
				t.Fatal(err)
			}
			feedback, err := f.svc.SubmitFeedback(ctx, f.row.ActorPTID, &model.SubmitArtifactFeedbackRequest{
				ArtifactId: artifact.ID, BaseVersionId: v1.ID, Kind: model.ArtifactFeedbackKind_ARTIFACT_FEEDBACK_KIND_COMMENT,
				Instruction: "expand",
			})
			if err != nil {
				t.Fatal(err)
			}
			f.body = []byte("# Revision\nexpanded\n")
			f.row = seedArtifactFileSource(t, f.db, "revision-file", f.body)
			req := &model.ClaimArtifactVersionRequest{
				ConversationId: "conv-art", ArtifactId: artifact.ID, ExpectedBaseVersionId: v1.ID,
				Origin:               model.ArtifactVersionOrigin_ARTIFACT_VERSION_ORIGIN_FEEDBACK_REVISION,
				SourceTurnArtifactId: f.row.ID, FeedbackId: feedback.ID, ClientIdempotencyKey: "rev-command",
			}
			switch change {
			case "stale":
				if _, _, err := f.svc.ClaimVersion(ctx, f.row.ActorPTID, &model.ClaimArtifactVersionRequest{
					ConversationId: "conv-art", ArtifactId: artifact.ID, ExpectedBaseVersionId: v1.ID,
					Origin: model.ArtifactVersionOrigin_ARTIFACT_VERSION_ORIGIN_HUMAN_EDIT, Body: "# concurrent edit\n",
				}); err != nil {
					t.Fatal(err)
				}
			case "foreign_feedback":
				f.db.Model(feedback).Update("created_by", "ptid:other")
			case "missing_feedback":
				req.FeedbackId = ""
			case "wrong_feedback_base":
				f.db.Model(feedback).Update("base_version_id", "another-version")
			case "wrong_target_topic":
				f.db.Model(artifact).Update("conversation_id", "conv-other")
			}
			if _, _, err := f.svc.ClaimVersion(ctx, f.row.ActorPTID, req); !hasHTTPStatus(err, http.StatusConflict) {
				t.Fatalf("invalid feedback accepted: %v", err)
			}
			var preserved persistence.ArtifactFeedback
			if err := f.db.First(&preserved, "id = ?", feedback.ID).Error; err != nil || preserved.ResultingVersionID != "" {
				t.Fatalf("pending feedback consumed on failure: %+v %v", preserved, err)
			}
			_, original, err := f.svc.GetVersionBody(ctx, f.row.ActorPTID, v1.ID)
			if change == "wrong_target_topic" {
				if err == nil {
					t.Fatal("public version read ignored unavailable Topic custody")
				}
				original, err = readArtifactVersionBodyTx(f.db, v1)
			}
			if err != nil || artifactBodySHA256(original.Body) != v1.SHA256 {
				t.Fatalf("original version changed: %v", err)
			}
		})
	}
}

func TestLogicalArtifactNoopRetainsOriginalProvenance(t *testing.T) {
	f := newArtifactSourceFixture(t)
	ctx := context.Background()
	artifact, original, err := f.svc.ClaimVersion(ctx, f.row.ActorPTID, &model.ClaimArtifactVersionRequest{
		ConversationId: "conv-art", Origin: model.ArtifactVersionOrigin_ARTIFACT_VERSION_ORIGIN_IMPORT,
		Body: string(f.body), ClientIdempotencyKey: "imported",
	})
	if err != nil {
		t.Fatal(err)
	}
	f.request.ArtifactId, f.request.ExpectedBaseVersionId = artifact.ID, original.ID
	_, noChange, err := f.svc.ClaimVersion(ctx, f.row.ActorPTID, f.request)
	if err != nil || noChange.ID != original.ID || noChange.SourceTurnArtifactID != "" {
		t.Fatalf("unchanged bytes fabricated file provenance: %+v %v", noChange, err)
	}
	if got := fmt.Sprint(noChange.Origin); got != artifactOriginImport {
		t.Fatalf("unchanged origin became %s", got)
	}
}
