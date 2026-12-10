package dashboard

import (
	"context"
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/providerplugin"
	"github.com/peers-labs/peers-touch/station/app/subserver/dashboard/domain"
	"github.com/peers-labs/peers-touch/station/frame/core/server"
	"google.golang.org/protobuf/encoding/protojson"
)

// pluginEndpoint mirrors aiEndpoint but authorizes and invokes the managed
// Provider plugin lifecycle ControlPort. Installation authority is limited to
// Dashboard super/admin sessions; Actor JWTs never reach these handlers.
func pluginEndpoint[Q, R any](h *dashboardHandler,
	invoke func(context.Context, providerplugin.ControlPort, *Q) (*R, error),
) func(context.Context, *Q) (*R, error) {
	return func(ctx context.Context, request *Q) (*R, error) {
		claims := getClaims(ctx)
		if claims == nil || (claims.Role != string(domain.AdminRoleSuper) && claims.Role != string(domain.AdminRoleAdmin)) {
			return nil, server.NewHandlerError(http.StatusForbidden, "Dashboard administrator session is required")
		}
		if h.sub.pluginSvc == nil {
			return nil, server.NewHandlerError(http.StatusServiceUnavailable, "Provider plugin lifecycle is unavailable")
		}
		result, err := invoke(ctx, h.sub.pluginSvc, request)
		if err == nil {
			return result, nil
		}
		if errors.Is(err, providerplugin.ErrTopologyUnsupported) {
			return nil, server.NewHandlerError(http.StatusConflict, err.Error())
		}
		if errors.Is(err, providerplugin.ErrEnrollmentAmbiguous) {
			return nil, server.NewHandlerError(http.StatusConflict, err.Error())
		}
		var enrollmentErr *providerplugin.EnrollmentError
		if errors.As(err, &enrollmentErr) {
			switch enrollmentErr.Kind {
			case providerplugin.EnrollmentInvalid:
				return nil, server.NewHandlerError(http.StatusConflict, enrollmentErr.Error())
			case providerplugin.EnrollmentUnsupported:
				return nil, server.NewHandlerError(http.StatusBadRequest, enrollmentErr.Error())
			case providerplugin.EnrollmentUnavailable:
				return nil, server.NewHandlerError(http.StatusServiceUnavailable, enrollmentErr.Error())
			default:
				return nil, server.NewHandlerError(http.StatusConflict, enrollmentErr.Error())
			}
		}
		var validation *providerplugin.ValidationError
		var archive *providerplugin.ArchiveError
		if errors.As(err, &validation) || errors.As(err, &archive) {
			return nil, server.NewHandlerError(http.StatusBadRequest, err.Error())
		}
		return nil, server.InternalErrorWithCause("Provider plugin control request failed", err)
	}
}

func (h *dashboardHandler) pluginHandlers() []server.Handler {
	auth := func(next server.EndpointHandler) server.EndpointHandler {
		return h.connectionMaterialResponseWrapper()(h.authWrapper()(next))
	}
	return []server.Handler{
		server.NewTypedHandler("dashboard-ai-provider-plugin-list", "/dashboard/api/ai/provider-plugin/list", server.POST,
			pluginEndpoint(h, func(ctx context.Context, port providerplugin.ControlPort, _ *model.ListProviderPluginsRequest) (*model.ListProviderPluginsResponse, error) {
				return port.ListPlugins(ctx)
			}), auth),
		server.NewTypedHandler("dashboard-ai-provider-plugin-install-status", "/dashboard/api/ai/provider-plugin/install/status", server.POST,
			pluginEndpoint(h, func(ctx context.Context, port providerplugin.ControlPort, req *model.GetProviderPluginInstallJobRequest) (*model.GetProviderPluginInstallJobResponse, error) {
				job, err := port.GetInstallJob(ctx, req.GetJobId())
				if err != nil {
					return nil, err
				}
				return &model.GetProviderPluginInstallJobResponse{Job: job}, nil
			}), auth),
		server.NewTypedHandler("dashboard-ai-provider-plugin-activate", "/dashboard/api/ai/provider-plugin/activate", server.POST,
			pluginEndpoint(h, func(ctx context.Context, port providerplugin.ControlPort, req *model.ActivateProviderPluginRequest) (*model.ActivateProviderPluginResponse, error) {
				return port.Activate(ctx, req)
			}), auth),
		server.NewTypedHandler("dashboard-ai-provider-plugin-deactivate", "/dashboard/api/ai/provider-plugin/deactivate", server.POST,
			pluginEndpoint(h, func(ctx context.Context, port providerplugin.ControlPort, req *model.DeactivateProviderPluginRequest) (*model.DeactivateProviderPluginResponse, error) {
				return port.Deactivate(ctx, req)
			}), auth),
		server.NewTypedHandler("dashboard-ai-provider-plugin-restart", "/dashboard/api/ai/provider-plugin/restart", server.POST,
			pluginEndpoint(h, func(ctx context.Context, port providerplugin.ControlPort, req *model.RestartProviderPluginRequest) (*model.RestartProviderPluginResponse, error) {
				return port.Restart(ctx, req)
			}), auth),
		server.NewTypedHandler("dashboard-ai-provider-plugin-uninstall", "/dashboard/api/ai/provider-plugin/uninstall", server.POST,
			pluginEndpoint(h, func(ctx context.Context, port providerplugin.ControlPort, req *model.UninstallProviderPluginRequest) (*model.UninstallProviderPluginResponse, error) {
				return port.Uninstall(ctx, req)
			}), auth),
		server.NewTypedHandler("dashboard-ai-provider-plugin-enrollment-issue", "/dashboard/api/ai/provider-plugin/enrollment/issue", server.POST,
			pluginEndpoint(h, func(ctx context.Context, _ providerplugin.ControlPort, req *model.IssueProviderPluginEnrollmentTokenRequest) (*model.IssueProviderPluginEnrollmentTokenResponse, error) {
				return h.issueEnrollmentToken(ctx, req)
			}), auth),
		server.NewTypedHandler("dashboard-ai-provider-plugin-enrollment-rotate", "/dashboard/api/ai/provider-plugin/enrollment/rotate", server.POST,
			pluginEndpoint(h, func(ctx context.Context, _ providerplugin.ControlPort, req *model.RotateProviderPluginEnrollmentTokenRequest) (*model.RotateProviderPluginEnrollmentTokenResponse, error) {
				return h.rotateEnrollmentToken(ctx, req)
			}), auth),
		server.NewTypedHandler("dashboard-ai-provider-plugin-enrollment-list", "/dashboard/api/ai/provider-plugin/enrollment/list", server.POST,
			pluginEndpoint(h, func(ctx context.Context, _ providerplugin.ControlPort, req *model.ListProviderPluginEnrollmentTokensRequest) (*model.ListProviderPluginEnrollmentTokensResponse, error) {
				return h.listEnrollmentTokens(ctx, req)
			}), auth),
		server.NewTypedHandler("dashboard-ai-provider-plugin-enrollment-revoke", "/dashboard/api/ai/provider-plugin/enrollment/revoke", server.POST,
			pluginEndpoint(h, func(ctx context.Context, _ providerplugin.ControlPort, req *model.RevokeProviderPluginEnrollmentTokenRequest) (*model.RevokeProviderPluginEnrollmentTokenResponse, error) {
				return h.revokeEnrollmentToken(ctx, req)
			}), auth),
		// Multipart package upload — raw handler (same rationale as OSS upload):
		// stream the archive through ParseMultipartForm instead of the JSON codec.
		// The auth wrapper authenticates the session; this handler repeats the
		// super/admin role check because raw handlers bypass pluginEndpoint.
		server.NewHTTPHandler("dashboard-ai-provider-plugin-upload", "/dashboard/api/ai/provider-plugin/install/upload", server.POST,
			server.HTTPHandlerFunc(h.handleProviderPluginUpload), auth),
	}
}

// handleProviderPluginUpload accepts a provider-plugin.zip upload and starts an
// asynchronous install job.
func (h *dashboardHandler) handleProviderPluginUpload(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	claims := getClaims(ctx)
	if claims == nil || (claims.Role != string(domain.AdminRoleSuper) && claims.Role != string(domain.AdminRoleAdmin)) {
		writeJSONError(w, http.StatusForbidden, "admin_session_required", "Dashboard administrator session is required")
		return
	}
	if h.sub.pluginSvc == nil {
		writeJSONError(w, http.StatusServiceUnavailable, "plugin_control_unavailable", "Provider plugin lifecycle is unavailable")
		return
	}

	// Bound the body before multipart parsing (archive limit + form overhead).
	r.Body = http.MaxBytesReader(w, r.Body, providerplugin.MaxArchiveBytes+(1<<20))
	// The Hertz bridge calls this handler directly; there is no net/http server
	// to release ParseMultipartForm's temporary files after the request.
	defer func() {
		if r.MultipartForm != nil {
			_ = r.MultipartForm.RemoveAll()
		}
	}()
	if err := r.ParseMultipartForm(32 << 20); err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid_multipart", "invalid or oversized multipart upload: "+err.Error())
		return
	}
	file, header, err := r.FormFile("archive")
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, "archive_required", "multipart field 'archive' with the plugin zip is required")
		return
	}
	defer file.Close()
	content, err := io.ReadAll(io.LimitReader(file, providerplugin.MaxArchiveBytes+1))
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, "archive_read_failed", err.Error())
		return
	}
	if int64(len(content)) > providerplugin.MaxArchiveBytes {
		writeJSONError(w, http.StatusRequestEntityTooLarge, "archive_too_large", "plugin archive exceeds 200 MiB")
		return
	}

	activate := true
	if raw := strings.TrimSpace(r.FormValue("activate")); raw != "" {
		activate, err = strconv.ParseBool(raw)
		if err != nil {
			writeJSONError(w, http.StatusBadRequest, "invalid_activate", "activate must be a boolean")
			return
		}
	}
	expectedSHA := strings.TrimSpace(r.FormValue("expected_sha256"))

	jobID, err := h.sub.pluginSvc.StartInstallJob(ctx, header.Filename, content, activate, expectedSHA)
	if err != nil {
		if errors.Is(err, providerplugin.ErrTopologyUnsupported) {
			writeJSONError(w, http.StatusConflict, "topology_unsupported", err.Error())
			return
		}
		var validation *providerplugin.ValidationError
		var archiveErr *providerplugin.ArchiveError
		if errors.As(err, &validation) || errors.As(err, &archiveErr) {
			writeJSONError(w, http.StatusBadRequest, "invalid_package", err.Error())
			return
		}
		writeJSONError(w, http.StatusInternalServerError, "install_start_failed", err.Error())
		return
	}

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	payload, _ := (protojson.MarshalOptions{UseProtoNames: true}).Marshal(
		&model.InstallProviderPluginStartResponse{JobId: jobID})
	_, _ = w.Write(payload)
}
