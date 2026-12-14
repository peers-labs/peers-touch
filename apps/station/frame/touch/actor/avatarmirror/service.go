package avatarmirror

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"
)

// DefaultURLPrefix is the Station-relative read endpoint served by the OSS
// subserver (`/sub-oss/file?key=...`). It is the canonical marker used to
// recognise an icon that has already been mirrored.
const DefaultURLPrefix = "/sub-oss/file?key="

// DefaultTimeout bounds the whole fetch (including redirects).
const DefaultTimeout = 10 * time.Second

// ObjectStore is the storage port implemented by the application layer
// (OSS FileService adapter). Implementations must persist verified bytes and
// return the object key together with a stable Station-relative URL that is
// readable by authenticated devices and, for avatars, anonymously.
type ObjectStore interface {
	StoreAvatar(ctx context.Context, ownerPTID, contentType string, body []byte) (key string, avatarURL string, err error)
}

// Result describes one mirror operation.
type Result struct {
	// URL is the value to persist into actor.icon. It equals the input
	// URL when the icon was already local (Mirrored=false).
	URL string
	// Key is the OSS object key when a new object was stored.
	Key string
	// ContentType is the canonical sniffed image MIME.
	ContentType string
	// Mirrored is false when the input already pointed at Station OSS and
	// no download/store happened.
	Mirrored bool
}

// Config wires the mirror service. Store is mandatory for actual mirroring;
// Client is optional (a policy-safe client is built otherwise).
type Config struct {
	Store ObjectStore
	// Client overrides the HTTP client. Tests inject an httptest-aware
	// client; production leaves it nil to get the SSRF-safe client.
	Client *http.Client
	// Policy overrides the SSRF policy. Zero value is the safe default.
	Policy Policy
	// MaxBytes caps the response body. Zero defaults to MaxAvatarBytes.
	MaxBytes int64
	// Timeout bounds the fetch. Zero defaults to DefaultTimeout.
	Timeout time.Duration
}

// Service is the cohesive avatar mirror domain service: guard URL, fetch
// safely, verify image bytes, persist through ObjectStore.
type Service struct {
	store    ObjectStore
	client   *http.Client
	policy   Policy
	maxBytes int64
	timeout  time.Duration
}

// New constructs a Service.
func New(cfg Config) *Service {
	maxBytes := cfg.MaxBytes
	if maxBytes <= 0 {
		maxBytes = MaxAvatarBytes
	}
	timeout := cfg.Timeout
	if timeout <= 0 {
		timeout = DefaultTimeout
	}
	client := cfg.Client
	if client == nil {
		client = cfg.Policy.newSafeClient(timeout)
	}
	return &Service{
		store:    cfg.Store,
		client:   client,
		policy:   cfg.Policy,
		maxBytes: maxBytes,
		timeout:  timeout,
	}
}

// Mirror downloads externalURL for actorPTID and stores it in Station OSS.
// It is idempotent: an already-local URL is returned unchanged without any
// network access or store write.
func (s *Service) Mirror(ctx context.Context, actorPTID, externalURL string) (Result, error) {
	raw := strings.TrimSpace(externalURL)
	if raw == "" {
		return Result{}, errors.New("avatarmirror: empty avatar url")
	}
	if IsLocalURL(raw) {
		return Result{URL: raw, Mirrored: false}, nil
	}
	if strings.TrimSpace(actorPTID) == "" {
		return Result{}, errors.New("avatarmirror: actor ptid is required")
	}
	if s.store == nil {
		return Result{}, ErrUnavailable
	}

	u, err := s.policy.ValidateURL(ctx, raw)
	if err != nil {
		return Result{}, err
	}

	contentType, body, err := s.fetch(ctx, u.String())
	if err != nil {
		return Result{}, err
	}
	canonicalType, _, err := validateImage(contentType, body)
	if err != nil {
		return Result{}, err
	}

	key, avatarURL, err := s.store.StoreAvatar(ctx, strings.TrimSpace(actorPTID), canonicalType, body)
	if err != nil {
		return Result{}, fmt.Errorf("avatarmirror: store avatar: %w", err)
	}
	if strings.TrimSpace(avatarURL) == "" {
		avatarURL = DefaultURLPrefix + key
	}
	return Result{
		URL:         avatarURL,
		Key:         key,
		ContentType: canonicalType,
		Mirrored:    true,
	}, nil
}

// fetch performs the GET and returns the declared content type and the
// size-bounded body.
func (s *Service) fetch(ctx context.Context, rawURL string) (string, []byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return "", nil, fmt.Errorf("avatarmirror: build request: %w", err)
	}
	req.Header.Set("Accept", "image/png,image/jpeg,image/webp,image/gif;q=0.9,*/*;q=0.8")
	resp, err := s.client.Do(req)
	if err != nil {
		// Strip the URL query from the logged cause: provider avatar URLs may
		// carry signed parameters, and log lines must not retain them.
		cause := errors.Unwrap(err)
		if cause == nil {
			cause = err
		}
		return "", nil, fmt.Errorf("avatarmirror: fetch avatar from %s failed: %v", safeURLForLog(rawURL), cause)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", nil, fmt.Errorf("avatarmirror: fetch avatar returned status %d", resp.StatusCode)
	}
	// LimitReader reads at most maxBytes+1 so an oversized body is detected
	// without buffering unbounded data.
	body, err := io.ReadAll(io.LimitReader(resp.Body, s.maxBytes+1))
	if err != nil {
		return "", nil, fmt.Errorf("avatarmirror: read avatar body: %w", err)
	}
	if int64(len(body)) > s.maxBytes {
		return "", nil, fmt.Errorf("%w: avatar exceeds %d bytes", ErrUnsupportedImage, s.maxBytes)
	}
	if len(body) == 0 {
		return "", nil, fmt.Errorf("%w: empty body", ErrUnsupportedImage)
	}
	return resp.Header.Get("Content-Type"), body, nil
}

// safeURLForLog returns the URL without query/fragment/userinfo so error logs
// cannot retain signed query parameters.
func safeURLForLog(raw string) string {
	u, err := url.Parse(raw)
	if err != nil || u == nil {
		return "<unparseable-url>"
	}
	u.User = nil
	u.RawQuery = ""
	u.Fragment = ""
	return u.String()
}

// IsLocalURL reports whether rawURL already points at the Station OSS read
// endpoint (relative or absolute). Such icons must never be downloaded again.
func IsLocalURL(raw string) bool {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return false
	}
	if strings.HasPrefix(raw, DefaultURLPrefix) {
		return true
	}
	u, err := url.Parse(raw)
	if err != nil {
		return false
	}
	key := u.Query().Get("key")
	if key == "" {
		return false
	}
	path := strings.TrimSuffix(u.Path, "/")
	return path == "/sub-oss/file" || strings.HasSuffix(path, "/sub-oss/file")
}

// seam.go — package-level service installed by the application composition
// root. The frame OAuth write path depends on this tiny seam instead of
// importing the app module (dependency direction: app → frame).
var (
	defaultMu  sync.RWMutex
	defaultSvc *Service
)

// SetDefault installs the process-wide mirror service. Passing nil clears it
// (primarily for tests).
func SetDefault(svc *Service) {
	defaultMu.Lock()
	defer defaultMu.Unlock()
	defaultSvc = svc
}

// Default returns the installed service, or nil when the application has not
// wired OSS-backed mirroring.
func Default() *Service {
	defaultMu.RLock()
	defer defaultMu.RUnlock()
	return defaultSvc
}

// Mirror is the package-level convenience used by frame write paths. It
// returns ErrUnavailable when no service is installed so callers can preserve
// legacy behaviour.
func Mirror(ctx context.Context, actorPTID, externalURL string) (Result, error) {
	svc := Default()
	if svc == nil {
		return Result{}, ErrUnavailable
	}
	return svc.Mirror(ctx, actorPTID, externalURL)
}
