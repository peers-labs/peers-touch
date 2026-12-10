package dashboard

import (
	"bytes"
	"context"
	"encoding/json"
	"mime/multipart"
	"os"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/providerplugin"
	"github.com/peers-labs/peers-touch/station/app/subserver/dashboard/application"
	"github.com/peers-labs/peers-touch/station/app/subserver/dashboard/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/dashboard/infrastructure"
	coreauth "github.com/peers-labs/peers-touch/station/frame/core/auth"
	"github.com/peers-labs/peers-touch/station/frame/core/server"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

type multipartPluginPortTest struct {
	pluginPortTest
	t          *testing.T
	spillRoot  string
	installN   int
	sawSpill   bool
	contentLen int
}

func (p *multipartPluginPortTest) StartInstallJob(_ context.Context, name string, content []byte, activate bool, _ string) (string, error) {
	p.t.Helper()
	p.installN++
	p.contentLen = len(content)
	entries, err := os.ReadDir(p.spillRoot)
	if err != nil {
		p.t.Fatal(err)
	}
	p.sawSpill = len(entries) > 0
	if name != "large.zip" || !activate || len(content) != 33<<20 || content[0] != 'x' || content[len(content)-1] != 'x' {
		p.t.Fatalf("original upload delegation changed: name=%s activate=%t size=%d", name, activate, len(content))
	}
	return "large-upload-job", nil
}

type pluginPortTest struct {
	providerplugin.ControlPort
	listCalls    int
	lastActivate *model.ActivateProviderPluginRequest
}

func (p *pluginPortTest) ListPlugins(context.Context) (*model.ListProviderPluginsResponse, error) {
	p.listCalls++
	return &model.ListProviderPluginsResponse{Plugins: []*model.ProviderPluginGroup{
		{PluginId: "llmbox", ActiveVersion: "0.1.0", Versions: []*model.ProviderPluginVersionInfo{
			{PluginId: "llmbox", Version: "0.1.0", Status: model.ProviderPluginStatus_PROVIDER_PLUGIN_STATUS_ACTIVE},
		}},
	}}, nil
}

func (p *pluginPortTest) Activate(_ context.Context, req *model.ActivateProviderPluginRequest) (*model.ActivateProviderPluginResponse, error) {
	p.lastActivate = req
	return &model.ActivateProviderPluginResponse{Installation: &model.ProviderPluginVersionInfo{
		PluginId: req.GetPluginId(), Version: req.GetVersion(),
		Status: model.ProviderPluginStatus_PROVIDER_PLUGIN_STATUS_ACTIVE,
	}}, nil
}

func (p *pluginPortTest) Deactivate(context.Context, *model.DeactivateProviderPluginRequest) (*model.DeactivateProviderPluginResponse, error) {
	return &model.DeactivateProviderPluginResponse{}, nil
}
func (p *pluginPortTest) Restart(context.Context, *model.RestartProviderPluginRequest) (*model.RestartProviderPluginResponse, error) {
	return &model.RestartProviderPluginResponse{}, nil
}
func (p *pluginPortTest) Uninstall(context.Context, *model.UninstallProviderPluginRequest) (*model.UninstallProviderPluginResponse, error) {
	return &model.UninstallProviderPluginResponse{RemovedVersions: []string{"0.1.0"}}, nil
}
func (p *pluginPortTest) StartInstallJob(context.Context, string, []byte, bool, string) (string, error) {
	return "job-test-1", nil
}
func (p *pluginPortTest) GetInstallJob(context.Context, string) (*model.ProviderPluginInstallJob, error) {
	return &model.ProviderPluginInstallJob{JobId: "job-test-1", Phase: "done", ProgressPercent: 100}, nil
}

func newPluginDashboardHandler(t *testing.T, port providerplugin.ControlPort) (*dashboardHandler, string) {
	t.Helper()
	t.Setenv("PEERS_AUTH_SECRET", "ai-plugin-test-secret")
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&domain.DashboardAdmin{}, &domain.DashboardSession{}, &domain.DashboardAuditLog{}); err != nil {
		t.Fatal(err)
	}
	admins := infrastructure.NewAdminRepository(db)
	sessions := infrastructure.NewSessionRepository(db)
	authProvider := coreauth.NewJWTProvider("ai-dashboard-jwt-test-secret", time.Hour)
	auth := application.NewAuthService(admins, sessions, infrastructure.NewAuditRepository(db), authProvider, time.Hour)
	if err := auth.EnsureSuperUser(context.Background(), "plugin-admin", "test-password"); err != nil {
		t.Fatal(err)
	}
	login, err := auth.Login(context.Background(), "plugin-admin", "test-password", "127.0.0.1", "plugin-test")
	if err != nil {
		t.Fatal(err)
	}
	return &dashboardHandler{sub: &subServer{authSvc: auth, pluginSvc: port}}, login.Token
}

func invokePluginRoute(t *testing.T, route server.Handler, token, body string) (int, map[string]any) {
	t.Helper()
	headers := map[string]string{"Content-Type": "application/json"}
	if token != "" {
		headers["Authorization"] = "Bearer " + token
	}
	req := &connectionMaterialRequest{path: route.Path(), headers: headers, body: []byte(body)}
	resp := &connectionMaterialResponse{headers: map[string]string{}}
	endpoint := route.Handler()
	for _, wrapper := range route.Wrappers() {
		endpoint = wrapper(endpoint)
	}
	if err := endpoint(context.Background(), req, resp); err != nil {
		var handlerErr *server.HandlerError
		if errorsAsHandlerErr(err, &handlerErr) {
			return handlerErr.Code, nil
		}
		t.Fatalf("route %s returned unexpected error: %v", route.Name(), err)
	}
	status := resp.status
	if status == 0 {
		status = 200
	}
	var bodyMap map[string]any
	_ = json.Unmarshal(resp.body.Bytes(), &bodyMap)
	return status, bodyMap
}

func errorsAsHandlerErr(err error, target **server.HandlerError) bool {
	for err != nil {
		if he, ok := err.(*server.HandlerError); ok {
			*target = he
			return true
		}
		type unwrapper interface{ Unwrap() error }
		u, ok := err.(unwrapper)
		if !ok {
			return false
		}
		err = u.Unwrap()
	}
	return false
}

func TestProviderPluginHandlersRequireAdminAndDelegate(t *testing.T) {
	port := &pluginPortTest{}
	h, token := newPluginDashboardHandler(t, port)
	routes := h.pluginHandlers()
	if len(routes) != 11 {
		t.Fatalf("plugin route count = %d, want 11 (10 typed + 1 upload)", len(routes))
	}

	byName := map[string]server.Handler{}
	for _, r := range routes {
		byName[r.Name()] = r
	}

	// Unauthenticated requests are rejected by the shared auth wrapper.
	if status, _ := invokePluginRoute(t, byName["dashboard-ai-provider-plugin-list"], "", "{}"); status != 401 {
		t.Fatalf("unauthenticated list status = %d, want 401", status)
	}

	// Admin list reaches the ControlPort and returns snake_case proto JSON.
	status, body := invokePluginRoute(t, byName["dashboard-ai-provider-plugin-list"], token, "{}")
	if status != 200 {
		t.Fatalf("admin list status = %d body=%v", status, body)
	}
	if port.listCalls != 1 {
		t.Fatalf("ListPlugins calls = %d, want 1", port.listCalls)
	}
	plugins, _ := body["plugins"].([]any)
	if len(plugins) != 1 {
		t.Fatalf("list body missing plugins: %v", body)
	}
	first := plugins[0].(map[string]any)
	if first["plugin_id"] != "llmbox" || first["active_version"] != "0.1.0" {
		t.Fatalf("snake_case projection wrong: %v", first)
	}

	// Activate delegates the parsed request.
	status, _ = invokePluginRoute(t, byName["dashboard-ai-provider-plugin-activate"], token,
		`{"plugin_id":"llmbox","version":"0.2.0"}`)
	if status != 200 {
		t.Fatalf("activate status = %d", status)
	}
	if port.lastActivate == nil || port.lastActivate.GetPluginId() != "llmbox" || port.lastActivate.GetVersion() != "0.2.0" {
		t.Fatalf("activate request not delegated: %+v", port.lastActivate)
	}

	// The raw upload route is registered under the multipart path.
	upload := byName["dashboard-ai-provider-plugin-upload"]
	if upload == nil || upload.Path() != "/dashboard/api/ai/provider-plugin/install/upload" {
		t.Fatalf("upload route missing or wrong path: %+v", upload)
	}
}

func TestProviderPluginHandlersUnavailableWithoutManager(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	if err != nil {
		t.Fatal(err)
	}
	_ = db
	h := &dashboardHandler{sub: &subServer{}}
	routes := h.pluginHandlers()
	byName := map[string]server.Handler{}
	for _, r := range routes {
		byName[r.Name()] = r
	}
	// No auth token -> 401 before the nil service check.
	if status, _ := invokePluginRoute(t, byName["dashboard-ai-provider-plugin-list"], "", "{}"); status != 401 {
		t.Fatalf("expected 401 without session, got %d", status)
	}
}

func TestProviderPluginUploadReleasesMultipartSpillThroughHertzBridge(t *testing.T) {
	for _, activate := range []string{"true", "invalid"} {
		t.Run(activate, func(t *testing.T) {
			spillRoot := t.TempDir()
			t.Setenv("TMPDIR", spillRoot)
			port := &multipartPluginPortTest{t: t, spillRoot: spillRoot}
			h, token := newPluginDashboardHandler(t, port)
			var route server.Handler
			for _, candidate := range h.pluginHandlers() {
				if candidate.Name() == "dashboard-ai-provider-plugin-upload" {
					route = candidate
				}
			}
			if route == nil {
				t.Fatal("original upload route missing")
			}
			var body bytes.Buffer
			form := multipart.NewWriter(&body)
			if err := form.WriteField("activate", activate); err != nil {
				t.Fatal(err)
			}
			file, err := form.CreateFormFile("archive", "large.zip")
			if err != nil {
				t.Fatal(err)
			}
			if _, err = file.Write(bytes.Repeat([]byte{'x'}, 33<<20)); err != nil {
				t.Fatal(err)
			}
			if err = form.Close(); err != nil {
				t.Fatal(err)
			}
			req := &connectionMaterialRequest{path: route.Path(), headers: map[string]string{
				"Content-Type": form.FormDataContentType(), "Authorization": "Bearer " + token,
			}, body: body.Bytes()}
			resp := &connectionMaterialResponse{headers: map[string]string{}}
			endpoint := route.Handler()
			for _, wrapper := range route.Wrappers() {
				endpoint = wrapper(endpoint)
			}
			if err = endpoint(context.Background(), req, resp); err != nil {
				t.Fatalf("original Hertz bridge: %v", err)
			}
			wantStatus := 200
			if activate == "invalid" {
				wantStatus = 400
			}
			if resp.status != wantStatus {
				t.Fatalf("status=%d want=%d body=%s", resp.status, wantStatus, resp.body.String())
			}
			if activate == "true" && (port.installN != 1 || !port.sawSpill || port.contentLen != 33<<20) {
				t.Fatalf("large upload did not exercise actual spill/delegation: %+v", port)
			}
			if activate == "invalid" && port.installN != 0 {
				t.Fatal("rejected upload reached installation")
			}
			entries, err := os.ReadDir(spillRoot)
			if err != nil || len(entries) != 0 {
				t.Fatalf("multipart spill survived request: entries=%v err=%v", entries, err)
			}
		})
	}
}
