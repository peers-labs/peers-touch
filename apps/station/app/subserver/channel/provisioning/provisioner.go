package provisioning

import (
	"context"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/channel/model"
)

// botResult is the internal creation result including the secret; only the
// non-secret BotSummary is exposed to poll responses.
type botResult struct {
	appID               string
	appSecret           string
	appName             string
	avatarURL           string
	ownerProviderUserID string
	releaseVersionID    string
	online              bool
	authentication      model.ChannelAppAuthentication
}

type AuthenticationError struct{ Err error }

func (e *AuthenticationError) Error() string { return e.Err.Error() }
func (e *AuthenticationError) Unwrap() error { return e.Err }

func (r botResult) summary(openBase string) *BotSummary {
	return &BotSummary{
		AppID:               r.appID,
		AppName:             r.appName,
		AvatarURL:           r.avatarURL,
		ConsoleURL:          strings.TrimRight(openBase, "/") + "/app/" + r.appID,
		OwnerProviderUserID: r.ownerProviderUserID,
		ReleaseVersionID:    r.releaseVersionID,
		PublishedOnline:     r.online,
		Authentication:      r.authentication,
	}
}

// createBotWithClient runs the full developer-console setup with an
// authenticated client (jar already holding the QR-login session cookies).
func createBotWithClient(
	ctx context.Context,
	cfg Config,
	httpc *http.Client,
	appName, appDescription string,
) (*botResult, error) {
	appName = strings.TrimSpace(appName)
	if appName == "" {
		appName = cfg.DefaultAppName
	}
	if appName == "" {
		appName = "Peers Assistant"
	}
	appDescription = strings.TrimSpace(appDescription)
	if appDescription == "" {
		appDescription = "Personal AI assistant"
	}
	establishWS := cfg.wsEstablish
	consoleSleep := cfg.consoleSleep
	if consoleSleep == nil {
		consoleSleep = time.Sleep
	}
	dev := newDeveloperClient(cfg.OpenBase, httpc)
	dev.establishWS = establishWS
	dev.sleep = consoleSleep
	if err := dev.fetchCSRF(ctx); err != nil {
		return nil, err
	}

	appID := cfg.ResumeAppID
	avatarURL := cfg.AvatarURL
	var err error
	if appID == "" {
		if cfg.AvatarDataURL != "" {
			avatarURL, err = dev.uploadAvatar(ctx, cfg.AvatarDataURL)
			if err != nil {
				return nil, err
			}
		}
		appID, err = dev.createApp(ctx, appName, appDescription, avatarURL)
		if err != nil {
			return nil, err
		}
	}
	result := &botResult{appID: appID, appName: appName, avatarURL: avatarURL, releaseVersionID: cfg.ResumeVersionID}
	dev.releaseVersionID = cfg.ResumeVersionID
	// The release identity is persisted when the version is created and
	// before commit; the immediate OnIdentity below still saves AppID first.
	dev.onRelease = func(versionID string) error {
		result.releaseVersionID = versionID
		if cfg.OnIdentity != nil {
			return cfg.OnIdentity(result.summary(cfg.OpenBase))
		}
		return nil
	}

	// Persist the application identity before any fallible configuration step.
	if cfg.OnIdentity != nil {
		if err := cfg.OnIdentity(result.summary(cfg.OpenBase)); err != nil {
			return result, err
		}
	}
	if cfg.ResolveAuthentication == nil {
		return result, &AuthenticationError{Err: fmt.Errorf("Lark authentication plugin is unavailable")}
	}
	request := &model.ResolveChannelAuthenticationRequest{
		AppId: appID, Authentication: cfg.Authentication, ConfigurationOnly: true,
		AutoAuthentication: cfg.AutoAuthentication,
	}
	if cfg.AutoAuthentication {
		methods, policyErr := dev.authenticationMethods(ctx, appID)
		if policyErr != nil {
			return result, policyErr
		}
		request.AppAuthMethods = methods
	}
	resolved, err := cfg.ResolveAuthentication(ctx, request)
	if err != nil {
		return result, &AuthenticationError{Err: err}
	}
	mode := resolved.GetAuthentication()
	result.authentication = mode
	if cfg.OnIdentity != nil {
		if err := cfg.OnIdentity(result.summary(cfg.OpenBase)); err != nil {
			return result, err
		}
	}
	if mode == model.ChannelAppAuthentication_CHANNEL_APP_AUTHENTICATION_APP_SECRET {
		result.appSecret, err = dev.getAppSecret(ctx, appID)
		if err != nil {
			return result, err
		}
	}
	resolved, err = cfg.ResolveAuthentication(ctx, &model.ResolveChannelAuthenticationRequest{
		AppId: appID, AppSecret: result.appSecret, Authentication: mode,
	})
	if err != nil {
		return result, &AuthenticationError{Err: err}
	}
	credential := &model.CredentialResponse{
		AppId: appID, AppSecret: result.appSecret, Authentication: mode, ServiceIdentity: resolved.GetServiceIdentity(),
	}
	if cfg.OpenSetupConnection != nil {
		dev.establishWS = func(ctx context.Context, _, _ string) (func(), error) {
			cleanup, err := cfg.OpenSetupConnection(ctx, credential, cfg.WSBase)
			if err != nil {
				return nil, &AuthenticationError{Err: err}
			}
			return cleanup, nil
		}
	}
	if cfg.ExistingApp {
		if cfg.ValidateApplication == nil {
			return result, fmt.Errorf("Lark authentication plugin is unavailable")
		}
		check, err := cfg.ValidateApplication(ctx, &model.ValidateChannelAppRequest{
			ProviderKind: "lark", ProviderAppId: appID, AppSecret: result.appSecret,
			Authentication: mode, Domain: cfg.WSBase,
		})
		if err != nil {
			return result, err
		}
		if !check.GetValid() {
			return result, fmt.Errorf("existing application needs configuration in its console: %s", check.GetErrorMessage())
		}
		result.online = true
		result.avatarURL = check.GetAvatarUrl()
		return result, nil
	}
	if cfg.ResumeVersionID != "" {
		// The submitted release already contains this setup's configuration.
		// Rewriting the draft here would make a different publication necessary.
		if dev.establishWS != nil {
			cleanup, err := dev.establishWS(ctx, appID, result.appSecret)
			if err != nil {
				return result, err
			}
			if cleanup != nil {
				cleanup()
			}
		}
		outcome, ownerProviderUserID, err := dev.publish(ctx, appID)
		result.ownerProviderUserID = ownerProviderUserID
		result.online = err == nil && outcome == publishOnline
		return result, err
	}
	if err := dev.enableBot(ctx, appID); err != nil {
		return result, err
	}
	if err := dev.importScopes(ctx, appID); err != nil {
		return result, err
	}
	if err := dev.setLongConnection(ctx, appID, result.appSecret); err != nil {
		return result, err
	}
	if err := dev.subscribePrivateMessage(ctx, appID); err != nil {
		return result, err
	}

	outcome, ownerProviderUserID, err := dev.publish(ctx, appID)
	if err != nil {
		return result, err
	}
	result.ownerProviderUserID = ownerProviderUserID
	result.online = outcome == publishOnline
	return result, nil
}
