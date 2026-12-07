package service

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"unicode/utf8"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

type artifactFileSource struct {
	TurnID         string
	ToolCallID     string
	Body           []byte
	Name           string
	ContentType    string
	ResourceBundle *model.ArtifactResourceBundle
}

// ValidateCapturedVersion binds a captured attachment to the selected immutable
// version. Newer revisions never replace the selected body. This original owner
// checks current Topic/Agent custody and real stored bytes in one transaction.
func (s *LogicalArtifactService) ValidateCapturedVersion(
	ctx context.Context, actorPTID, conversationID, versionID, digest string, selected []byte,
) error {
	db, err := s.getDB(ctx)
	if err != nil {
		return err
	}
	return db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var target persistence.Conversation
		if err := tx.Where("id = ? AND actor_ptid = ? AND status <> ?", conversationID, actorPTID, "deleted").First(&target).Error; err != nil {
			return artifactSourceConflict("captured version target Topic is unavailable to this actor", err)
		}
		// Owned documents can be inputs to another owned Topic. Resolve the
		// source's real custody, then keep its original Conversation -> Artifact
		// write/delete lock order without locking two Topics in opposite orders.
		var source persistence.LogicalArtifact
		if err := tx.Table("agent_logical_artifacts AS artifacts").Select("artifacts.*").
			Joins("JOIN agent_artifact_versions AS versions ON versions.artifact_id = artifacts.id").
			Joins("JOIN agent_conversations AS conversations ON conversations.id = artifacts.conversation_id").
			Where("versions.id = ? AND artifacts.actor_ptid = ? AND conversations.actor_ptid = ? AND conversations.status <> ? AND artifacts.agent_id = conversations.agent_id",
				versionID, actorPTID, actorPTID, "deleted").Take(&source).Error; err != nil {
			return artifactSourceConflict("captured version source custody is unavailable to this actor", err)
		}
		var conversation persistence.Conversation
		if err := tx.Clauses(clause.Locking{Strength: "SHARE"}).
			Where("id = ? AND actor_ptid = ? AND status <> ?", source.ConversationID, actorPTID, "deleted").
			First(&conversation).Error; err != nil {
			return artifactSourceConflict("captured version source Topic is unavailable to this actor", err)
		}
		version, artifact, err := s.getOwnedVersionTx(tx, actorPTID, versionID)
		if err != nil {
			return err
		}
		if artifact.ConversationID != conversation.ID || artifact.AgentID != conversation.AgentID ||
			digest != version.SHA256 || version.Size > 8*1024*1024 {
			return artifactSourceConflict("captured version does not match its original Topic, Agent or digest", nil)
		}
		body, err := readArtifactVersionBodyTx(tx, version)
		if err != nil {
			return err
		}
		if !bytes.Equal(body.Body, selected) || !utf8.Valid(body.Body) || bytes.IndexByte(body.Body, 0) >= 0 {
			return artifactSourceConflict("captured attachment bytes differ from the original immutable version", nil)
		}
		return nil
	})
}

func artifactSourceConflict(message string, cause error) error {
	return errcode.New(errcode.AgentInvalidSourceState, http.StatusConflict, message, cause)
}

// readArtifactFileSourceTx reads the exact original uploaded object through
// the existing OSS owner. Neither request bytes nor message text supplies it.
func (s *LogicalArtifactService) readArtifactFileSourceTx(
	ctx context.Context,
	tx *gorm.DB,
	actorPTID string,
	conversation *persistence.Conversation,
	request *model.ClaimArtifactVersionRequest,
) (*artifactFileSource, error) {
	if request.GetBody() != "" || request.GetSourceMessageId() != "" {
		return nil, artifactSourceConflict("a file version requires its original artifact reference without alternate bytes", nil)
	}
	if origin := request.GetOrigin(); origin != model.ArtifactVersionOrigin_ARTIFACT_VERSION_ORIGIN_AGENT_OUTPUT &&
		origin != model.ArtifactVersionOrigin_ARTIFACT_VERSION_ORIGIN_FEEDBACK_REVISION {
		return nil, artifactSourceConflict("the version origin does not support a produced file source", nil)
	}
	if request.GetKind() != model.LogicalArtifactKind_LOGICAL_ARTIFACT_KIND_UNSPECIFIED &&
		request.GetKind() != model.LogicalArtifactKind_LOGICAL_ARTIFACT_KIND_DOCUMENT {
		return nil, artifactSourceConflict("the produced file version requires document kind", nil)
	}
	if strings.TrimSpace(request.GetClientIdempotencyKey()) == "" {
		return nil, artifactSourceConflict("saving an original file requires a stable claim identity", nil)
	}
	var row persistence.TurnArtifact
	if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
		Where("id = ? AND actor_ptid = ? AND conversation_id = ? AND agent_id = ?",
			strings.TrimSpace(request.GetSourceTurnArtifactId()), actorPTID, conversation.ID, conversation.AgentID).
		First(&row).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, artifactSourceConflict("the original file artifact is unavailable in this Topic", nil)
		}
		return nil, errcode.New(errcode.AgentInternal, http.StatusInternalServerError, "load original file artifact", err)
	}
	contentType := artifactDocumentContentType(row.Name)
	if source := turnArtifactToProto(&row).GetToolSource(); source != nil &&
		source.GetRole() != model.ToolArtifactRole_TOOL_ARTIFACT_ROLE_AFTER {
		return nil, artifactSourceConflict("a produced document version requires the tool's After snapshot", nil)
	}
	if contentType == "" || row.Kind != "file" || row.Size == 0 ||
		row.Size > 8*1024*1024 || len(row.SHA256) != 64 {
		return nil, artifactSourceConflict("this file cannot supply a supported UTF-8 document version (maximum 8 MiB)", nil)
	}
	if hint := attachmentMimeEssence(request.GetContentType()); hint != "" && hint != contentType {
		return nil, artifactSourceConflict("the requested content type does not match the original file", nil)
	}
	if hint := strings.TrimSpace(request.GetSourceTurnId()); hint != "" && hint != row.TurnID {
		return nil, artifactSourceConflict("the requested Turn does not match the original file", nil)
	}
	if hint := strings.TrimSpace(request.GetSourceToolCallId()); hint != "" && hint != row.ToolCallID {
		return nil, artifactSourceConflict("the requested tool does not match the original file", nil)
	}
	nativeSource := turnArtifactToProto(&row).GetNativeSource()
	if row.NativeSourceJSON != "" {
		item, err := resolveNativeArtifactSourceTx(tx, actorPTID, conversation.ID, turnArtifactToProto(&row))
		if err != nil || nativeSource.GetRole() != model.ToolArtifactRole_TOOL_ARTIFACT_ROLE_AFTER ||
			item.Kind != "file_change" || item.Status != "completed" {
			return nil, artifactSourceConflict("the produced native file has no original successful After observation", err)
		}
	} else {
		var call persistence.ToolCall
		if err := tx.Where("actor_id = ? AND conversation_id = ? AND turn_id = ? AND tool_call_id = ?",
			actorPTID, conversation.ID, row.TurnID, row.ToolCallID).First(&call).Error; err != nil {
			return nil, artifactSourceConflict("the original file has no matching tool receipt", err)
		}
		var batch persistence.ToolBatch
		if err := tx.Where("id = ? AND actor_id = ? AND conversation_id = ? AND agent_id = ? AND turn_id = ?",
			call.ToolBatchID, actorPTID, conversation.ID, conversation.AgentID, row.TurnID).First(&batch).Error; err != nil {
			return nil, artifactSourceConflict("the original file has no matching producing batch", err)
		}
		isPatch := call.ToolName == "local_file_patch" && call.CapabilityID == "filesystem.patch"
		if call.Status != persistence.ToolCallStatusSucceeded || !call.ResultPersisted ||
			call.SideEffectReceipt == "" || row.ClientDeviceID == "" || call.TargetDeviceID != row.ClientDeviceID ||
			(call.ToolName != "local_file_write" && call.ToolName != "local_file_edit" && !isPatch) {
			return nil, artifactSourceConflict("the original file has no settled successful device write receipt", nil)
		}
		if isPatch {
			artifact := turnArtifactToProto(&row)
			if artifact.GetToolSource().GetRole() != model.ToolArtifactRole_TOOL_ARTIFACT_ROLE_AFTER {
				return nil, artifactSourceConflict("a patch document requires its original After snapshot", nil)
			}
			if _, _, err := resolveToolArtifactReceipt(tx, actorPTID, conversation.ID, artifact); err != nil {
				return nil, artifactSourceConflict("the patch After snapshot has no exact successful dispatch receipt", err)
			}
		}
	}
	if row.StationObjectRef == "" {
		return nil, artifactSourceConflict("upload the original file before saving its version", nil)
	}
	if s.resolveReader == nil {
		return nil, artifactSourceConflict("the original file reader is unavailable", nil)
	}
	reader := s.resolveReader()
	if reader == nil {
		return nil, artifactSourceConflict("the original file reader is unavailable", nil)
	}
	meta, body, err := reader.ReadOwnedFile(ctx, actorPTID, row.StationObjectRef, row.Size)
	if err != nil {
		return nil, artifactSourceConflict("the original uploaded file is no longer readable", err)
	}
	if meta == nil || meta.Size < 0 || uint64(meta.Size) != row.Size ||
		uint64(len(body)) != row.Size || artifactBodySHA256(body) != row.SHA256 {
		return nil, artifactSourceConflict("the original file size or hash changed after settlement", nil)
	}
	if row.NativeSourceJSON != "" && !toolArtifactObjectMatches(meta, actorPTID, turnArtifactToProto(&row)) {
		return nil, artifactSourceConflict("the native original is no longer the matching private object", nil)
	}
	if !utf8.Valid(body) || bytes.IndexByte(body, 0) >= 0 || strings.TrimSpace(string(body)) == "" {
		return nil, artifactSourceConflict("the original file is not a nonempty UTF-8 document", nil)
	}
	bundle := turnArtifactToProto(&row).GetResourceBundle()
	if row.ResourceBundleJSON != "" && bundle == nil {
		return nil, artifactSourceConflict("the original HTML bundle metadata is invalid", nil)
	}
	if contentType == "text/html" {
		if bundle == nil {
			// Existing device artifacts have no captured dependency reader.
			// Self-contained HTML is still a complete immutable source.
			bundle, err = s.selectEditedArtifactBundle(ctx, actorPTID, body, body, nil)
			if err != nil {
				return nil, err
			}
		} else if _, err := readArtifactBundle(ctx, reader, actorPTID, body, bundle); err != nil {
			return nil, err
		}
	} else if bundle != nil {
		return nil, artifactSourceConflict("a non-HTML document cannot claim an HTML bundle", nil)
	}
	return &artifactFileSource{
		TurnID: row.TurnID, ToolCallID: row.ToolCallID, Body: body,
		Name: row.Name, ContentType: contentType, ResourceBundle: bundle,
	}, nil
}

// The generated target ID normalizes creation replay with an optional returned
// artifact ID. Display metadata is optional; material/source/base are exact.
func artifactClaimPayloadHash(
	req *model.ClaimArtifactVersionRequest,
	targetID, bodyHash, contentType, sourceTurnID, sourceToolCallID, bundleHash string,
	createsArtifact bool,
) string {
	payload := struct {
		Conversation, Target, Base, Origin, Body, ContentType string
		Turn, Message, Tool, Source, Feedback, Attachments    string
		CreatesArtifact                                       bool
		Bundle                                                string
	}{
		Conversation: strings.TrimSpace(req.GetConversationId()),
		Target:       targetID, Base: strings.TrimSpace(req.GetExpectedBaseVersionId()),
		Origin: artifactOriginToString(req.GetOrigin()), Body: bodyHash, ContentType: contentType,
		Turn: sourceTurnID, Message: strings.TrimSpace(req.GetSourceMessageId()), Tool: sourceToolCallID,
		Source: strings.TrimSpace(req.GetSourceTurnArtifactId()), Feedback: strings.TrimSpace(req.GetFeedbackId()),
		Attachments: encodeAttachmentRefs(req.GetAdoptedAttachmentRefs()), CreatesArtifact: createsArtifact,
		Bundle: bundleHash,
	}
	encoded, _ := json.Marshal(payload)
	return artifactBodySHA256(encoded)
}

func validateArtifactClaimReplay(
	actorPTID string,
	conversation *persistence.Conversation,
	artifact *persistence.LogicalArtifact,
	version *persistence.ArtifactVersion,
	req *model.ClaimArtifactVersionRequest,
	bodyHash, contentType, sourceTurnID, sourceToolCallID, bundleHash string,
) error {
	target := strings.TrimSpace(req.GetArtifactId())
	if artifact.ActorPTID != actorPTID || artifact.ConversationID != conversation.ID ||
		artifact.AgentID != conversation.AgentID || (target != "" && target != artifact.ID) ||
		(target == "" && !version.ClaimCreatesArtifact) || version.ClaimPayloadHash == "" ||
		version.ClaimPayloadHash != artifactClaimPayloadHash(
			req, artifact.ID, bodyHash, contentType, sourceTurnID, sourceToolCallID, bundleHash, version.ClaimCreatesArtifact,
		) {
		return artifactSourceConflict("the claim identity belongs to different material, source, Topic or version base", nil)
	}
	return nil
}

// Replay is resolved first. The first application must consume exactly the
// owned feedback and current base; a conflict never modifies pending feedback.
func validateArtifactFeedbackBaseTx(
	tx *gorm.DB,
	actorPTID string,
	conversation *persistence.Conversation,
	artifact *persistence.LogicalArtifact,
	request *model.ClaimArtifactVersionRequest,
) error {
	if artifact.ConversationID != conversation.ID || artifact.AgentID != conversation.AgentID {
		return artifactSourceConflict("the version target belongs to another Topic", nil)
	}
	feedbackID := strings.TrimSpace(request.GetFeedbackId())
	if request.GetOrigin() != model.ArtifactVersionOrigin_ARTIFACT_VERSION_ORIGIN_FEEDBACK_REVISION {
		if feedbackID != "" {
			return artifactSourceConflict("only a feedback revision may consume feedback", nil)
		}
		return nil
	}
	expectedBase := strings.TrimSpace(request.GetExpectedBaseVersionId())
	if feedbackID == "" || expectedBase == "" || strings.TrimSpace(request.GetArtifactId()) == "" {
		return artifactSourceConflict("a feedback revision requires its exact artifact, feedback and base", nil)
	}
	if artifact.CurrentVersion != expectedBase {
		return artifactStaleBaseConflict(artifact.CurrentVersion)
	}
	var feedback persistence.ArtifactFeedback
	if err := tx.Where("id = ? AND artifact_id = ? AND created_by = ?",
		feedbackID, artifact.ID, actorPTID).First(&feedback).Error; err != nil {
		return artifactSourceConflict("the original feedback is unavailable for this artifact", err)
	}
	if feedback.BaseVersionID != expectedBase {
		return artifactSourceConflict("the feedback base does not match the requested original version", nil)
	}
	if feedback.ResultingVersionID != "" {
		return artifactSourceConflict("the original feedback already has an immutable resulting version", nil)
	}
	return nil
}
