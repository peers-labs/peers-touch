package gateway

import "time"

// AuditEvent is the D15 audit record for one gateway decision. It deliberately
// contains no token, secret, request body or response body — only routing and
// result metadata.
type AuditEvent struct {
	Time         time.Time `json:"time"`
	RequestID    string    `json:"requestId"`
	SubjectPTID  string    `json:"ptid"`
	PluginID     string    `json:"pluginId"`
	Installation string    `json:"installationId"`
	DeviceID     string    `json:"deviceId,omitempty"`
	Capability   string    `json:"capability,omitempty"`
	Service      string    `json:"service,omitempty"`
	Method       string    `json:"method,omitempty"`
	Path         string    `json:"path,omitempty"`
	ResultCode   string    `json:"resultCode"`
	Allowed      bool      `json:"allowed"`
	Reason       string    `json:"reason,omitempty"`
	Scope        []string  `json:"scope,omitempty"`
}

// AuditSink receives decision events. Implementations must be safe for
// concurrent use and must not log secrets.
type AuditSink interface {
	Record(AuditEvent)
}

// withDefaultTime fills a zero Time with now (UTC). Control-plane mutation
// audits (install/register/revoke) may be constructed without an explicit
// decision time; the durable sink must never persist the zero year. Events
// that already carry a timestamp (e.g. the adjudicate path) are preserved.
func (e AuditEvent) withDefaultTime(now time.Time) AuditEvent {
	if e.Time.IsZero() {
		e.Time = now.UTC()
	}
	return e
}

// MemoryAuditSink keeps events for tests and local diagnostics.
type MemoryAuditSink struct {
	events []AuditEvent
}

func NewMemoryAuditSink() *MemoryAuditSink { return &MemoryAuditSink{} }

func (s *MemoryAuditSink) Record(event AuditEvent) {
	s.events = append(s.events, event.withDefaultTime(time.Now()))
}

func (s *MemoryAuditSink) Events() []AuditEvent {
	return append([]AuditEvent(nil), s.events...)
}

// NoopAuditSink discards events (used when auditing is handled elsewhere).
type NoopAuditSink struct{}

func (NoopAuditSink) Record(AuditEvent) {}
