package hertzadapter

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"github.com/cloudwego/hertz/pkg/app/server"
	"github.com/cloudwego/hertz/pkg/common/ut"

	agentmodel "github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
)

type fakeDashboardAI struct {
	providers        []*agentmodel.AgentProviderInfo
	created          *agentmodel.CreateProviderRequest
	credential       *agentmodel.SetCredentialRequest
	model            *agentmodel.CreateModelRequest
	policy           *agentmodel.SetProviderPolicyRequest
	access           *agentmodel.SetProviderAccessRequest
	providerGetID    string
	credStatusID     string
	credConfigured   bool
	modelUpdate      *agentmodel.UpdateModelRequest
	discoverID       string
	pluginActivate   *agentmodel.ActivateProviderPluginRequest
	pluginDeactivate *agentmodel.DeactivateProviderPluginRequest
	pluginRestart    *agentmodel.RestartProviderPluginRequest
	pluginUninstall  *agentmodel.UninstallProviderPluginRequest
	pluginJobID      string
}

func (f *fakeDashboardAI) ListProviders(context.Context) (*agentmodel.ListProvidersResponse, error) {
	return &agentmodel.ListProvidersResponse{Providers: f.providers}, nil
}

func (f *fakeDashboardAI) GetProvider(_ context.Context, providerID string) (*agentmodel.GetProviderResponse, error) {
	f.providerGetID = providerID
	return &agentmodel.GetProviderResponse{Provider: &agentmodel.AgentProviderInfo{Id: providerID, Name: "Fixture"}}, nil
}

func (f *fakeDashboardAI) CreateProvider(_ context.Context, req *agentmodel.CreateProviderRequest) (*agentmodel.CreateProviderResponse, error) {
	f.created = req
	return &agentmodel.CreateProviderResponse{Provider: &agentmodel.AgentProviderInfo{Id: req.ProviderId, Name: req.DisplayName}}, nil
}

func (f *fakeDashboardAI) UpdateProvider(context.Context, *agentmodel.UpdateProviderRequest) (*agentmodel.UpdateProviderResponse, error) {
	return &agentmodel.UpdateProviderResponse{}, nil
}

func (f *fakeDashboardAI) DeleteProvider(context.Context, *agentmodel.DeleteProviderRequest) (*agentmodel.DeleteProviderResponse, error) {
	return &agentmodel.DeleteProviderResponse{}, nil
}

func (f *fakeDashboardAI) SetCredential(_ context.Context, req *agentmodel.SetCredentialRequest) (*agentmodel.SetCredentialResponse, error) {
	f.credential = req
	return &agentmodel.SetCredentialResponse{}, nil
}

func (f *fakeDashboardAI) DeleteCredential(context.Context, *agentmodel.DeleteCredentialRequest) (*agentmodel.DeleteCredentialResponse, error) {
	return &agentmodel.DeleteCredentialResponse{}, nil
}

func (f *fakeDashboardAI) CredentialStatus(_ context.Context, providerID string) (*agentmodel.GetCredentialStatusResponse, error) {
	f.credStatusID = providerID
	return &agentmodel.GetCredentialStatusResponse{Status: &agentmodel.CredentialStatusInfo{Configured: f.credConfigured}}, nil
}

func (f *fakeDashboardAI) ListModels(_ context.Context, providerID string) (*agentmodel.ListModelsResponse, error) {
	f.providerGetID = providerID
	return &agentmodel.ListModelsResponse{Models: []*agentmodel.AgentModelInfo{{Id: "m1"}}}, nil
}

func (f *fakeDashboardAI) UpdateModel(_ context.Context, req *agentmodel.UpdateModelRequest) (*agentmodel.UpdateModelResponse, error) {
	f.modelUpdate = req
	return &agentmodel.UpdateModelResponse{}, nil
}

func (f *fakeDashboardAI) Policy(context.Context) (*agentmodel.GetProviderPolicyResponse, error) {
	return &agentmodel.GetProviderPolicyResponse{Policy: &agentmodel.ProviderPolicy{PersonalProvidersEnabled: true}}, nil
}

func (f *fakeDashboardAI) Access(_ context.Context, providerID string) (*agentmodel.GetProviderAccessResponse, error) {
	f.providerGetID = providerID
	return &agentmodel.GetProviderAccessResponse{Access: &agentmodel.ProviderAccess{ProviderId: providerID}}, nil
}

func (f *fakeDashboardAI) CreateModel(_ context.Context, req *agentmodel.CreateModelRequest) (*agentmodel.CreateModelResponse, error) {
	f.model = req
	return &agentmodel.CreateModelResponse{}, nil
}

func (f *fakeDashboardAI) SetPolicy(_ context.Context, req *agentmodel.SetProviderPolicyRequest) (*agentmodel.SetProviderPolicyResponse, error) {
	f.policy = req
	return &agentmodel.SetProviderPolicyResponse{}, nil
}

func (f *fakeDashboardAI) SetAccess(_ context.Context, req *agentmodel.SetProviderAccessRequest) (*agentmodel.SetProviderAccessResponse, error) {
	f.access = req
	return &agentmodel.SetProviderAccessResponse{}, nil
}

func (f *fakeDashboardAI) DiscoverModels(_ context.Context, providerID string) (*agentmodel.DiscoverProviderModelsResponse, error) {
	f.discoverID = providerID
	return &agentmodel.DiscoverProviderModelsResponse{Models: []*agentmodel.ProviderModelInfo{{Id: "discovered-1"}}}, nil
}

func (f *fakeDashboardAI) ListProviderPlugins(context.Context) (*agentmodel.ListProviderPluginsResponse, error) {
	return &agentmodel.ListProviderPluginsResponse{Plugins: []*agentmodel.ProviderPluginGroup{{PluginId: "local-qwen", ActiveVersion: "1.4.2"}}}, nil
}

func (f *fakeDashboardAI) ActivateProviderPlugin(_ context.Context, req *agentmodel.ActivateProviderPluginRequest) (*agentmodel.ActivateProviderPluginResponse, error) {
	f.pluginActivate = req
	return &agentmodel.ActivateProviderPluginResponse{}, nil
}

func (f *fakeDashboardAI) DeactivateProviderPlugin(_ context.Context, req *agentmodel.DeactivateProviderPluginRequest) (*agentmodel.DeactivateProviderPluginResponse, error) {
	f.pluginDeactivate = req
	return &agentmodel.DeactivateProviderPluginResponse{}, nil
}

func (f *fakeDashboardAI) RestartProviderPlugin(_ context.Context, req *agentmodel.RestartProviderPluginRequest) (*agentmodel.RestartProviderPluginResponse, error) {
	f.pluginRestart = req
	return &agentmodel.RestartProviderPluginResponse{}, nil
}

func (f *fakeDashboardAI) UninstallProviderPlugin(_ context.Context, req *agentmodel.UninstallProviderPluginRequest) (*agentmodel.UninstallProviderPluginResponse, error) {
	f.pluginUninstall = req
	return &agentmodel.UninstallProviderPluginResponse{}, nil
}

func (f *fakeDashboardAI) ProviderPluginInstallJob(_ context.Context, jobID string) (*agentmodel.ProviderPluginInstallJob, error) {
	f.pluginJobID = jobID
	return &agentmodel.ProviderPluginInstallJob{JobId: jobID, Phase: "done", ProgressPercent: 100}, nil
}

func (f *fakeDashboardAI) InstallProvider(_ context.Context, req *agentmodel.InstallProviderRequest) (*agentmodel.InstallProviderResponse, error) {
	return &agentmodel.InstallProviderResponse{}, nil
}

func (f *fakeDashboardAI) InstallStatus(_ context.Context, req *agentmodel.ProviderInstallStatusRequest) (*agentmodel.ProviderInstallStatusResponse, error) {
	return &agentmodel.ProviderInstallStatusResponse{InstallState: "ready"}, nil
}

func TestDashboardAIProviders(t *testing.T) {
	h, engine, _ := setupAdmin(t)
	h.DashboardAI = &fakeDashboardAI{
		providers: []*agentmodel.AgentProviderInfo{{Id: "p1", Name: "Demo", Enabled: true}},
	}
	token := issueScopedAdminToken(t, engine, `["admin.dashboard.read"]`)
	w := ut.PerformRequest(engine.Engine, "GET", PathDashboardAIProviders, nil, relayAuthHeader(token))
	if w.Result().StatusCode() != http.StatusOK {
		t.Fatalf("ai status=%d body=%s", w.Result().StatusCode(), w.Result().Body())
	}
	var wire struct {
		Items []agentmodel.AgentProviderInfo `json:"items"`
	}
	if err := json.Unmarshal(w.Result().Body(), &wire); err != nil || len(wire.Items) != 1 {
		t.Fatalf("ai wire invalid: %s %v", w.Result().Body(), err)
	}
	if wire.Items[0].Id != "p1" || !wire.Items[0].Enabled {
		t.Fatalf("provider wrong: %+v", wire.Items[0])
	}
}

func TestDashboardAIProviderGetParity(t *testing.T) {
	h, engine, _ := setupAdmin(t)
	fake := &fakeDashboardAI{}
	h.DashboardAI = fake
	token := issueScopedAdminToken(t, engine, `["admin.dashboard.read"]`)
	body := `{"provider_id":"p1"}`
	w := ut.PerformRequest(engine.Engine, "POST", PathDashboardAIProviderGet,
		&ut.Body{Body: strings.NewReader(body), Len: len(body)},
		ut.Header{Key: "Content-Type", Value: "application/json"}, relayAuthHeader(token),
	)
	if w.Result().StatusCode() != http.StatusOK {
		t.Fatalf("get status=%d body=%s", w.Result().StatusCode(), w.Result().Body())
	}
	if fake.providerGetID != "p1" {
		t.Fatalf("provider id not delegated: %q", fake.providerGetID)
	}
	var wire struct {
		Data struct {
			Provider struct {
				Id string `json:"id"`
			} `json:"provider"`
		} `json:"data"`
	}
	if err := json.Unmarshal(w.Result().Body(), &wire); err != nil || wire.Data.Provider.Id != "p1" {
		t.Fatalf("get wire invalid: %s %v", w.Result().Body(), err)
	}

	empty := `{"provider_id":"  "}`
	wEmpty := ut.PerformRequest(engine.Engine, "POST", PathDashboardAIProviderGet,
		&ut.Body{Body: strings.NewReader(empty), Len: len(empty)},
		ut.Header{Key: "Content-Type", Value: "application/json"}, relayAuthHeader(token),
	)
	if wEmpty.Result().StatusCode() != http.StatusBadRequest {
		t.Fatalf("empty provider id must be 400, got %d", wEmpty.Result().StatusCode())
	}
}

func TestDashboardAICredentialStatusParity(t *testing.T) {
	h, engine, _ := setupAdmin(t)
	fake := &fakeDashboardAI{credConfigured: true}
	h.DashboardAI = fake
	token := issueScopedAdminToken(t, engine, `["admin.dashboard.read"]`)
	body := `{"provider_id":"p1"}`
	w := ut.PerformRequest(engine.Engine, "POST", PathDashboardAICredentialStatus,
		&ut.Body{Body: strings.NewReader(body), Len: len(body)},
		ut.Header{Key: "Content-Type", Value: "application/json"}, relayAuthHeader(token),
	)
	if w.Result().StatusCode() != http.StatusOK {
		t.Fatalf("status status=%d body=%s", w.Result().StatusCode(), w.Result().Body())
	}
	if fake.credStatusID != "p1" {
		t.Fatalf("credential provider id not delegated: %q", fake.credStatusID)
	}
	var wire struct {
		Data struct {
			Status struct {
				Configured bool `json:"configured"`
			} `json:"status"`
		} `json:"data"`
	}
	if err := json.Unmarshal(w.Result().Body(), &wire); err != nil || !wire.Data.Status.Configured {
		t.Fatalf("credential status wire invalid: %s %v", w.Result().Body(), err)
	}
}

func TestDashboardAIReadParitySurfaces(t *testing.T) {
	h, engine, _ := setupAdmin(t)
	fake := &fakeDashboardAI{}
	h.DashboardAI = fake
	readToken := issueScopedAdminToken(t, engine, `["admin.dashboard.read"]`)
	manageToken := issueScopedAdminToken(t, engine, `["admin.dashboard.read","admin.dashboard.ai.manage"]`)

	post := func(path, body string, token string) *ut.ResponseRecorder {
		return ut.PerformRequest(engine.Engine, "POST", path,
			&ut.Body{Body: strings.NewReader(body), Len: len(body)},
			ut.Header{Key: "Content-Type", Value: "application/json"}, relayAuthHeader(token))
	}

	if w := post(PathDashboardAIModelList, `{"provider_id":"p1"}`, readToken); w.Result().StatusCode() != 200 || fake.providerGetID != "p1" {
		t.Fatalf("model list status=%d body=%s", w.Result().StatusCode(), w.Result().Body())
	}
	if w := post(PathDashboardAIPolicyGet, `{}`, readToken); w.Result().StatusCode() != 200 {
		t.Fatalf("policy get status=%d body=%s", w.Result().StatusCode(), w.Result().Body())
	}
	if w := post(PathDashboardAIAccessGet, `{"provider_id":"p1"}`, readToken); w.Result().StatusCode() != 200 {
		t.Fatalf("access get status=%d body=%s", w.Result().StatusCode(), w.Result().Body())
	}
	// Model update is a manage-capability write; a read-only token is denied.
	if w := post(PathDashboardAIModelUpdate, `{"provider_id":"p1","model_id":"m1"}`, readToken); w.Result().StatusCode() != http.StatusForbidden {
		t.Fatalf("model update with read token must be 403, got %d", w.Result().StatusCode())
	}
	if w := post(PathDashboardAIModelUpdate, `{"provider_id":"p1","model_id":"m1"}`, manageToken); w.Result().StatusCode() != 200 || fake.modelUpdate == nil {
		t.Fatalf("model update status=%d body=%s", w.Result().StatusCode(), w.Result().Body())
	}
}

func TestDashboardAIProviderCreateWrite(t *testing.T) {
	h, engine, _ := setupAdmin(t)
	fake := &fakeDashboardAI{}
	h.DashboardAI = fake
	token := issueScopedAdminToken(t, engine, `["admin.dashboard.read","admin.dashboard.ai.manage"]`)
	body := `{"provider_id":"p-new","display_name":"New","base_url":"https://example.test/v1"}`
	w := ut.PerformRequest(engine.Engine, "POST", PathDashboardAIProviderCreate,
		&ut.Body{Body: strings.NewReader(body), Len: len(body)},
		ut.Header{Key: "Content-Type", Value: "application/json"},
		relayAuthHeader(token),
	)
	if w.Result().StatusCode() != http.StatusOK {
		t.Fatalf("create status=%d body=%s", w.Result().StatusCode(), w.Result().Body())
	}
	if fake.created == nil || fake.created.ProviderId != "p-new" || fake.created.BaseUrl != "https://example.test/v1" {
		t.Fatalf("create not delegated correctly: %+v", fake.created)
	}
}

func TestDashboardAIWriteRequiresManageCap(t *testing.T) {
	h, engine, _ := setupAdmin(t)
	h.DashboardAI = &fakeDashboardAI{}
	token := issueScopedAdminToken(t, engine, `["admin.dashboard.read"]`)
	body := `{"provider_id":"p-new"}`
	w := ut.PerformRequest(engine.Engine, "POST", PathDashboardAIProviderCreate,
		&ut.Body{Body: strings.NewReader(body), Len: len(body)},
		ut.Header{Key: "Content-Type", Value: "application/json"},
		relayAuthHeader(token),
	)
	if w.Result().StatusCode() != http.StatusForbidden {
		t.Fatalf("expected 403 without manage cap, got %d body=%s", w.Result().StatusCode(), w.Result().Body())
	}
}

func performAIPost(t *testing.T, engine *server.Hertz, path, body, token string) *ut.ResponseRecorder {
	t.Helper()
	w := ut.PerformRequest(engine.Engine, "POST", path,
		&ut.Body{Body: strings.NewReader(body), Len: len(body)},
		ut.Header{Key: "Content-Type", Value: "application/json"},
		relayAuthHeader(token),
	)
	return w
}

func TestDashboardAIModelDiscoverDelegates(t *testing.T) {
	h, engine, _ := setupAdmin(t)
	fake := &fakeDashboardAI{}
	h.DashboardAI = fake
	token := issueScopedAdminToken(t, engine, `["admin.dashboard.ai.manage"]`)
	w := performAIPost(t, engine, PathDashboardAIModelDiscover, `{"provider_id":"p1"}`, token)
	if w.Result().StatusCode() != http.StatusOK {
		t.Fatalf("discover status=%d body=%s", w.Result().StatusCode(), w.Result().Body())
	}
	if fake.discoverID != "p1" {
		t.Fatalf("provider id not delegated: %q", fake.discoverID)
	}
	var wire struct {
		Data struct {
			Models []struct {
				ID string `json:"id"`
			} `json:"models"`
		} `json:"data"`
	}
	if err := json.Unmarshal(w.Result().Body(), &wire); err != nil || len(wire.Data.Models) != 1 || wire.Data.Models[0].ID != "discovered-1" {
		t.Fatalf("discover wire invalid: %s %v", w.Result().Body(), err)
	}

	empty := performAIPost(t, engine, PathDashboardAIModelDiscover, `{"provider_id":"  "}`, token)
	if empty.Result().StatusCode() != http.StatusBadRequest {
		t.Fatalf("empty provider id must be 400, got %d", empty.Result().StatusCode())
	}
}

func TestDashboardAIModelDiscoverRequiresManage(t *testing.T) {
	h, engine, _ := setupAdmin(t)
	h.DashboardAI = &fakeDashboardAI{}
	token := issueScopedAdminToken(t, engine, `["admin.dashboard.read"]`)
	w := performAIPost(t, engine, PathDashboardAIModelDiscover, `{"provider_id":"p1"}`, token)
	if w.Result().StatusCode() != http.StatusForbidden {
		t.Fatalf("discover must require manage cap, got %d", w.Result().StatusCode())
	}
}

func TestDashboardAIProviderPluginListAndMutations(t *testing.T) {
	h, engine, _ := setupAdmin(t)
	fake := &fakeDashboardAI{}
	h.DashboardAI = fake
	readToken := issueScopedAdminToken(t, engine, `["admin.dashboard.read"]`)
	manageToken := issueScopedAdminToken(t, engine, `["admin.dashboard.ai.manage"]`)

	list := performAIPost(t, engine, PathDashboardAIProviderPlugins, `{}`, readToken)
	if list.Result().StatusCode() != http.StatusOK {
		t.Fatalf("plugin list status=%d body=%s", list.Result().StatusCode(), list.Result().Body())
	}
	var listWire struct {
		Data struct {
			Plugins []struct {
				PluginID string `json:"plugin_id"`
			} `json:"plugins"`
		} `json:"data"`
	}
	if err := json.Unmarshal(list.Result().Body(), &listWire); err != nil || len(listWire.Data.Plugins) != 1 {
		t.Fatalf("plugin list wire invalid: %s %v", list.Result().Body(), err)
	}

	job := performAIPost(t, engine, PathDashboardAIProviderPluginJobStatus, `{"job_id":"job-9"}`, readToken)
	if job.Result().StatusCode() != http.StatusOK || fake.pluginJobID != "job-9" {
		t.Fatalf("job status not delegated: %d %+v", job.Result().StatusCode(), fake.pluginJobID)
	}

	activate := performAIPost(t, engine, PathDashboardAIProviderPluginActivate, `{"plugin_id":"local-qwen","version":"1.4.2"}`, manageToken)
	if activate.Result().StatusCode() != http.StatusOK || fake.pluginActivate == nil || fake.pluginActivate.PluginId != "local-qwen" {
		t.Fatalf("activate not delegated: %d %+v", activate.Result().StatusCode(), fake.pluginActivate)
	}
	deactivate := performAIPost(t, engine, PathDashboardAIProviderPluginDeactivate, `{"plugin_id":"local-qwen"}`, manageToken)
	if deactivate.Result().StatusCode() != http.StatusOK || fake.pluginDeactivate == nil {
		t.Fatalf("deactivate not delegated: %d", deactivate.Result().StatusCode())
	}
	restart := performAIPost(t, engine, PathDashboardAIProviderPluginRestart, `{"plugin_id":"local-qwen"}`, manageToken)
	if restart.Result().StatusCode() != http.StatusOK || fake.pluginRestart == nil {
		t.Fatalf("restart not delegated: %d", restart.Result().StatusCode())
	}
	uninstall := performAIPost(t, engine, PathDashboardAIProviderPluginUninstall, `{"plugin_id":"local-qwen","all_versions":true}`, manageToken)
	if uninstall.Result().StatusCode() != http.StatusOK || fake.pluginUninstall == nil || !fake.pluginUninstall.AllVersions {
		t.Fatalf("uninstall not delegated: %d %+v", uninstall.Result().StatusCode(), fake.pluginUninstall)
	}

	for _, path := range []string{
		PathDashboardAIProviderPluginActivate,
		PathDashboardAIProviderPluginDeactivate,
		PathDashboardAIProviderPluginRestart,
		PathDashboardAIProviderPluginUninstall,
	} {
		denied := performAIPost(t, engine, path, `{"plugin_id":"local-qwen"}`, readToken)
		if denied.Result().StatusCode() != http.StatusForbidden {
			t.Fatalf("%s must require manage cap, got %d", path, denied.Result().StatusCode())
		}
	}

	missing := performAIPost(t, engine, PathDashboardAIProviderPluginActivate, `{"plugin_id":"  "}`, manageToken)
	if missing.Result().StatusCode() != http.StatusBadRequest {
		t.Fatalf("empty plugin id must be 400, got %d", missing.Result().StatusCode())
	}
}

func TestDashboardAICLIInstallRoutes(t *testing.T) {
	h, engine, _ := setupAdmin(t)
	h.DashboardAI = &fakeDashboardAI{}
	readToken := issueScopedAdminToken(t, engine, `["admin.dashboard.read"]`)
	manageToken := issueScopedAdminToken(t, engine, `["admin.dashboard.ai.manage"]`)

	status := performAIPost(t, engine, PathDashboardAIInstallStatus, `{"provider_id":"codex-cli"}`, readToken)
	if status.Result().StatusCode() != http.StatusOK {
		t.Fatalf("install status=%d body=%s", status.Result().StatusCode(), status.Result().Body())
	}
	start := performAIPost(t, engine, PathDashboardAIInstall, `{"provider_id":"codex-cli"}`, manageToken)
	if start.Result().StatusCode() != http.StatusOK {
		t.Fatalf("install start=%d body=%s", start.Result().StatusCode(), start.Result().Body())
	}
	denied := performAIPost(t, engine, PathDashboardAIInstall, `{"provider_id":"codex-cli"}`, readToken)
	if denied.Result().StatusCode() != http.StatusForbidden {
		t.Fatalf("install start must require manage cap, got %d", denied.Result().StatusCode())
	}
	empty := performAIPost(t, engine, PathDashboardAIInstallStatus, `{"provider_id":"  "}`, readToken)
	if empty.Result().StatusCode() != http.StatusBadRequest {
		t.Fatalf("empty provider id must be 400, got %d", empty.Result().StatusCode())
	}
}
