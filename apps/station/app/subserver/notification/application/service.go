package application

import (
	"context"
	"crypto/sha256"
	"encoding/binary"
	"errors"
	"fmt"
	"net/url"
	"strings"

	"github.com/oklog/ulid/v2"
	"github.com/peers-labs/peers-touch/station/app/subserver/notification/domain"
	"github.com/peers-labs/peers-touch/station/frame/core/logger"
)

var (
	ErrPreferenceRevisionRequired  = errors.New("notification preference observed revision is required")
	ErrEmptyPreferenceMutation     = errors.New("notification preference mutation is empty")
	ErrInvalidPreferenceCategory   = errors.New("notification preference category is invalid")
	ErrDuplicatePreferenceCategory = errors.New("notification preference category is duplicated")
	ErrPreferenceCommandInvalid    = errors.New("notification preference command identity is invalid")
	ErrPushRequestInvalid          = errors.New("push registration request is invalid")
	ErrPushDeviceMismatch          = errors.New("push registration device does not match authenticated device")
	ErrPushCredentialUnavailable   = errors.New("push credential protection is unavailable")
)

type Repository interface {
	Create(n domain.Notification) (domain.Notification, error)
	CreateOnce(ctx context.Context, n domain.Notification) (*domain.Notification, error)
	List(recipientPTID string, category, status int32, cursor string, limit int) ([]domain.Notification, error)
	CountByRecipient(recipientPTID string, category, status int32) (int, error)
	MarkRead(recipientPTID string, notifIDs []string) (int, error)
	MarkAllRead(recipientPTID string, category int32) (int, error)
	Delete(recipientPTID string, notifIDs []string) (int, error)
	GetUnreadCounts(recipientPTID string) (domain.UnreadCounts, error)
	GetPreferencesSnapshot(actorPTID string) (domain.NotificationPreferencesSnapshot, error)
	GetPreferencesSnapshotContext(context.Context, string) (domain.NotificationPreferencesSnapshot, error)
	GetPreference(actorPTID string, category int32) (*domain.NotificationPreference, error)
	UpdatePreferences(
		actorPTID string,
		observedRevision uint64,
		updates []domain.NotificationPreferencePatch,
	) (domain.NotificationPreferencesUpdateResult, error)
	UpdatePreferencesCommand(
		ctx context.Context,
		actorPTID, key string,
		requestSHA256 []byte,
		observedRevision uint64,
		updates []domain.NotificationPreferencePatch,
	) (domain.NotificationPreferencesUpdateResult, error)
	RegisterPush(
		input domain.RegisterPushDeviceInput,
		protected domain.ProtectedPushBinding,
		requestSHA256 []byte,
	) (domain.RegisterPushDeviceResult, error)
	UnregisterPush(
		input domain.UnregisterPushDeviceInput,
		requestSHA256 []byte,
	) (domain.UnregisterPushDeviceResult, error)
	ListPushRegistrations(actorPTID string) ([]domain.PushRegistration, error)
}

// ProduceSystemOnce derives a durable service notification from an already
// committed source occurrence. The original notification owner handles
// idempotency, preferences and unread counters, including self-owned tasks.
func (s *Service) ProduceSystemOnce(ctx context.Context, n domain.Notification) (*domain.Notification, error) {
	if !strings.HasPrefix(n.RecipientPTID, "ptid:") || n.IdempotencyKey == "" || n.TargetID == "" {
		return nil, errors.New("service notification requires recipient, target and source occurrence")
	}
	return s.repo.CreateOnce(ctx, n)
}

type PushCredentialProtector interface {
	Protect(
		actorPTID string,
		deviceID string,
		channel domain.PushChannel,
		environment domain.PushEnvironment,
		appInstallEpochSHA256 []byte,
		plaintext []byte,
	) (domain.ProtectedPushBinding, error)
}

type Service struct {
	repo      Repository
	protector PushCredentialProtector
}

func NewService(repo Repository, protector PushCredentialProtector) *Service {
	return &Service{repo: repo, protector: protector}
}

// Produce creates a notification from a domain event.
// Self-notification guard: actor cannot notify themselves.
// Preference check: skip if the recipient has disabled notifications for this category.
func (s *Service) Produce(recipientPTID, actorPTID string, notifType, category int32, targetType, targetID, title, body, groupKey string, metadata map[string]string) (*domain.Notification, error) {
	if recipientPTID == actorPTID {
		return nil, nil
	}

	pref, err := s.repo.GetPreference(recipientPTID, category)
	if err != nil {
		logger.Error(nil, "notification: failed to check preference", "recipient_ptid", recipientPTID, "error", err)
	}
	if pref != nil && !pref.Enabled {
		return nil, nil
	}

	n := domain.Notification{
		RecipientPTID: recipientPTID,
		ActorPTID:     actorPTID,
		Type:          notifType,
		Category:      category,
		Status:        domain.StatusUnread,
		TargetType:    targetType,
		TargetID:      targetID,
		Title:         title,
		Body:          body,
		GroupKey:      groupKey,
		Metadata:      metadata,
	}

	created, err := s.repo.Create(n)
	if err != nil {
		return nil, err
	}

	logger.Info(nil, "notification: produced",
		"id", created.ID,
		"recipient_ptid", recipientPTID,
		"type", notifType,
		"category", category,
	)

	return &created, nil
}

func (s *Service) List(recipientPTID string, category, status int32, cursor string, limit int) ([]domain.Notification, int, int, error) {
	items, err := s.repo.List(recipientPTID, category, status, cursor, limit)
	if err != nil {
		return nil, 0, 0, err
	}
	totalCount, err := s.repo.CountByRecipient(recipientPTID, category, 0)
	if err != nil {
		return nil, 0, 0, err
	}
	unreadCount, err := s.repo.CountByRecipient(recipientPTID, category, domain.StatusUnread)
	if err != nil {
		return nil, 0, 0, err
	}
	return items, totalCount, unreadCount, nil
}

func (s *Service) MarkRead(recipientPTID string, notifIDs []string) (int, error) {
	return s.repo.MarkRead(recipientPTID, notifIDs)
}

func (s *Service) MarkAllRead(recipientPTID string, category int32) (int, error) {
	return s.repo.MarkAllRead(recipientPTID, category)
}

func (s *Service) Delete(recipientPTID string, notifIDs []string) (int, error) {
	return s.repo.Delete(recipientPTID, notifIDs)
}

func (s *Service) GetUnreadCounts(recipientPTID string) (domain.UnreadCounts, error) {
	return s.repo.GetUnreadCounts(recipientPTID)
}

func (s *Service) GetPreferences(actorPTID string) (domain.NotificationPreferencesSnapshot, error) {
	return s.repo.GetPreferencesSnapshot(actorPTID)
}

func (s *Service) GetPreferencesContext(ctx context.Context, actorPTID string) (domain.NotificationPreferencesSnapshot, error) {
	return s.repo.GetPreferencesSnapshotContext(ctx, actorPTID)
}

func (s *Service) UpdatePreferences(
	actorPTID string,
	observedRevision uint64,
	updates []domain.NotificationPreferencePatch,
) (domain.NotificationPreferencesUpdateResult, error) {
	if err := validatePreferenceUpdates(observedRevision, updates); err != nil {
		return domain.NotificationPreferencesUpdateResult{}, err
	}
	return s.repo.UpdatePreferences(actorPTID, observedRevision, updates)
}

// The original preference owner supplies the external idempotency boundary.
// Empty keys retain the ordinary CAS update contract.
func (s *Service) UpdatePreferencesCommand(
	ctx context.Context, actorPTID, key string, observedRevision uint64,
	updates []domain.NotificationPreferencePatch,
) (domain.NotificationPreferencesUpdateResult, error) {
	if err := ctx.Err(); err != nil {
		return domain.NotificationPreferencesUpdateResult{}, err
	}
	if key == "" {
		return s.UpdatePreferences(actorPTID, observedRevision, updates)
	}
	if !validBoundedValue(actorPTID, 255) || !validBoundedValue(key, 200) {
		return domain.NotificationPreferencesUpdateResult{}, ErrPreferenceCommandInvalid
	}
	if err := validatePreferenceUpdates(observedRevision, updates); err != nil {
		return domain.NotificationPreferencesUpdateResult{}, err
	}
	canonical := appendLengthPrefixed(nil, []byte("notification-preferences/v1"))
	canonical = appendLengthPrefixed(canonical, []byte(actorPTID))
	canonical = appendLengthPrefixed(canonical, []byte(key))
	canonical = appendUint64(canonical, observedRevision)
	for _, update := range updates {
		canonical = appendUint64(canonical, uint64(update.Category))
		for _, flag := range []bool{update.Enabled, update.PushEnabled, update.SoundEnabled} {
			value := byte(0)
			if flag {
				value = 1
			}
			canonical = append(canonical, value)
		}
	}
	digest := sha256.Sum256(canonical)
	return s.repo.UpdatePreferencesCommand(ctx, actorPTID, key, digest[:], observedRevision, updates)
}

func validatePreferenceUpdates(observedRevision uint64, updates []domain.NotificationPreferencePatch) error {
	if observedRevision == 0 {
		return ErrPreferenceRevisionRequired
	}
	if len(updates) == 0 {
		return ErrEmptyPreferenceMutation
	}
	categories := make(map[int32]struct{}, len(updates))
	for _, update := range updates {
		if update.Category < domain.CategorySocial || update.Category > domain.CategoryTask {
			return ErrInvalidPreferenceCategory
		}
		if _, exists := categories[update.Category]; exists {
			return ErrDuplicatePreferenceCategory
		}
		categories[update.Category] = struct{}{}
	}
	return nil
}

func (s *Service) RegisterPush(
	authenticatedDeviceID string,
	input domain.RegisterPushDeviceInput,
) (domain.RegisterPushDeviceResult, error) {
	if err := validatePushMutationIdentity(
		input.RequestID,
		input.ActorPTID,
		input.DeviceID,
		authenticatedDeviceID,
		input.LifecycleGeneration,
		input.AppInstallEpochSHA256,
	); err != nil {
		return domain.RegisterPushDeviceResult{}, err
	}
	bindingBytes, err := canonicalPushBinding(input.Binding)
	if err != nil {
		return domain.RegisterPushDeviceResult{}, err
	}
	defer clear(bindingBytes)
	if input.Environment != domain.PushEnvironmentDevelopment &&
		input.Environment != domain.PushEnvironmentProduction {
		return domain.RegisterPushDeviceResult{}, ErrPushRequestInvalid
	}
	if s.protector == nil {
		return domain.RegisterPushDeviceResult{}, ErrPushCredentialUnavailable
	}
	protected, err := s.protector.Protect(
		input.ActorPTID,
		input.DeviceID,
		input.Binding.Channel,
		input.Environment,
		input.AppInstallEpochSHA256,
		bindingBytes,
	)
	if err != nil {
		return domain.RegisterPushDeviceResult{}, fmt.Errorf(
			"%w: %v",
			ErrPushCredentialUnavailable,
			err,
		)
	}
	requestSHA256 := registerPushRequestSHA256(input, bindingBytes)
	return s.repo.RegisterPush(input, protected, requestSHA256[:])
}

func (s *Service) UnregisterPush(
	authenticatedDeviceID string,
	input domain.UnregisterPushDeviceInput,
) (domain.UnregisterPushDeviceResult, error) {
	if err := validatePushMutationIdentity(
		input.RequestID,
		input.ActorPTID,
		input.DeviceID,
		authenticatedDeviceID,
		input.LifecycleGeneration,
		input.AppInstallEpochSHA256,
	); err != nil {
		return domain.UnregisterPushDeviceResult{}, err
	}
	if !validBoundedValue(input.RegistrationID, 64) {
		return domain.UnregisterPushDeviceResult{}, ErrPushRequestInvalid
	}
	requestSHA256 := unregisterPushRequestSHA256(input)
	return s.repo.UnregisterPush(input, requestSHA256[:])
}

func (s *Service) ListPushRegistrations(actorPTID string) ([]domain.PushRegistration, error) {
	if !validBoundedValue(actorPTID, 255) {
		return nil, ErrPushRequestInvalid
	}
	return s.repo.ListPushRegistrations(actorPTID)
}

func validatePushMutationIdentity(
	requestID string,
	actorPTID string,
	deviceID string,
	authenticatedDeviceID string,
	lifecycleGeneration uint64,
	appInstallEpochSHA256 []byte,
) error {
	if !validBoundedValue(actorPTID, 255) ||
		!validBoundedValue(deviceID, 128) ||
		!validBoundedValue(authenticatedDeviceID, 128) ||
		deviceID != authenticatedDeviceID {
		return ErrPushDeviceMismatch
	}
	if !validBoundedValue(requestID, 64) {
		return ErrPushRequestInvalid
	}
	if _, err := ulid.ParseStrict(requestID); err != nil {
		return ErrPushRequestInvalid
	}
	if lifecycleGeneration == 0 || len(appInstallEpochSHA256) != sha256.Size {
		return ErrPushRequestInvalid
	}
	return nil
}

func canonicalPushBinding(binding domain.PushProviderBinding) ([]byte, error) {
	var fields [][]byte
	switch binding.Channel {
	case domain.PushChannelAPNS:
		if len(binding.APNSToken) != 32 ||
			!validBoundedValue(binding.APNSTopic, 255) ||
			binding.FCMToken != "" ||
			binding.UnifiedEndpoint != "" ||
			len(binding.UnifiedP256DH) != 0 ||
			len(binding.UnifiedAuth) != 0 {
			return nil, ErrPushRequestInvalid
		}
		fields = [][]byte{binding.APNSToken, []byte(binding.APNSTopic)}
	case domain.PushChannelFCM:
		if !validBoundedValue(binding.FCMToken, 4096) ||
			len(binding.APNSToken) != 0 ||
			binding.APNSTopic != "" ||
			binding.UnifiedEndpoint != "" ||
			len(binding.UnifiedP256DH) != 0 ||
			len(binding.UnifiedAuth) != 0 {
			return nil, ErrPushRequestInvalid
		}
		fields = [][]byte{[]byte(binding.FCMToken)}
	case domain.PushChannelUnifiedPush:
		endpoint, err := url.Parse(binding.UnifiedEndpoint)
		if err != nil ||
			endpoint.Scheme != "https" ||
			endpoint.Host == "" ||
			len(binding.UnifiedEndpoint) > 4096 ||
			len(binding.UnifiedP256DH) != 65 ||
			len(binding.UnifiedAuth) != 16 ||
			len(binding.APNSToken) != 0 ||
			binding.APNSTopic != "" ||
			binding.FCMToken != "" {
			return nil, ErrPushRequestInvalid
		}
		fields = [][]byte{
			[]byte(binding.UnifiedEndpoint),
			binding.UnifiedP256DH,
			binding.UnifiedAuth,
		}
	default:
		return nil, ErrPushRequestInvalid
	}

	result := make([]byte, 4)
	binary.BigEndian.PutUint32(result, uint32(binding.Channel))
	for _, field := range fields {
		if len(field) > 4096 {
			return nil, ErrPushRequestInvalid
		}
		result = appendLengthPrefixed(result, field)
	}
	return result, nil
}

func registerPushRequestSHA256(
	input domain.RegisterPushDeviceInput,
	binding []byte,
) [sha256.Size]byte {
	canonical := make([]byte, 0, 256+len(binding))
	canonical = appendLengthPrefixed(canonical, []byte("register-push/v1"))
	canonical = appendLengthPrefixed(canonical, []byte(input.RequestID))
	canonical = appendLengthPrefixed(canonical, []byte(input.ActorPTID))
	canonical = appendLengthPrefixed(canonical, []byte(input.DeviceID))
	canonical = appendUint64(canonical, input.LifecycleGeneration)
	canonical = appendLengthPrefixed(canonical, input.AppInstallEpochSHA256)
	canonical = appendUint64(canonical, uint64(input.Environment))
	canonical = appendLengthPrefixed(canonical, binding)
	return sha256.Sum256(canonical)
}

func unregisterPushRequestSHA256(
	input domain.UnregisterPushDeviceInput,
) [sha256.Size]byte {
	canonical := make([]byte, 0, 256)
	canonical = appendLengthPrefixed(canonical, []byte("unregister-push/v1"))
	canonical = appendLengthPrefixed(canonical, []byte(input.RequestID))
	canonical = appendLengthPrefixed(canonical, []byte(input.ActorPTID))
	canonical = appendLengthPrefixed(canonical, []byte(input.DeviceID))
	canonical = appendUint64(canonical, input.LifecycleGeneration)
	canonical = appendLengthPrefixed(canonical, []byte(input.RegistrationID))
	canonical = appendLengthPrefixed(canonical, input.AppInstallEpochSHA256)
	return sha256.Sum256(canonical)
}

func appendLengthPrefixed(target []byte, value []byte) []byte {
	var size [4]byte
	binary.BigEndian.PutUint32(size[:], uint32(len(value)))
	target = append(target, size[:]...)
	return append(target, value...)
}

func appendUint64(target []byte, value uint64) []byte {
	var encoded [8]byte
	binary.BigEndian.PutUint64(encoded[:], value)
	return append(target, encoded[:]...)
}

func validBoundedValue(value string, limit int) bool {
	return value != "" &&
		len(value) <= limit &&
		strings.TrimSpace(value) == value
}
