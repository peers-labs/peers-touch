package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/channel/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/channel/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/channel/provisioning"
	"github.com/peers-labs/peers-touch/station/app/subserver/channel/secret"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

type provisioningManager interface {
	Start(context.Context, string, string, string, ...provisioning.StartOptions) (*provisioning.QRStart, error)
	Poll(context.Context, string) *provisioning.PollResult
	Continue(context.Context, string, string, string, string) error
	SnapshotCredential(string) (provisioning.Credential, *provisioning.BotSummary, bool)
	CommitCredential(string)
	Cancel(string) bool
}

type ProvisioningStepView struct {
	ID     string
	Label  string
	Status string
	Detail string
}

type ProvisioningView struct {
	JobID          string
	SessionID      string
	Status         string
	Bot            *provisioning.BotSummary
	ConsoleURL     string
	ErrorMessage   string
	RecoveryAction string
	Steps          []ProvisioningStepView
	provisioning.AccountSnapshot
	Authentication model.ChannelAppAuthentication
}

type ProvisioningCoordinator struct {
	db       *gorm.DB
	manager  provisioningManager
	secrets  *secret.Service
	bindings *BindingService
	runtime  *RuntimeHost
	now      func() time.Time
}

type AccountLoginOptions struct {
	RestoreOnly bool
	ForceLogin  bool
}

func NewProvisioningCoordinator(
	db *gorm.DB,
	manager provisioningManager,
	secrets *secret.Service,
	bindings *BindingService,
	runtime *RuntimeHost,
) *ProvisioningCoordinator {
	return &ProvisioningCoordinator{
		db: db, manager: manager, secrets: secrets,
		bindings: bindings, runtime: runtime,
		now: func() time.Time { return time.Now().UTC() },
	}
}

func (c *ProvisioningCoordinator) Start(
	ctx context.Context,
	actorPTID, appName, description, region string,
	authentication model.ChannelAppAuthentication,
	jobID string,
	accountOptions ...AccountLoginOptions,
) (*provisioning.QRStart, string, error) {
	actorPTID = strings.TrimSpace(actorPTID)
	if actorPTID == "" {
		return nil, "", fmt.Errorf("%w: actor is required", ErrInvalidBinding)
	}
	appName = strings.TrimSpace(appName)
	if appName == "" {
		appName = "Peers Lark Assistant"
	}
	region = normalizedRegion(region, "")
	mode := normalizedAuthentication(int32(authentication))
	if !validAuthentication(mode) {
		err := fmt.Errorf("invalid authentication")
		return nil, "", err
	}
	now := c.now()
	var options AccountLoginOptions
	if len(accountOptions) > 0 {
		options = accountOptions[0]
	}
	var savedLogin []byte
	if c.secrets != nil {
		records, err := c.secrets.List(ctx, actorPTID)
		if err != nil {
			return nil, "", err
		}
		for _, record := range records {
			if record.Purpose != secret.PurposeChannel || record.Name != "lark-console-login" {
				continue
			}
			if options.ForceLogin {
				if err := c.secrets.Delete(ctx, actorPTID, record.Purpose, record.ID); err != nil {
					return nil, "", err
				}
			} else if record.ExpiresAt == nil || now.Before(*record.ExpiresAt) {
				savedLogin, err = c.secrets.Get(ctx, actorPTID, record.Purpose, record.ID)
				if err != nil {
					return nil, "", err
				}
			}
		}
	}
	if options.RestoreOnly && len(savedLogin) == 0 {
		return &provisioning.QRStart{}, "", nil
	}
	job := persistence.ChannelProvisioningJob{
		ID: newBindingID(), ActorPTID: actorPTID,
		Region: region, AppName: appName,
		Authentication: int32(mode),
		AppDescription: strings.TrimSpace(description),
		Status:         "wait_scan", Step: "scan", ExpiresAt: now.Add(24 * time.Hour),
		CreatedAt: now, UpdatedAt: now,
	}
	if jobID != "" {
		existing, err := c.loadJob(ctx, actorPTID, jobID, "")
		if err != nil {
			return nil, "", err
		}
		if existing.Status == "committed" || existing.Status == "cancelled" || now.After(existing.ExpiresAt) {
			return nil, "", fmt.Errorf("%w: this setup cannot be resumed", ErrInvalidBinding)
		}
		if existing.Region != region {
			return nil, "", fmt.Errorf("%w: retry must use the original platform", ErrInvalidBinding)
		}
		job = *existing
		// A failed account revalidation must allow a fresh QR, rather than
		// repeatedly restoring a revoked remote login.
		if job.Status == "failed" && job.Step == "account" {
			savedLogin = nil
		}
	} else {
		if err := c.db.WithContext(ctx).Create(&job).Error; err != nil {
			return nil, "", fmt.Errorf("create provisioning job: %w", err)
		}
	}
	start, err := c.manager.Start(ctx, job.AppName, job.AppDescription, job.Region, provisioning.StartOptions{
		Authentication: normalizedAuthentication(job.Authentication), AppID: job.ProviderAppID, PreviousSessionID: job.SessionID,
		ReleaseVersionID: job.ReleaseVersionID,
		ExistingApp:      job.AppMode == "existing",
		AvatarDataURL:    job.AvatarDataURL, AvatarURL: job.AvatarURL,

		LoginSession: savedLogin,
		OnAccount: func(raw []byte, accountRegion string) error {
			saveCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
			defer cancel()
			expires := c.now().Add(30 * 24 * time.Hour)
			if c.secrets != nil {
				if _, err := c.secrets.Put(saveCtx, secret.PutInput{
					ActorPTID: actorPTID, Purpose: secret.PurposeChannel,
					Name: "lark-console-login", Plaintext: raw, ExpiresAt: &expires,
				}); err != nil {
					return fmt.Errorf("save developer login: %w", err)
				}
			}
			return c.updateJob(saveCtx, job.ID, map[string]any{"region": accountRegion, "updated_at": c.now()})
		},
		OnIdentity: func(bot *provisioning.BotSummary) error {
			saveCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
			defer cancel()
			updates := map[string]any{"provider_app_id": bot.AppID, "app_name": bot.AppName, "avatar_url": bot.AvatarURL, "avatar_data_url": "", "console_url": bot.ConsoleURL, "updated_at": c.now()}
			if bot.Authentication != 0 {
				updates["authentication"] = int32(bot.Authentication)
			}
			if bot.ReleaseVersionID != "" {
				updates["release_version_id"] = bot.ReleaseVersionID
			}
			result := c.db.WithContext(saveCtx).Model(&persistence.ChannelProvisioningJob{}).
				Where("id = ? AND actor_ptid = ? AND status NOT IN ?", job.ID, actorPTID, []string{"cancelled", "committed"}).
				Updates(updates)
			if result.Error != nil {
				return result.Error
			}
			if result.RowsAffected != 1 {
				return context.Canceled
			}
			return nil
		},
	})
	if err != nil {
		_ = c.updateJob(ctx, job.ID, map[string]any{"status": "failed", "error_message": redactDiagnostic(err.Error())})
		return nil, "", err
	}
	// The persisted callback outlives this HTTP request. Give it the setup
	// context owned by Manager, not the request cancellation.
	if err := c.updateJob(ctx, job.ID, map[string]any{
		"session_id": start.SessionID, "status": "wait_scan", "step": "scan",
		"error_message": "", "updated_at": c.now(),
	}); err != nil {
		c.manager.Cancel(start.SessionID)
		return nil, "", err
	}
	return start, job.ID, nil
}

func (c *ProvisioningCoordinator) Continue(ctx context.Context, actorPTID, jobID, sessionID, appID, appName, avatarDataURL string) error {
	job, err := c.loadJob(ctx, actorPTID, jobID, sessionID)
	if err != nil {
		return err
	}
	if job.Status != "account_ready" || c.now().After(job.ExpiresAt) {
		return fmt.Errorf("%w: sign in before selecting an application", ErrInvalidBinding)
	}
	if job.ProviderAppID != "" || job.AvatarDataURL != "" {
		avatarDataURL = job.AvatarDataURL
	} else {
		if strings.TrimSpace(appID) != "" && avatarDataURL != "" {
			return fmt.Errorf("%w: an existing application's avatar cannot be changed during connection", ErrInvalidBinding)
		}
		if err := provisioning.ValidateAvatarDataURL(avatarDataURL); err != nil {
			return fmt.Errorf("%w: %s", ErrInvalidBinding, err)
		}
	}
	// Reserve this action before background work; concurrent clicks cannot
	// replace its app choice. Manager validates membership before doing writes.
	mode := job.AppMode
	if job.ProviderAppID == "" {
		mode = "managed"
		if strings.TrimSpace(appID) != "" {
			mode = "existing"
		}
	}
	result := c.db.WithContext(ctx).Model(&persistence.ChannelProvisioningJob{}).
		Where("id = ? AND actor_ptid = ? AND status = ?", job.ID, actorPTID, "account_ready").
		Updates(map[string]any{"status": "provisioning", "step": "create_app", "app_mode": mode, "avatar_data_url": avatarDataURL, "error_message": "", "updated_at": c.now()})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != 1 {
		return fmt.Errorf("%w: application check already started", ErrInvalidBinding)
	}
	if err := c.manager.Continue(ctx, job.SessionID, appID, appName, avatarDataURL); err != nil {
		// Keep the actionable reason in the same durable job. A cancelled
		// session must not be revived by a late continuation failure.
		rollback := c.db.WithContext(context.WithoutCancel(ctx)).Model(&persistence.ChannelProvisioningJob{}).
			Where("id = ? AND actor_ptid = ? AND session_id = ? AND status = ?", job.ID, actorPTID, job.SessionID, "provisioning").
			Updates(map[string]any{"status": "account_ready", "step": "select_app",
				"app_mode": job.AppMode, "avatar_data_url": job.AvatarDataURL,
				"error_message": redactDiagnostic(err.Error()), "updated_at": c.now()})
		if rollback.Error != nil {
			return errors.Join(err, fmt.Errorf("save app-check failure: %w", rollback.Error))
		}
		return err
	}
	return nil
}

func (c *ProvisioningCoordinator) Poll(
	ctx context.Context,
	actorPTID, jobID, sessionID string,
) (ProvisioningView, error) {
	job, err := c.loadJob(ctx, actorPTID, jobID, sessionID)
	if err != nil {
		return ProvisioningView{}, err
	}
	if job.Status == "committed" || job.Status == "cancelled" {
		return c.jobView(job, nil), nil
	}
	if c.now().After(job.ExpiresAt) {
		_ = c.updateJob(ctx, job.ID, map[string]any{
			"status": "expired", "step": "expired", "updated_at": c.now(),
		})
		job.Status = "expired"
		job.Step = "expired"
		return c.jobView(job, nil), nil
	}
	result := c.manager.Poll(ctx, job.SessionID)
	if result.Status == provisioning.StatusNotFound {
		if job.CredentialSecretID != "" {
			return c.jobView(job, nil), nil
		}
		job.Status = "reauth_required"
		job.Step = "scan"
		job.ErrorMessage = "The login session ended. Scan again to continue the same setup."
		_ = c.updateJob(ctx, job.ID, map[string]any{
			"status": job.Status, "step": job.Step,
			"error_message": job.ErrorMessage, "updated_at": c.now(),
		})
		return c.jobView(job, nil), nil
	}
	updates := map[string]any{"updated_at": c.now()}
	previousSecretID := job.CredentialSecretID
	newSecretID := ""
	switch result.Status {
	case provisioning.StatusPending:
		updates["status"], updates["step"] = "wait_scan", "scan"
	case provisioning.StatusScanned:
		updates["status"], updates["step"] = "phone_confirm", "confirm_identity"
	case provisioning.StatusAccountLoading:
		updates["status"], updates["step"] = "account_loading", "account"
	case provisioning.StatusAccountReady:
		updates["status"], updates["step"] = "account_ready", "select_app"
	case provisioning.StatusProcessing:
		updates["status"], updates["step"] = "provisioning", "create_app"
	case provisioning.StatusSuccess:
		updates["status"], updates["step"] = "ready", "ready"
	case provisioning.StatusReviewRequired:
		updates["status"], updates["step"] = "wait_admin", "publish"
		updates["error_message"] = redactDiagnostic(result.Error)
	case provisioning.StatusIdentityRequired:
		updates["status"], updates["step"] = "wait_identity", "permissions"
		updates["error_message"] = redactDiagnostic(result.Error)
	case provisioning.StatusExpired:
		updates["status"], updates["step"] = "reauth_required", "scan"
	case provisioning.StatusError:
		updates["status"], updates["step"] = "failed", job.Step
		if job.Step == "create_app" && result.Bot != nil {
			updates["step"] = "permissions"
		}
		updates["error_message"] = redactDiagnostic(result.Error)
	}
	if result.Bot != nil {
		if result.Bot.ReleaseVersionID != "" {
			updates["release_version_id"] = result.Bot.ReleaseVersionID
			job.ReleaseVersionID = result.Bot.ReleaseVersionID
		}
		if result.Bot.Authentication != 0 {
			updates["authentication"] = int32(result.Bot.Authentication)
			job.Authentication = int32(result.Bot.Authentication)
		}
		updates["provider_app_id"] = result.Bot.AppID
		updates["app_name"] = result.Bot.AppName
		updates["avatar_url"] = result.Bot.AvatarURL
		updates["avatar_data_url"] = ""
		updates["owner_provider_user_id"] = result.Bot.OwnerProviderUserID
		updates["console_url"] = result.Bot.ConsoleURL
		job.ProviderAppID = result.Bot.AppID
		job.AppName = result.Bot.AppName
		job.AvatarURL, job.AvatarDataURL = result.Bot.AvatarURL, ""
		job.OwnerProviderUserID = result.Bot.OwnerProviderUserID
		job.ConsoleURL = result.Bot.ConsoleURL
	}
	if credential, _, ok := c.manager.SnapshotCredential(job.SessionID); ok &&
		job.CredentialSecretID == "" && normalizedAuthentication(job.Authentication) == model.ChannelAppAuthentication_CHANNEL_APP_AUTHENTICATION_APP_SECRET && credential.AppSecret != "" {
		expires := job.ExpiresAt
		secretID, sealErr := c.secrets.Put(ctx, secret.PutInput{
			ActorPTID: job.ActorPTID, Purpose: secret.PurposeChannel,
			// Put upserts by name. A losing poll may delete only its own
			// allocation, never a secret another poll attached to this job.
			Name:      "provisioning:" + job.ID + ":" + randomToken(16),
			Plaintext: encodeCredentialPayload(credential.AppID, credential.AppSecret),
			ExpiresAt: &expires,
		})
		if sealErr != nil {
			return ProvisioningView{}, fmt.Errorf("seal provisioning credential: %w", sealErr)
		}
		updates["credential_secret_id"] = secretID
		job.CredentialSecretID = secretID
		newSecretID = secretID
	}
	save := c.db.WithContext(ctx).Model(&persistence.ChannelProvisioningJob{}).
		Where("id = ? AND session_id = ? AND status = ? AND credential_secret_id = ? AND status NOT IN ? "+
			"AND (reservation_token = '' OR reservation_expires < ?)",
			job.ID, job.SessionID, job.Status, previousSecretID, []string{"cancelled", "committed"}, c.now()).
		Updates(updates)
	if save.Error != nil || save.RowsAffected != 1 {
		if newSecretID != "" {
			_ = c.secrets.Delete(context.WithoutCancel(ctx), actorPTID, secret.PurposeChannel, newSecretID)
		}
		if save.Error != nil {
			return ProvisioningView{}, save.Error
		}
		if latest, reloadErr := c.loadJob(ctx, actorPTID, job.ID, ""); reloadErr == nil {
			return c.jobView(latest, nil), nil
		}
		return ProvisioningView{}, context.Canceled
	}
	if value, ok := updates["status"].(string); ok {
		job.Status = value
	}
	if value, ok := updates["step"].(string); ok {
		job.Step = value
	}
	if value, ok := updates["error_message"].(string); ok {
		job.ErrorMessage = value
	}
	view := c.jobView(job, result.Bot)
	view.AccountSnapshot = result.AccountSnapshot
	return view, nil
}

func (c *ProvisioningCoordinator) Confirm(
	ctx context.Context,
	actorPTID, jobID, sessionID string,
	input CreateBindingInput,
) (BindingView, bool, error) {
	job, err := c.loadJob(ctx, actorPTID, jobID, sessionID)
	if err != nil {
		return BindingView{}, false, err
	}
	if job.BindingID != "" {
		view, err := c.bindings.Get(ctx, actorPTID, job.BindingID)
		return view, true, err
	}
	mode := normalizedAuthentication(job.Authentication)
	if job.Status != "ready" || job.ProviderAppID == "" || (mode == model.ChannelAppAuthentication_CHANNEL_APP_AUTHENTICATION_APP_SECRET && job.CredentialSecretID == "") {
		return BindingView{}, false, fmt.Errorf("%w: provisioning job is not ready", ErrInvalidBinding)
	}
	reservation := randomToken(16)
	reservationExpiry := c.now().Add(2 * time.Minute)
	result := c.db.WithContext(ctx).Model(&persistence.ChannelProvisioningJob{}).
		Where(
			"id = ? AND actor_ptid = ? AND binding_id = '' AND status = ? "+
				"AND (reservation_token = '' OR reservation_expires < ?)",
			job.ID, actorPTID, "ready", c.now(),
		).
		Updates(map[string]any{
			"reservation_token":   reservation,
			"reservation_expires": reservationExpiry,
			"updated_at":          c.now(),
		})
	if result.Error != nil {
		return BindingView{}, false, result.Error
	}
	if result.RowsAffected != 1 {
		reloaded, loadErr := c.loadJob(ctx, actorPTID, jobID, sessionID)
		if loadErr == nil && reloaded.BindingID != "" {
			view, getErr := c.bindings.Get(ctx, actorPTID, reloaded.BindingID)
			return view, true, getErr
		}
		return BindingView{}, false, fmt.Errorf("%w: provisioning confirmation is in progress", ErrInvalidBinding)
	}
	release := func() {
		_ = c.db.WithContext(context.WithoutCancel(ctx)).
			Model(&persistence.ChannelProvisioningJob{}).
			Where("id = ? AND reservation_token = ?", job.ID, reservation).
			Updates(map[string]any{
				"reservation_token": "", "reservation_expires": nil,
				"updated_at": c.now(),
			}).Error
	}
	credential := CredentialPayload{AppID: job.ProviderAppID}
	if input.Domain == "" || input.Domain == "https://open.feishu.cn" || input.Domain == "https://open.larksuite.com" {
		input.Domain = "https://open.feishu.cn"
		if job.Region == "lark" {
			input.Domain = "https://open.larksuite.com"
		}
	}
	if mode == model.ChannelAppAuthentication_CHANNEL_APP_AUTHENTICATION_APP_SECRET {
		raw, err := c.secrets.Get(ctx, actorPTID, secret.PurposeChannel, job.CredentialSecretID)
		if err != nil {
			release()
			return BindingView{}, false, err
		}
		if err := json.Unmarshal(raw, &credential); err != nil {
			release()
			return BindingView{}, false, err
		}
	}
	var check *model.ValidateChannelAppResponse
	if c.runtime == nil {
		err = fmt.Errorf("Lark authentication plugin is unavailable")
	} else {
		check, err = c.runtime.ValidateApplication(ctx, &model.ValidateChannelAppRequest{
			ProviderKind: "lark", ProviderAppId: credential.AppID, AppSecret: credential.AppSecret,
			Authentication: mode, Domain: input.Domain, Region: job.Region,
		})
		if err == nil && !check.GetValid() {
			err = fmt.Errorf("%w: %s", ErrInvalidBinding, check.GetErrorMessage())
		}
	}
	if err != nil {
		release()
		status := "failed"
		if mode == model.ChannelAppAuthentication_CHANNEL_APP_AUTHENTICATION_CLIENT_ASSERTION {
			status = "wait_identity"
		}
		_ = c.updateJob(context.WithoutCancel(ctx), job.ID, map[string]any{"status": status, "step": "permissions", "error_message": redactDiagnostic(err.Error())})
		return BindingView{}, false, err
	}
	input.ActorPTID = actorPTID
	input.ProviderAppID = credential.AppID
	input.AppSecret = credential.AppSecret
	input.Authentication = mode
	input.ServiceIdentity = check.GetServiceIdentity()
	input.AvatarURL = check.GetAvatarUrl()
	if input.AvatarURL == "" {
		input.AvatarURL = job.AvatarURL
	}
	input.Region = job.Region
	input.AppMode = job.AppMode
	if input.AppMode == "" {
		input.AppMode = "managed"
	}
	input.OwnerProviderUserID = job.OwnerProviderUserID
	if strings.TrimSpace(input.Name) == "" {
		input.Name = job.AppName
	}
	view, err := c.bindings.Create(ctx, input)
	if err != nil {
		release()
		return BindingView{}, false, err
	}
	now := c.now()
	err = c.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var locked persistence.ChannelProvisioningJob
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("id = ? AND reservation_token = ?", job.ID, reservation).
			First(&locked).Error; err != nil {
			return err
		}
		return tx.Model(&locked).Updates(map[string]any{
			"binding_id": view.ID, "status": "committed", "step": "complete",
			"reservation_token": "", "reservation_expires": nil,
			"updated_at": now,
		}).Error
	})
	if err != nil {
		release()
		return BindingView{}, false, err
	}
	c.manager.CommitCredential(job.SessionID)
	if job.CredentialSecretID != "" {
		_ = c.secrets.Delete(context.WithoutCancel(ctx), actorPTID, secret.PurposeChannel, job.CredentialSecretID)
	}
	if view.Enabled && c.runtime != nil {
		if startErr := c.runtime.StartBinding(ctx, view.ID); startErr != nil {
			_ = c.bindings.SetConnectionState(
				context.WithoutCancel(ctx), view.ID,
				BindingStateFailed, startErr.Error(),
			)
			view, _ = c.bindings.Get(ctx, actorPTID, view.ID)
		}
	}
	return view, false, nil
}

func (c *ProvisioningCoordinator) Cancel(
	ctx context.Context,
	actorPTID, jobID, sessionID string,
) error {
	job, err := c.loadJob(ctx, actorPTID, jobID, sessionID)
	if err != nil {
		return err
	}
	for attempt := 0; attempt < 3; attempt++ {
		if job.BindingID != "" || job.Status == "committed" {
			return fmt.Errorf("%w: committed provisioning cannot be cancelled", ErrInvalidBinding)
		}
		if job.Status == "cancelled" {
			return nil
		}
		// Detach exactly the credential in this snapshot. If a poll attaches
		// after the read, reload it before cancellation can clear its reference.
		result := c.db.WithContext(ctx).Model(&persistence.ChannelProvisioningJob{}).
			Where("id = ? AND actor_ptid = ? AND session_id = ? AND status = ? AND credential_secret_id = ? "+
				"AND binding_id = '' AND (reservation_token = '' OR reservation_expires < ?)",
				job.ID, job.ActorPTID, job.SessionID, job.Status, job.CredentialSecretID, c.now()).
			Updates(map[string]any{"status": "cancelled", "step": "cancelled", "credential_secret_id": "", "avatar_data_url": "", "updated_at": c.now()})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected == 1 {
			c.manager.Cancel(job.SessionID)
			if job.CredentialSecretID != "" {
				_ = c.secrets.Delete(
					context.WithoutCancel(ctx), actorPTID, secret.PurposeChannel, job.CredentialSecretID,
				)
			}
			return nil
		}
		latest, err := c.loadJob(ctx, actorPTID, jobID, job.SessionID)
		if err != nil {
			return err
		}
		if latest.Status == job.Status && latest.CredentialSecretID == job.CredentialSecretID {
			return fmt.Errorf("%w: confirmation is in progress", ErrInvalidBinding)
		}
		job = latest
	}
	return fmt.Errorf("%w: setup changed while cancelling; retry cancellation", ErrInvalidBinding)
}

func (c *ProvisioningCoordinator) loadJob(
	ctx context.Context,
	actorPTID, jobID, sessionID string,
) (*persistence.ChannelProvisioningJob, error) {
	var job persistence.ChannelProvisioningJob
	query := c.db.WithContext(ctx).Where("actor_ptid = ?", strings.TrimSpace(actorPTID))
	if strings.TrimSpace(jobID) != "" {
		query = query.Where("id = ?", strings.TrimSpace(jobID))
		if strings.TrimSpace(sessionID) != "" {
			query = query.Where("session_id = ?", strings.TrimSpace(sessionID))
		}
	} else {
		query = query.Where("session_id = ?", strings.TrimSpace(sessionID))
	}
	err := query.First(&job).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, ErrBindingNotFound
	}
	if err != nil {
		return nil, err
	}
	return &job, nil
}

func (c *ProvisioningCoordinator) updateJob(
	ctx context.Context,
	jobID string,
	updates map[string]any,
) error {
	result := c.db.WithContext(ctx).Model(&persistence.ChannelProvisioningJob{}).
		Where("id = ? AND status NOT IN ?", jobID, []string{"cancelled", "committed"}).Updates(updates)
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != 1 {
		return context.Canceled
	}
	return nil
}

func (c *ProvisioningCoordinator) jobView(
	job *persistence.ChannelProvisioningJob,
	bot *provisioning.BotSummary,
) ProvisioningView {
	view := ProvisioningView{
		JobID: job.ID, SessionID: job.SessionID, Status: job.Status,
		Bot: bot, ConsoleURL: job.ConsoleURL, ErrorMessage: job.ErrorMessage,
		Steps:           provisioningSteps(job.Step, job.Status),
		Authentication:  normalizedAuthentication(job.Authentication),
		AccountSnapshot: provisioning.AccountSnapshot{Region: job.Region},
	}
	if view.Bot == nil && job.ProviderAppID != "" {
		view.Bot = &provisioning.BotSummary{
			AppID: job.ProviderAppID, AppName: job.AppName,
			AvatarURL:           job.AvatarURL,
			ConsoleURL:          job.ConsoleURL,
			OwnerProviderUserID: job.OwnerProviderUserID,
			ReleaseVersionID:    job.ReleaseVersionID,
			PublishedOnline: job.Status == "ready" ||
				job.Status == "committed",
		}
	}
	switch job.Status {
	case "wait_admin":
		view.RecoveryAction = "Approve the release in Lark Developer Console, then check again."
	case "wait_identity":
		view.RecoveryAction = "Bind this App ID to Station's PSM in TSP, configure the deployment runtime identity, then retry."
	case "reauth_required":
		view.RecoveryAction = "Scan again to resume this setup."
	case "failed":
		view.RecoveryAction = "Retry the failed step or use the existing app flow."
	}
	return view
}

func provisioningSteps(current, status string) []ProvisioningStepView {
	definitions := []struct{ id, label string }{
		{"scan", "Confirm identity"},
		{"confirm_identity", "Confirm sign-in on phone"},
		{"account", "Read developer account"},
		{"select_app", "Select application"},
		{"create_app", "Create app identity"},
		{"permissions", "Enable messaging and permissions"},
		{"publish", "Publish app"},
		{"ready", "Verify connection"},
	}
	result := make([]ProvisioningStepView, 0, len(definitions))
	currentIndex := -1
	for index, definition := range definitions {
		if definition.id == current {
			currentIndex = index
			break
		}
	}
	for index, definition := range definitions {
		stepStatus := "pending"
		if index < currentIndex {
			stepStatus = "complete"
		} else if index == currentIndex {
			stepStatus = "active"
		}
		if index == currentIndex && (status == "wait_admin" ||
			status == "wait_identity" || status == "reauth_required" ||
			status == "expired" || status == "cancelled") {
			stepStatus = "waiting"
		}
		if status == "failed" && index == currentIndex {
			stepStatus = "failed"
		}
		if status == "committed" {
			stepStatus = "complete"
		}
		result = append(result, ProvisioningStepView{
			ID: definition.id, Label: definition.label, Status: stepStatus,
		})
	}
	return result
}
