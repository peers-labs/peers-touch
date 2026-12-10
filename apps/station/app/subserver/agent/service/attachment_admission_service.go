package service

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"strings"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	ossmodel "github.com/peers-labs/peers-touch/station/app/subserver/oss/db/model"
	"google.golang.org/protobuf/proto"
)

const (
	agentAttachmentObjectPrefix = "oss:"
	agentAttachmentScopePrefix  = "conversation:"
	attachmentExpiryPrecision   = time.Microsecond
)

type attachmentObjectReader interface {
	ReadOwnedFile(context.Context, string, string, uint64) (*ossmodel.FileMeta, []byte, error)
}

type AdmittedAttachment struct {
	Ref            *model.AgentAttachmentRef
	Body           []byte
	OmissionReason string
}

type AttachmentAdmissionService struct {
	objects attachmentObjectReader
	turns   *TurnService
	now     func() time.Time
}

func (s *AttachmentAdmissionService) WithTurnArtifactSources(turns *TurnService) *AttachmentAdmissionService {
	s.turns = turns
	return s
}

func NewAttachmentAdmissionService(objects attachmentObjectReader) *AttachmentAdmissionService {
	return &AttachmentAdmissionService{
		objects: objects,
		now:     func() time.Time { return time.Now().UTC() },
	}
}

func (s *AttachmentAdmissionService) Admit(
	ctx context.Context,
	actorID string,
	conversationID string,
	attachments []*model.AgentAttachmentRef,
	capabilities *model.RuntimeCapabilitySnapshot,
	budget *model.RuntimeBudget,
) ([]AdmittedAttachment, error) {
	if len(attachments) == 0 {
		return nil, nil
	}
	firstAttachmentID := attachmentIDForRejection(attachments)
	if s == nil || s.objects == nil {
		return nil, attachmentRejected(firstAttachmentID, "attachment storage authority is unavailable")
	}
	if capabilities == nil || capabilities.GetInput() == nil || capabilities.GetLimits() == nil {
		return nil, attachmentRejected(firstAttachmentID, "model attachment capability is unavailable")
	}

	maxCount := capabilities.GetLimits().GetAttachmentCount()
	if maxCount == 0 || uint32(len(attachments)) > maxCount {
		return nil, attachmentRejected(firstAttachmentID, "attachment count exceeds model capability")
	}
	maxBytes := capabilities.GetLimits().GetAttachmentBytes()
	if budget != nil && budget.GetMaxAttachmentBytes() > 0 &&
		(maxBytes == 0 || budget.GetMaxAttachmentBytes() < maxBytes) {
		maxBytes = budget.GetMaxAttachmentBytes()
	}

	now := s.now()
	expectedScope := agentAttachmentScopePrefix + strings.TrimSpace(conversationID)
	seenIDs := make(map[string]struct{}, len(attachments))
	admitted := make([]AdmittedAttachment, 0, len(attachments))
	var totalBytes uint64

	for _, candidate := range attachments {
		if candidate == nil {
			return nil, attachmentRejected("", "attachment reference is required")
		}
		attachmentID := strings.TrimSpace(candidate.GetAttachmentId())
		if attachmentID == "" {
			return nil, attachmentRejected("", "attachment_id is required")
		}
		if _, exists := seenIDs[attachmentID]; exists {
			return nil, attachmentRejected(attachmentID, "duplicate attachment_id")
		}
		seenIDs[attachmentID] = struct{}{}
		if strings.TrimSpace(candidate.GetExtractedContentRef()) != "" {
			return nil, attachmentRejected(attachmentID, "extracted_content_ref is Station-owned")
		}

		if strings.TrimSpace(candidate.GetAuthorizationScope()) != expectedScope {
			return nil, attachmentRejected(attachmentID, "attachment authorization scope is invalid")
		}
		if candidate.GetExpiresAt() == nil || !candidate.GetExpiresAt().IsValid() ||
			!candidate.GetExpiresAt().AsTime().After(now) {
			return nil, attachmentRejected(attachmentID, "attachment reference is expired")
		}

		objectKey, err := attachmentObjectKey(candidate.GetObjectRef())
		if err != nil {
			return nil, attachmentRejected(attachmentID, err.Error())
		}
		meta, body, err := s.objects.ReadOwnedFile(ctx, actorID, objectKey, maxBytes-totalBytes)
		if err != nil || meta == nil {
			return nil, attachmentRejected(attachmentID, "attachment object is unavailable")
		}
		if meta.OwnerPTID != strings.TrimSpace(actorID) ||
			meta.Visibility != ossmodel.VisibilityPrivate ||
			meta.DeletedAt != nil {
			return nil, attachmentRejected(attachmentID, "attachment object is unauthorized")
		}
		if meta.ExpiresAt != nil {
			if !meta.ExpiresAt.After(now) ||
				attachmentReferenceOutlivesObject(
					candidate.GetExpiresAt().AsTime(),
					*meta.ExpiresAt,
				) {
				return nil, attachmentRejected(attachmentID, "attachment object is expired")
			}
		}

		// Compare MIME essences: parameters (e.g. "text/plain; charset=utf-8"
		// stored by the OSS layer) do not change the admitted material type.
		mimeType := attachmentMimeEssence(candidate.GetMimeType())
		storedMimeType := attachmentMimeEssence(meta.Mime)
		if mimeType != storedMimeType {
			return nil, attachmentRejected(attachmentID, "attachment MIME metadata does not match stored object")
		}
		if !attachmentMimeAllowed(mimeType) {
			return nil, attachmentRejected(attachmentID, "attachment MIME is unsupported")
		}
		if !attachmentContentMatches(mimeType, body) {
			return nil, attachmentRejected(attachmentID, "attachment content does not match MIME")
		}
		if meta.Size < 0 || candidate.GetSizeBytes() != uint64(meta.Size) {
			return nil, attachmentRejected(attachmentID, "attachment size metadata does not match stored object")
		}
		totalBytes += candidate.GetSizeBytes()
		if maxBytes == 0 || totalBytes > maxBytes {
			return nil, attachmentRejected(attachmentID, "attachment bytes exceed model or turn budget")
		}

		checksum := normalizedSHA256(candidate.GetChecksum())
		if checksum == "" || checksum != normalizedSHA256(meta.Sha256) {
			return nil, attachmentRejected(attachmentID, "attachment checksum does not match stored object")
		}
		bodyChecksum := sha256.Sum256(body)
		if checksum != hex.EncodeToString(bodyChecksum[:]) {
			return nil, attachmentRejected(attachmentID, "attachment body checksum does not match stored object")
		}
		if err := validateAttachmentSource(candidate.GetSource(), mimeType, body, checksum); err != nil {
			return nil, attachmentRejected(attachmentID, err.Error())
		}
		if err := s.validateToolSnapshotSelection(ctx, actorID, conversationID, candidate.GetSource(), body); err != nil {
			return nil, attachmentRejected(attachmentID, err.Error())
		}
		if err := s.validateArtifactVersionSelection(ctx, actorID, conversationID, candidate.GetSource(), body); err != nil {
			return nil, attachmentRejected(attachmentID, err.Error())
		}

		normalized := proto.Clone(candidate).(*model.AgentAttachmentRef)
		normalized.MimeType = mimeType
		normalized.SizeBytes = uint64(meta.Size)
		normalized.Checksum = "sha256:" + checksum
		normalized.Filename = strings.TrimSpace(meta.Name)
		normalized.AuthorizationScope = expectedScope
		admitted = append(admitted, AdmittedAttachment{
			Ref:            normalized,
			Body:           append([]byte(nil), body...),
			OmissionReason: attachmentOmissionReason(mimeType, capabilities.GetInput()),
		})
	}

	return admitted, nil
}

func attachmentReferenceOutlivesObject(
	referenceExpiry time.Time,
	objectExpiry time.Time,
) bool {
	return referenceExpiry.Truncate(attachmentExpiryPrecision).After(
		objectExpiry.Truncate(attachmentExpiryPrecision),
	)
}

func attachmentObjectKey(objectRef string) (string, error) {
	ref := strings.TrimSpace(objectRef)
	if !strings.HasPrefix(ref, agentAttachmentObjectPrefix) {
		return "", fmt.Errorf("attachment object_ref must be an opaque OSS reference")
	}
	key := strings.TrimSpace(strings.TrimPrefix(ref, agentAttachmentObjectPrefix))
	if key == "" || strings.HasPrefix(key, "/") || strings.Contains(key, `\`) ||
		strings.Contains(key, "://") || strings.Contains(key, "..") {
		return "", fmt.Errorf("attachment object_ref is invalid")
	}
	return key, nil
}

func attachmentMimeAllowed(mimeType string) bool {
	switch mimeType {
	case "image/png", "image/jpeg", "application/pdf", "text/plain":
		return true
	default:
		return false
	}
}

// attachmentMimeEssence returns the lowercase media type without
// parameters, so "text/plain; charset=utf-8" admits as "text/plain".
func attachmentMimeEssence(mimeType string) string {
	normalized := strings.ToLower(strings.TrimSpace(mimeType))
	if idx := strings.IndexByte(normalized, ';'); idx >= 0 {
		normalized = strings.TrimSpace(normalized[:idx])
	}
	return normalized
}

func attachmentContentMatches(mimeType string, body []byte) bool {
	switch mimeType {
	case "image/png":
		return bytes.HasPrefix(body, []byte{137, 80, 78, 71, 13, 10, 26, 10})
	case "image/jpeg":
		return bytes.HasPrefix(body, []byte{0xff, 0xd8, 0xff})
	case "application/pdf":
		return bytes.HasPrefix(body, []byte("%PDF-"))
	case "text/plain":
		return true
	default:
		return false
	}
}

func attachmentOmissionReason(
	mimeType string,
	input *model.RuntimeInputCapabilities,
) string {
	if (mimeType == "image/png" || mimeType == "image/jpeg") && !input.GetImage() {
		return "selected_model_has_no_image_input"
	}
	if mimeType == "application/pdf" && !input.GetFile() {
		return "selected_model_has_no_file_input"
	}
	// Plain text rides the universal text modality: every provider adapter
	// inlines a text/plain body as an ordinary text content part, so it must
	// not be gated on (or require) model file-input capability. Gating it on
	// File made text material fail on capable text models that simply do not
	// advertise file uploads (e.g. Volcengine ARK chat endpoints).
	if mimeType == "text/plain" && !input.GetText() {
		return "selected_model_has_no_text_input"
	}
	return ""
}

func normalizedSHA256(value string) string {
	value = strings.ToLower(strings.TrimSpace(value))
	value = strings.TrimPrefix(value, "sha256:")
	if len(value) != sha256.Size*2 {
		return ""
	}
	if _, err := hex.DecodeString(value); err != nil {
		return ""
	}
	return value
}

func attachmentIDForRejection(
	attachments []*model.AgentAttachmentRef,
) string {
	for _, attachment := range attachments {
		if attachmentID := strings.TrimSpace(attachment.GetAttachmentId()); attachmentID != "" {
			return attachmentID
		}
	}
	return ""
}

func attachmentRejected(attachmentID, message string) error {
	reasonCode := strings.NewReplacer(" ", "_", "-", "_").Replace(
		strings.ToLower(strings.TrimSpace(message)),
	)
	return errcode.NewAttachmentRejected(strings.TrimSpace(attachmentID), reasonCode)
}

func attachmentRefs(attachments []AdmittedAttachment) []*model.AgentAttachmentRef {
	refs := make([]*model.AgentAttachmentRef, 0, len(attachments))
	for _, attachment := range attachments {
		refs = append(refs, attachment.Ref)
	}
	return refs
}

// attachmentObjectRefSet indexes attachment refs by their Station object
// reference for per-input attribution after TW-D2 amendment re-admission.
func attachmentObjectRefSet(attachments []*model.AgentAttachmentRef) map[string]struct{} {
	set := make(map[string]struct{}, len(attachments))
	for _, attachment := range attachments {
		if attachment == nil {
			continue
		}
		if objectRef := strings.TrimSpace(attachment.GetObjectRef()); objectRef != "" {
			set[objectRef] = struct{}{}
		}
	}
	return set
}

// appendMissingAttachmentRefs unions amendment attachment refs into the
// primary Turn's ref list, preserving order and skipping duplicates.
func appendMissingAttachmentRefs(
	primary []*model.AgentAttachmentRef,
	extra []*model.AgentAttachmentRef,
) []*model.AgentAttachmentRef {
	known := attachmentObjectRefSet(primary)
	for _, attachment := range extra {
		if attachment == nil {
			continue
		}
		objectRef := strings.TrimSpace(attachment.GetObjectRef())
		if objectRef == "" {
			continue
		}
		if _, exists := known[objectRef]; exists {
			continue
		}
		primary = append(primary, attachment)
		known[objectRef] = struct{}{}
	}
	return primary
}

// filterAttachmentRefs returns admitted refs whose object_ref belongs to the
// given per-input attribution set.
func filterAttachmentRefs(
	admitted []*model.AgentAttachmentRef,
	include map[string]struct{},
) []*model.AgentAttachmentRef {
	if len(include) == 0 {
		return nil
	}
	filtered := make([]*model.AgentAttachmentRef, 0, len(include))
	for _, attachment := range admitted {
		if attachment == nil {
			continue
		}
		if _, ok := include[strings.TrimSpace(attachment.GetObjectRef())]; ok {
			filtered = append(filtered, attachment)
		}
	}
	return filtered
}

func attachmentContextSegments(attachments []AdmittedAttachment) []ContextSegment {
	segments := make([]ContextSegment, 0, len(attachments))
	for _, admitted := range attachments {
		attachment := admitted.Ref
		if attachment == nil {
			continue
		}
		decision := model.ContextSegmentDecision_CONTEXT_SEGMENT_DECISION_INCLUDED
		if admitted.OmissionReason != "" {
			decision = model.ContextSegmentDecision_CONTEXT_SEGMENT_DECISION_REJECTED
		}
		segments = append(segments, ContextSegment{
			Type:            model.ContextSegmentType_CONTEXT_SEGMENT_TYPE_ATTACHMENT,
			Content:         attachmentProviderSummary(attachment),
			SourceRefs:      []string{"attachment:" + attachment.GetAttachmentId()},
			ContentHash:     normalizedSHA256(attachment.GetChecksum()),
			EstimatedTokens: 0,
			Decision:        decision,
			DecisionReason:  admitted.OmissionReason,
		})
	}
	return segments
}

func attachmentProviderSummary(attachment *model.AgentAttachmentRef) string {
	summary := fmt.Sprintf(
		"User attachment %q: MIME %s, %d bytes, attachment ID %s.",
		strings.TrimSpace(attachment.GetFilename()),
		strings.TrimSpace(attachment.GetMimeType()),
		attachment.GetSizeBytes(),
		strings.TrimSpace(attachment.GetAttachmentId()),
	)
	if source := attachment.GetSource(); source != nil {
		summary += attachmentSourceSummary(source)
	}
	return summary
}
