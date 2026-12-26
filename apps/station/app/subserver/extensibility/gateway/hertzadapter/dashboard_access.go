package hertzadapter

import (
	"context"
	"encoding/json"
	"strings"
	"time"

	"github.com/cloudwego/hertz/pkg/app"

	accessgate "github.com/peers-labs/peers-touch/station/frame/touch/accessgate"
	pb "github.com/peers-labs/peers-touch/station/frame/touch/model/accessgate"
)

const capDashboardAccessGateManage = "admin.dashboard.access_gate.manage"

const (
	PathDashboardAccessPolicy     = "/api/v1/extensibility/dashboard/access-gates/policy"
	PathDashboardInviteCodes      = "/api/v1/extensibility/dashboard/access-gates/invite-codes"
	PathDashboardInviteCodeCreate = "/api/v1/extensibility/dashboard/access-gates/invite-codes/create"
	PathDashboardInviteCodeRevoke = "/api/v1/extensibility/dashboard/access-gates/invite-codes/revoke"
)

// AccessPolicyWire is the stable snake_case policy projection for the applet.
type AccessPolicyWire struct {
	Mode                     string   `json:"mode"`
	AllowedEmails            []string `json:"allowed_emails"`
	AllowedUsernames         []string `json:"allowed_usernames"`
	AllowedActorPTIDs        []string `json:"allowed_actor_ptids"`
	EnabledGates             []string `json:"enabled_gates"`
	SelfServiceInvite        bool     `json:"self_service_invite"`
	DeviceApprovalEnabled    bool     `json:"device_approval_enabled"`
	DeviceApprovalMaxDevices uint32   `json:"device_approval_max_devices"`
	UpdatedBy                string   `json:"updated_by"`
	UpdatedAt                string   `json:"updated_at"`
}

// InviteCodeWire is the stable snake_case invite-code projection.
type InviteCodeWire struct {
	ID         string  `json:"id"`
	Code       string  `json:"code"`
	Note       string  `json:"note"`
	MaxUses    int     `json:"max_uses"`
	UsedCount  int     `json:"used_count"`
	Revoked    bool    `json:"revoked"`
	CreatedBy  string  `json:"created_by"`
	CreatedAt  string  `json:"created_at"`
	ExpiresAt  *string `json:"expires_at,omitempty"`
	LastUsedAt *string `json:"last_used_at,omitempty"`
}

// DashboardAccessGate is the seam for access-policy and invite-code operations.
type DashboardAccessGate interface {
	GetPolicy(ctx context.Context) (*AccessPolicyWire, error)
	UpdatePolicy(ctx context.Context, req UpdateAccessPolicyRequest, updatedBy string) (*AccessPolicyWire, error)
	ListInviteCodes(ctx context.Context, includeRevoked bool) ([]InviteCodeWire, error)
	CreateInviteCode(ctx context.Context, req CreateInviteCodeRequest, createdBy string) (*InviteCodeWire, error)
	RevokeInviteCode(ctx context.Context, id string) (*InviteCodeWire, error)
}

type productionDashboardAccessGate struct{}

func newProductionDashboardAccessGate() DashboardAccessGate {
	return &productionDashboardAccessGate{}
}

type UpdateAccessPolicyRequest struct {
	Mode                     string   `json:"mode"`
	AllowedEmails            []string `json:"allowed_emails"`
	AllowedUsernames         []string `json:"allowed_usernames"`
	AllowedActorPTIDs        []string `json:"allowed_actor_ptids"`
	EnabledGates             []string `json:"enabled_gates"`
	SelfServiceInvite        bool     `json:"self_service_invite"`
	DeviceApprovalEnabled    bool     `json:"device_approval_enabled"`
	DeviceApprovalMaxDevices uint32   `json:"device_approval_max_devices"`
}

type CreateInviteCodeRequest struct {
	Code      string `json:"code"`
	Note      string `json:"note"`
	MaxUses   int    `json:"max_uses"`
	ExpiresAt string `json:"expires_at"`
}

type revokeInviteCodeRequest struct {
	ID string `json:"id"`
}

func modeShort(mode pb.AccessPolicyMode) string {
	name := pb.AccessPolicyMode_name[int32(mode)]
	return strings.ToLower(strings.TrimPrefix(name, "ACCESS_POLICY_MODE_"))
}

func gateShort(gate pb.AccessGateType) string {
	name := pb.AccessGateType_name[int32(gate)]
	return strings.ToLower(strings.TrimPrefix(name, "ACCESS_GATE_TYPE_"))
}

func parseGateType(name string) pb.AccessGateType {
	normalized := strings.ToUpper(strings.TrimSpace(name))
	if normalized == "" {
		return pb.AccessGateType_ACCESS_GATE_TYPE_UNSPECIFIED
	}
	if !strings.HasPrefix(normalized, "ACCESS_GATE_TYPE_") {
		normalized = "ACCESS_GATE_TYPE_" + normalized
	}
	if value, ok := pb.AccessGateType_value[normalized]; ok {
		return pb.AccessGateType(value)
	}
	return pb.AccessGateType_ACCESS_GATE_TYPE_UNSPECIFIED
}

func policyFromProto(p *pb.AccessPolicy) *AccessPolicyWire {
	if p == nil {
		return &AccessPolicyWire{}
	}
	gates := make([]string, 0, len(p.GetEnabledGates()))
	for _, gate := range p.GetEnabledGates() {
		gates = append(gates, gateShort(gate))
	}
	wire := &AccessPolicyWire{
		Mode:                     modeShort(p.GetMode()),
		AllowedEmails:            p.GetAllowedEmails(),
		AllowedUsernames:         p.GetAllowedUsernames(),
		AllowedActorPTIDs:        p.GetAllowedActorPtids(),
		EnabledGates:             gates,
		SelfServiceInvite:        p.GetSelfServiceInvite(),
		DeviceApprovalEnabled:    p.GetDeviceApprovalEnabled(),
		DeviceApprovalMaxDevices: p.GetDeviceApprovalMaxDevices(),
		UpdatedBy:                p.GetUpdatedBy(),
	}
	if ts := p.GetUpdatedAt(); ts != nil {
		wire.UpdatedAt = ts.AsTime().UTC().Format(time.RFC3339)
	}
	return wire
}

func inviteFromProto(c *pb.InviteCode) InviteCodeWire {
	wire := InviteCodeWire{
		ID:        c.GetId(),
		Code:      c.GetCode(),
		Note:      c.GetNote(),
		MaxUses:   int(c.GetMaxUses()),
		UsedCount: int(c.GetUsedCount()),
		Revoked:   c.GetRevoked(),
		CreatedBy: c.GetCreatedBy(),
	}
	if ts := c.GetCreatedAt(); ts != nil {
		wire.CreatedAt = ts.AsTime().UTC().Format(time.RFC3339)
	}
	if ts := c.GetExpiresAt(); ts != nil {
		value := ts.AsTime().UTC().Format(time.RFC3339)
		wire.ExpiresAt = &value
	}
	if ts := c.GetLastUsedAt(); ts != nil {
		value := ts.AsTime().UTC().Format(time.RFC3339)
		wire.LastUsedAt = &value
	}
	return wire
}

func (p *productionDashboardAccessGate) GetPolicy(ctx context.Context) (*AccessPolicyWire, error) {
	policy, err := accessgate.GetPolicy(ctx)
	if err != nil {
		return nil, err
	}
	return policyFromProto(accessgate.ToProtoPolicy(policy)), nil
}

func (p *productionDashboardAccessGate) UpdatePolicy(
	ctx context.Context,
	req UpdateAccessPolicyRequest,
	updatedBy string,
) (*AccessPolicyWire, error) {
	gates := make([]pb.AccessGateType, 0, len(req.EnabledGates))
	for _, name := range req.EnabledGates {
		if gate := parseGateType(name); gate != pb.AccessGateType_ACCESS_GATE_TYPE_UNSPECIFIED {
			gates = append(gates, gate)
		}
	}
	policy, err := accessgate.UpdatePolicy(ctx, accessgate.PolicyInput{
		Mode:                     req.Mode,
		AllowedEmails:            req.AllowedEmails,
		AllowedUsernames:         req.AllowedUsernames,
		AllowedActorPTIDs:        req.AllowedActorPTIDs,
		EnabledGates:             gates,
		SelfServiceInvite:        req.SelfServiceInvite,
		DeviceApprovalEnabled:    req.DeviceApprovalEnabled,
		DeviceApprovalMaxDevices: req.DeviceApprovalMaxDevices,
		UpdatedBy:                updatedBy,
	})
	if err != nil {
		return nil, err
	}
	return policyFromProto(accessgate.ToProtoPolicy(policy)), nil
}

func (p *productionDashboardAccessGate) ListInviteCodes(ctx context.Context, includeRevoked bool) ([]InviteCodeWire, error) {
	rows, err := accessgate.ListInviteCodes(ctx, includeRevoked)
	if err != nil {
		return nil, err
	}
	items := make([]InviteCodeWire, 0, len(rows))
	for i := range rows {
		items = append(items, inviteFromProto(accessgate.ToProtoInviteCode(&rows[i])))
	}
	return items, nil
}

func (p *productionDashboardAccessGate) CreateInviteCode(
	ctx context.Context,
	req CreateInviteCodeRequest,
	createdBy string,
) (*InviteCodeWire, error) {
	input := accessgate.InviteCodeInput{
		Code:      req.Code,
		Note:      req.Note,
		MaxUses:   req.MaxUses,
		CreatedBy: createdBy,
	}
	if req.ExpiresAt != "" {
		if expiresAt, err := time.Parse(time.RFC3339, req.ExpiresAt); err == nil {
			input.ExpiresAt = &expiresAt
		}
	}
	row, err := accessgate.CreateInviteCode(ctx, input)
	if err != nil {
		return nil, err
	}
	wire := inviteFromProto(accessgate.ToProtoInviteCode(row))
	return &wire, nil
}

func (p *productionDashboardAccessGate) RevokeInviteCode(ctx context.Context, id string) (*InviteCodeWire, error) {
	row, err := accessgate.RevokeInviteCode(ctx, id)
	if err != nil {
		return nil, err
	}
	wire := inviteFromProto(accessgate.ToProtoInviteCode(row))
	return &wire, nil
}

// DashboardAccessPolicyGet handles GET /access-gates/policy.
func (h *Handler) DashboardAccessPolicyGet(ctx context.Context, c *app.RequestContext) {
	decision, _ := h.authorizeAdmin(ctx, c, capDashboardRead)
	if !decision.Allow {
		return
	}
	if h.DashboardAccessGate == nil {
		writeJSON(c, 503, map[string]any{"allowed": false, "code": "access_gate_unavailable"})
		return
	}
	policy, err := h.DashboardAccessGate.GetPolicy(ctx)
	if err != nil {
		writeJSON(c, 500, map[string]any{"allowed": false, "code": "access_policy_failed", "reason": err.Error()})
		return
	}
	writeJSON(c, 200, map[string]any{"allowed": true, "data": policy})
}

// DashboardAccessPolicyUpdate handles POST /access-gates/policy.
func (h *Handler) DashboardAccessPolicyUpdate(ctx context.Context, c *app.RequestContext) {
	decision, _ := h.authorizeAdmin(ctx, c, capDashboardAccessGateManage)
	if !decision.Allow {
		return
	}
	if h.DashboardAccessGate == nil {
		writeJSON(c, 503, map[string]any{"allowed": false, "code": "access_gate_unavailable"})
		return
	}
	var req UpdateAccessPolicyRequest
	if err := json.Unmarshal(c.Request.Body(), &req); err != nil {
		writeJSON(c, 400, map[string]any{"allowed": false, "code": "invalid_request", "reason": "invalid policy JSON"})
		return
	}
	policy, err := h.DashboardAccessGate.UpdatePolicy(ctx, req, "")
	if err != nil {
		writeJSON(c, 400, map[string]any{"allowed": false, "code": "access_policy_update_failed", "reason": err.Error()})
		return
	}
	writeJSON(c, 200, map[string]any{"allowed": true, "data": policy})
}

// DashboardInviteCodesList handles GET /access-gates/invite-codes.
func (h *Handler) DashboardInviteCodesList(ctx context.Context, c *app.RequestContext) {
	decision, _ := h.authorizeAdmin(ctx, c, capDashboardRead)
	if !decision.Allow {
		return
	}
	if h.DashboardAccessGate == nil {
		writeJSON(c, 503, map[string]any{"allowed": false, "code": "access_gate_unavailable"})
		return
	}
	items, err := h.DashboardAccessGate.ListInviteCodes(ctx, string(c.Query("include_revoked")) == "1")
	if err != nil {
		writeJSON(c, 500, map[string]any{"allowed": false, "code": "invite_codes_failed", "reason": err.Error()})
		return
	}
	writeJSON(c, 200, map[string]any{"allowed": true, "items": items})
}

// DashboardInviteCodeCreate handles POST /access-gates/invite-codes/create.
func (h *Handler) DashboardInviteCodeCreate(ctx context.Context, c *app.RequestContext) {
	decision, _ := h.authorizeAdmin(ctx, c, capDashboardAccessGateManage)
	if !decision.Allow {
		return
	}
	if h.DashboardAccessGate == nil {
		writeJSON(c, 503, map[string]any{"allowed": false, "code": "access_gate_unavailable"})
		return
	}
	var req CreateInviteCodeRequest
	if err := json.Unmarshal(c.Request.Body(), &req); err != nil {
		writeJSON(c, 400, map[string]any{"allowed": false, "code": "invalid_request", "reason": "invalid invite code JSON"})
		return
	}
	code, err := h.DashboardAccessGate.CreateInviteCode(ctx, req, "")
	if err != nil {
		writeJSON(c, 400, map[string]any{"allowed": false, "code": "invite_code_create_failed", "reason": err.Error()})
		return
	}
	writeJSON(c, 200, map[string]any{"allowed": true, "data": code})
}

// DashboardInviteCodeRevoke handles POST /access-gates/invite-codes/revoke.
func (h *Handler) DashboardInviteCodeRevoke(ctx context.Context, c *app.RequestContext) {
	decision, _ := h.authorizeAdmin(ctx, c, capDashboardAccessGateManage)
	if !decision.Allow {
		return
	}
	if h.DashboardAccessGate == nil {
		writeJSON(c, 503, map[string]any{"allowed": false, "code": "access_gate_unavailable"})
		return
	}
	var req revokeInviteCodeRequest
	if err := json.Unmarshal(c.Request.Body(), &req); err != nil {
		writeJSON(c, 400, map[string]any{"allowed": false, "code": "invalid_request", "reason": "invalid JSON body"})
		return
	}
	if strings.TrimSpace(req.ID) == "" {
		writeJSON(c, 400, map[string]any{"allowed": false, "code": "invite_code_id_required"})
		return
	}
	code, err := h.DashboardAccessGate.RevokeInviteCode(ctx, strings.TrimSpace(req.ID))
	if err != nil {
		writeJSON(c, 400, map[string]any{"allowed": false, "code": "invite_code_revoke_failed", "reason": err.Error()})
		return
	}
	writeJSON(c, 200, map[string]any{"allowed": true, "data": code})
}
