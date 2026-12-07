package provisioning

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
)

// Manager owns active QR setup sessions. The coordinator seals authenticated
// account cookies through the existing actor-owned credential service.
type Manager struct {
	cfg      Config
	mu       sync.Mutex
	sessions map[string]*setupSession
}

type setupSession struct {
	mu             sync.Mutex
	login          *loginClient
	flowKey        string
	appName        string
	appDescription string
	cfg            Config

	status     PollStatus
	polling    bool
	processing bool
	completed  bool
	cancelled  bool
	bot        *botResult
	err        string
	expiresAt  time.Time
	timer      *time.Timer
	workCancel context.CancelFunc
	account    AccountSnapshot
}

// NewManager builds a provisioning manager for the given endpoint config.
func NewManager(cfg Config) *Manager {
	if cfg.WWWBase == "" {
		cfg.WWWBase = defaultWWWBase
	}
	return &Manager{cfg: cfg, sessions: map[string]*setupSession{}}
}

// Start begins a QR-login session and returns the token rendered as a QR.
func (m *Manager) Start(
	ctx context.Context,
	appName, appDescription, region string,
	options ...StartOptions,
) (*QRStart, error) {
	cfg := configForRegion(m.cfg, region)
	var option StartOptions
	if len(options) > 0 {
		option = options[0]
	}
	cfg.Authentication, cfg.ResumeAppID, cfg.OnIdentity = option.Authentication, option.AppID, option.OnIdentity
	cfg.ResumeVersionID = option.ReleaseVersionID

	cfg.AvatarDataURL, cfg.AvatarURL = option.AvatarDataURL, option.AvatarURL
	cfg.OnAccount = option.OnAccount
	cfg.ExistingApp, cfg.AutoAuthentication = option.ExistingApp, option.AppID == ""
	if option.PreviousSessionID != "" {
		m.mu.Lock()
		previous := m.sessions[option.PreviousSessionID]
		m.mu.Unlock()
		if previous != nil {
			previous.mu.Lock()
			if previous.completed && !previous.cancelled && previous.account.Account != nil && cfg.ResumeAppID != "" && previous.cfg.ResumeAppID == cfg.ResumeAppID {
				if cfg.ResumeVersionID == "" {
					cfg.ResumeVersionID = previous.cfg.ResumeVersionID
				}
				previous.completed, previous.processing, previous.err = false, true, ""
				previous.status = StatusProcessing
				previous.cfg = cfg
				previous.expiresAt = time.Now().Add(qrSessionTTL)
				previous.timer.Reset(qrSessionTTL)
				workCtx, cancel := context.WithCancel(context.Background())
				previous.workCancel()
				previous.workCancel = cancel
				previous.mu.Unlock()
				go m.completeProvisioning(workCtx, option.PreviousSessionID, previous)
				return &QRStart{SessionID: option.PreviousSessionID, ExpiresIn: qrSessionTTL}, nil
			}
			if previous.processing {
				previous.mu.Unlock()
				return &QRStart{SessionID: option.PreviousSessionID, ExpiresIn: qrSessionTTL}, nil
			}
			previous.mu.Unlock()
		}
	}
	httpc := newHTTPClient()
	reusing := false
	if len(option.LoginSession) > 0 {
		if restored, console, err := restoreLoginSession(option.LoginSession); err == nil {
			httpc, cfg.OpenBase, reusing = restored, console, true
		}
	}
	lc := &loginClient{base: cfg.WWWBase, client: httpc}
	var token, flowKey string
	if !reusing {
		var err error
		token, flowKey, err = lc.initQR(ctx)
		if err != nil {
			return nil, err
		}
	}
	sid := uuid.NewString()
	now := time.Now()
	_, workCancel := context.WithCancel(context.Background())
	sess := &setupSession{
		login:          lc,
		flowKey:        flowKey,
		appName:        appName,
		appDescription: strings.TrimSpace(appDescription),
		cfg:            cfg,
		status:         StatusPending,
		expiresAt:      now.Add(qrSessionTTL),
		workCancel:     workCancel,
	}
	if reusing {
		workCtx, cancel := context.WithCancel(context.Background())
		sess.workCancel()
		sess.workCancel = cancel
		sess.processing, sess.status = true, StatusAccountLoading
		// Start account verification only after publishing the session below.
		defer func() { go m.loadAccount(workCtx, sid, sess) }()
	}
	sess.timer = time.AfterFunc(qrSessionTTL, func() {
		m.mu.Lock()
		cur := m.sessions[sid]
		m.mu.Unlock()
		if cur != sess {
			return
		}
		cur.mu.Lock()
		defer cur.mu.Unlock()
		if time.Now().After(cur.expiresAt) {
			cur.cancelled = true
			m.deleteSession(sid, cur)
		}
	})
	m.mu.Lock()
	m.sessions[sid] = sess
	m.mu.Unlock()
	if reusing {
		return &QRStart{SessionID: sid, ExpiresIn: qrSessionTTL}, nil
	}

	return &QRStart{
		SessionID: sid,
		QRPayload: fmt.Sprintf(`{"qrlogin":{"token":"%s"}}`, token),
		ExpiresIn: qrSessionTTL,
	}, nil
}

// Poll advances QR login and returns a non-blocking provisioning snapshot.
// The developer-console operation is owned by one background job per session.
func (m *Manager) Poll(ctx context.Context, sessionID string) *PollResult {
	m.mu.Lock()
	sess, ok := m.sessions[sessionID]
	m.mu.Unlock()
	if !ok {
		return &PollResult{Status: StatusNotFound}
	}

	sess.mu.Lock()
	if !sess.expiresAt.IsZero() && time.Now().After(sess.expiresAt) {
		sess.cancelled = true
		sess.mu.Unlock()
		m.deleteSession(sessionID, sess)
		return &PollResult{Status: StatusExpired}
	}
	if sess.completed {
		result := m.terminalResult(sess)
		sess.mu.Unlock()
		return result
	}
	if sess.status == StatusAccountReady {
		result := &PollResult{Status: StatusAccountReady, AccountSnapshot: sess.account}
		sess.mu.Unlock()
		return result
	}
	if sess.processing {
		var bot *BotSummary
		if sess.bot != nil {
			bot = sess.bot.summary(sess.cfg.OpenBase)
		}
		status := sess.status
		sess.mu.Unlock()
		return &PollResult{Status: status, Bot: bot}
	}
	if sess.polling {
		status := sess.status
		sess.mu.Unlock()
		return &PollResult{Status: status}
	}
	sess.polling = true
	login := sess.login
	flowKey := sess.flowKey
	sess.mu.Unlock()

	nextStep, status, err := login.pollQR(ctx, flowKey)
	sess.mu.Lock()
	sess.polling = false
	if sess.cancelled {
		sess.mu.Unlock()
		return &PollResult{Status: StatusNotFound}
	}
	if err != nil {
		sess.status = StatusError
		sess.mu.Unlock()
		return &PollResult{Status: StatusError, Error: err.Error()}
	}
	if nextStep != "enter_app" {
		switch {
		case status < 0:
			sess.status = StatusError
			sess.mu.Unlock()
			return &PollResult{Status: StatusError, Error: fmt.Sprintf("unexpected qr status %d", status)}
		case status <= 1:
			sess.status = StatusPending
			sess.mu.Unlock()
			return &PollResult{Status: StatusPending}
		default:
			sess.status = StatusScanned
			sess.mu.Unlock()
			return &PollResult{Status: StatusScanned}
		}
	}

	sess.processing = true
	sess.status = StatusAccountLoading
	workCtx, workCancel := context.WithCancel(context.Background())
	previousCancel := sess.workCancel
	sess.workCancel = workCancel
	sess.mu.Unlock()
	previousCancel()
	go m.loadAccount(workCtx, sessionID, sess)
	return &PollResult{Status: StatusAccountLoading}
}

func (m *Manager) loadAccount(ctx context.Context, sessionID string, sess *setupSession) {
	if sess.flowKey != "" {
		if err := syncSessionCookies(sess.login.client, sess.cfg.WWWBase, sess.cfg.OpenBase); err != nil {
			m.completeProvisioningResult(sessionID, sess, nil, err)
			return
		}
	}
	dev := newDeveloperClient(sess.cfg.OpenBase, sess.login.client)
	account, err := dev.accountSnapshot(ctx)
	if err != nil {
		m.completeProvisioningResult(sessionID, sess, nil, err)
		return
	}
	account.StationAssertionConfigured = sess.cfg.CheckServiceIdentity != nil && sess.cfg.CheckServiceIdentity(ctx) == nil
	sess.mu.Lock()
	if sess.cancelled || ctx.Err() != nil {
		sess.mu.Unlock()
		return
	}
	if sess.cfg.OnAccount != nil {
		jar, ok := sess.login.client.Jar.(*sessionJar)
		if !ok {
			sess.mu.Unlock()
			m.completeProvisioningResult(sessionID, sess, nil, fmt.Errorf("developer login cookie storage is unavailable"))
			return
		}
		raw, err := jar.snapshot(dev.openBase)
		if err == nil {
			err = sess.cfg.OnAccount(raw, account.Region)
		}
		if err != nil {
			sess.mu.Unlock()
			m.completeProvisioningResult(sessionID, sess, nil, err)
			return
		}
	}
	defer sess.mu.Unlock()
	sess.account, sess.processing, sess.status = account, false, StatusAccountReady
	sess.cfg.OpenBase = dev.openBase
	if sess.cfg.WSBase == defaultFeishuWSBase || sess.cfg.WSBase == defaultLarkWSBase {
		sess.cfg.WSBase = defaultFeishuWSBase
		if account.Region == "lark" {
			sess.cfg.WSBase = defaultLarkWSBase
		}
	}
	sess.expiresAt = time.Now().Add(15 * time.Minute)
	sess.timer.Reset(15 * time.Minute)
}

// Continue is the only action that may create an application after login.
// An existing app is selected by ID from this account, never by its name.
func (m *Manager) Continue(ctx context.Context, sessionID, appID, appName, avatarDataURL string) error {
	m.mu.Lock()
	sess := m.sessions[sessionID]
	m.mu.Unlock()
	if sess == nil {
		return fmt.Errorf("login session ended; sign in again")
	}
	sess.mu.Lock()
	defer sess.mu.Unlock()
	if sess.cancelled || time.Now().After(sess.expiresAt) {
		return fmt.Errorf("login session ended; sign in again")
	}
	if sess.processing && sess.status == StatusProcessing {
		return nil
	}
	if sess.status != StatusAccountReady {
		return fmt.Errorf("sign in before selecting or creating an application")
	}
	appID, appName = strings.TrimSpace(appID), strings.TrimSpace(appName)
	if sess.cfg.ResumeAppID == "" {
		if appID != "" && avatarDataURL != "" {
			return fmt.Errorf("an existing application's avatar cannot be changed during connection")
		}
		if err := ValidateAvatarDataURL(avatarDataURL); err != nil {
			return err
		}
		sess.cfg.AvatarDataURL = avatarDataURL
	}
	if sess.cfg.ResumeAppID != "" {
		if appID != "" && appID != sess.cfg.ResumeAppID {
			return fmt.Errorf("retry must use the retained application")
		}
		appID = sess.cfg.ResumeAppID
	}
	if appID != "" {
		found := false
		for _, app := range sess.account.Applications {
			if app.AppID == appID {
				found, appName = true, app.Name
				break
			}
		}
		if !found {
			return fmt.Errorf("this account cannot manage the selected application")
		}
		if sess.cfg.ResumeAppID == "" {
			sess.cfg.ExistingApp = true
		}
	} else if appName == "" {
		return fmt.Errorf("enter an application name")
	}
	if appID == "" && sess.account.TenantAssertionEnabled {
		if sess.cfg.CheckServiceIdentity == nil {
			return fmt.Errorf("Station has not enabled keyless app connection; ask its administrator to configure the service identity before creating an app")
		}
		if err := sess.cfg.CheckServiceIdentity(ctx); err != nil {
			return err
		}
	}
	sess.cfg.ResumeAppID = appID
	if appName != "" {
		sess.appName = appName
	}
	sess.processing, sess.status, sess.err = true, StatusProcessing, ""
	workCtx, cancel := context.WithCancel(context.Background())
	sess.workCancel()
	sess.workCancel = cancel
	go m.completeProvisioning(workCtx, sessionID, sess)
	return nil
}

func (m *Manager) completeProvisioning(
	ctx context.Context,
	sessionID string,
	sess *setupSession,
) {
	if err := syncSessionCookies(
		sess.login.client,
		sess.cfg.WWWBase,
		sess.cfg.OpenBase,
	); err != nil {
		m.completeProvisioningResult(sessionID, sess, nil, err)
		return
	}
	cfg := sess.cfg
	persistIdentity := cfg.OnIdentity
	cfg.OnIdentity = func(summary *BotSummary) error {
		sess.mu.Lock()
		if sess.cancelled {
			sess.mu.Unlock()
			return context.Canceled
		}
		sess.cfg.ResumeAppID = summary.AppID
		sess.cfg.ResumeVersionID = summary.ReleaseVersionID

		sess.cfg.AvatarURL, sess.cfg.AvatarDataURL = summary.AvatarURL, ""
		if summary.Authentication != 0 {
			sess.cfg.Authentication = summary.Authentication
		}
		sess.bot = &botResult{appID: summary.AppID, appName: summary.AppName, avatarURL: summary.AvatarURL, authentication: summary.Authentication, releaseVersionID: summary.ReleaseVersionID}

		sess.mu.Unlock()
		if persistIdentity != nil {
			return persistIdentity(summary)
		}
		return nil
	}
	bot, lastErr := createBotWithClient(ctx, cfg, sess.login.client, sess.appName, sess.appDescription)
	m.completeProvisioningResult(sessionID, sess, bot, lastErr)
}

func (m *Manager) completeProvisioningResult(
	sessionID string,
	sess *setupSession,
	bot *botResult,
	resultErr error,
) {
	sess.mu.Lock()
	defer sess.mu.Unlock()
	if sess.cancelled {
		return
	}
	m.mu.Lock()
	current := m.sessions[sessionID]
	m.mu.Unlock()
	if current != sess {
		return
	}
	sess.processing = false
	sess.completed = true
	sess.expiresAt = time.Now().Add(completedSessionTTL)
	if sess.timer != nil {
		sess.timer.Reset(completedSessionTTL)
	}
	if resultErr != nil {
		sess.bot = bot
		sess.status = StatusError
		var authErr *AuthenticationError
		if errors.As(resultErr, &authErr) {
			sess.status = StatusIdentityRequired
		}
		sess.err = resultErr.Error()
		return
	}
	sess.bot = bot
	if bot != nil && bot.online {
		sess.status = StatusSuccess
	} else {
		sess.status = StatusReviewRequired
	}
}

func (m *Manager) terminalResult(sess *setupSession) *PollResult {
	if sess.err != "" {
		var bot *BotSummary
		if sess.bot != nil {
			bot = sess.bot.summary(sess.cfg.OpenBase)
		}
		return &PollResult{Status: sess.status, Error: sess.err, Bot: bot}
	}
	if sess.bot == nil {
		return &PollResult{Status: StatusProcessing}
	}
	summary := sess.bot.summary(sess.cfg.OpenBase)
	if !sess.bot.online {
		return &PollResult{
			Status:     StatusReviewRequired,
			Bot:        summary,
			ConsoleURL: summary.ConsoleURL,
			Error:      "release requires tenant administrator approval; approve in the console, then retry this setup",
		}
	}
	return &PollResult{Status: StatusSuccess, Bot: summary, ConsoleURL: summary.ConsoleURL}
}

// ConsumeCredential returns the created app credential exactly once and drops
// the session. Only an online, successful session yields a credential.
func (m *Manager) ConsumeCredential(sessionID string) (Credential, bool) {
	credential, summary, ok := m.SnapshotCredential(sessionID)
	if !ok || summary == nil || !summary.PublishedOnline {
		return Credential{}, false
	}
	m.CommitCredential(sessionID)
	return credential, true
}

// SnapshotCredential returns the completed credential without consuming the
// setup identity. The durable coordinator seals it before confirm and calls
// CommitCredential only after the binding transaction succeeds.
func (m *Manager) SnapshotCredential(sessionID string) (Credential, *BotSummary, bool) {
	m.mu.Lock()
	sess, ok := m.sessions[sessionID]
	m.mu.Unlock()
	if !ok {
		return Credential{}, nil, false
	}
	sess.mu.Lock()
	defer sess.mu.Unlock()
	if !sess.completed || sess.bot == nil {
		return Credential{}, nil, false
	}
	cred := Credential{AppID: sess.bot.appID, AppSecret: sess.bot.appSecret}
	return cred, sess.bot.summary(sess.cfg.OpenBase), true
}

func (m *Manager) CommitCredential(sessionID string) {
	m.mu.Lock()
	sess := m.sessions[sessionID]
	m.mu.Unlock()
	if sess == nil {
		return
	}
	sess.mu.Lock()
	defer sess.mu.Unlock()
	m.deleteSession(sessionID, sess)
}

func (m *Manager) Cancel(sessionID string) bool {
	m.mu.Lock()
	sess := m.sessions[sessionID]
	m.mu.Unlock()
	if sess == nil {
		return false
	}
	sess.mu.Lock()
	sess.cancelled = true
	defer sess.mu.Unlock()
	m.deleteSession(sessionID, sess)
	return true
}

func (m *Manager) deleteSession(sessionID string, sess *setupSession) {
	m.mu.Lock()
	if cur, ok := m.sessions[sessionID]; ok && cur == sess {
		if sess.workCancel != nil {
			sess.workCancel()
		}
		if sess.timer != nil {
			sess.timer.Stop()
		}
		delete(m.sessions, sessionID)
	}
	m.mu.Unlock()
}

func configForRegion(cfg Config, region string) Config {
	if strings.EqualFold(strings.TrimSpace(region), "lark") {
		if cfg.OpenBase == "" {
			cfg.OpenBase = defaultLarkOpenBase
		}
		if cfg.WSBase == "" {
			cfg.WSBase = defaultLarkWSBase
		}
	} else {
		if cfg.OpenBase == "" {
			cfg.OpenBase = defaultFeishuOpenBase
		}
		if cfg.WSBase == "" {
			cfg.WSBase = defaultFeishuWSBase
		}
	}
	if cfg.WWWBase == "" {
		cfg.WWWBase = defaultWWWBase
	}
	return cfg
}

func syncSessionCookies(client *http.Client, sourceBase, targetBase string) error {
	if client == nil || client.Jar == nil {
		return fmt.Errorf("provisioning cookie jar is unavailable")
	}
	sourceURL, err := url.Parse(sourceBase)
	if err != nil {
		return fmt.Errorf("parse login host: %w", err)
	}
	targetURL, err := url.Parse(targetBase)
	if err != nil {
		return fmt.Errorf("parse developer console host: %w", err)
	}
	if sourceURL.Host == targetURL.Host {
		return nil
	}
	cookies := client.Jar.Cookies(sourceURL)
	if len(cookies) == 0 {
		return fmt.Errorf("authenticated login session has no cookies")
	}
	copied := make([]*http.Cookie, 0, len(cookies))
	for _, cookie := range cookies {
		if cookie.Name == "lark_oapi_csrf_token" {
			continue
		}
		copied = append(copied, &http.Cookie{
			Name:     cookie.Name,
			Value:    cookie.Value,
			Path:     "/",
			Secure:   targetURL.Scheme == "https",
			HttpOnly: cookie.HttpOnly,
			SameSite: cookie.SameSite,
		})
	}
	client.Jar.SetCookies(targetURL, copied)
	// The authenticated account determines the final console. Seed the other
	// official console as well before following a cross-platform redirect.
	if targetBase == defaultFeishuOpenBase || targetBase == defaultLarkOpenBase {
		other := defaultLarkOpenBase
		if targetBase == defaultLarkOpenBase {
			other = defaultFeishuOpenBase
		}
		otherURL, _ := url.Parse(other)
		client.Jar.SetCookies(otherURL, copied)
	}
	return nil
}
