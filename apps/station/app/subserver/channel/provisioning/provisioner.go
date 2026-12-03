package provisioning

import (
	"context"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/channel/larkauth"
	"github.com/peers-labs/peers-touch/station/app/subserver/channel/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/channel/pluginlark"
)

// botResult is the internal creation result including the secret; only the
// non-secret BotSummary is exposed to poll responses.
type botResult struct {
	appID               string
	appSecret           string
	appName             string
	ownerProviderUserID string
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
		ConsoleURL:          strings.TrimRight(openBase, "/") + "/app/" + r.appID,
		OwnerProviderUserID: r.ownerProviderUserID,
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
	if establishWS == nil {
		establishWS = sdkWSEstablisher(cfg.WSBase)
	}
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
	var err error
	if appID == "" {
		appID, err = dev.createApp(ctx, appName, appDescription)
		if err != nil {
			return nil, err
		}
	}
	result := &botResult{appID: appID, appName: appName}
	// Persist the application identity before any fallible configuration step.
	if cfg.OnIdentity != nil {
		if err := cfg.OnIdentity(result.summary(cfg.OpenBase)); err != nil {
			return result, err
		}
	}
	mode, err := larkauth.Normalize(cfg.Authentication)
	if err != nil {
		return result, err
	}
	if cfg.AutoAuthentication {
		onlyAssertion, policyErr := dev.assertionOnly(ctx, appID)
		if policyErr != nil {
			return result, policyErr
		}
		mode = larkauth.Secret
		if onlyAssertion {
			mode = larkauth.Assertion
		}
	}
	result.authentication = mode
	if cfg.OnIdentity != nil {
		if err := cfg.OnIdentity(result.summary(cfg.OpenBase)); err != nil {
			return result, err
		}
	}
	if mode == larkauth.Secret {
		result.appSecret, err = dev.getAppSecret(ctx, appID)
		if err != nil {
			return result, err
		}
	}
	credential := larkauth.Credential{AppID: appID, AppSecret: result.appSecret, Mode: mode}
	if mode == larkauth.Assertion {
		if cfg.ResolveAuthentication == nil {
			return result, &AuthenticationError{Err: fmt.Errorf("Station's Client Assertion provider is unavailable; configure the service identity and App ID / PSM binding")}
		}
		resolved, _, authErr := cfg.ResolveAuthentication(ctx, appID, "", mode)
		if authErr != nil {
			return result, &AuthenticationError{Err: authErr}
		}
		credential = resolved
		dev.establishWS = func(ctx context.Context, _, _ string) (func(), error) {
			ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
			cleanup, err := larkauth.EstablishWS(ctx, credential, cfg.WSBase)
			if err != nil {
				cancel()
				return nil, &AuthenticationError{Err: fmt.Errorf("Client Assertion could not establish a connection; check the App ID / PSM binding, runtime identity and application configuration")}
			}
			return func() { cleanup(); cancel() }, nil
		}
	}
	if cfg.ExistingApp {
		check := pluginlark.ValidateApplication(ctx, credential, cfg.WSBase, "")
		if !check.Valid {
			return result, fmt.Errorf("existing application needs configuration in its console: %s", check.ErrorMessage)
		}
		result.online = true
		return result, nil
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
