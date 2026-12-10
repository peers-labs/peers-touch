package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sync"
	"time"

	providerv1 "github.com/peers-labs/peers-touch/packages/sdk/go/provider/v1"
	runtimev1 "github.com/peers-labs/peers-touch/packages/sdk/go/runtime/v1"
	"github.com/peers-labs/peers-touch/station/app/infrastructure/pluginruntime"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/catalog"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/providerplugin"
)

type ProviderPluginConfig struct {
	Kind     string   `json:"kind,omitempty"` // model (default) or runtime
	PluginID string   `json:"plugin_id"`
	Version  string   `json:"version"`
	ExecPath string   `json:"exec_path"`
	Args     []string `json:"args,omitempty"`
	// PPL-D11 managed enrollment. EnrollmentToken is injected as
	// PEERS_PLUGIN_ENROLLMENT_TOKEN; EnrollmentRequired fences registration on
	// a successful plugin.enroll verified by EnrollmentVerifier.
	EnrollmentToken    string
	EnrollmentRequired bool
	EnrollmentVerifier enrollmentVerifier
}

type ProviderPlugin struct {
	state             *pluginruntime.State
	client            *providerv1.Client
	descriptor        *providerv1.DescribeResponse
	id                string
	protocol          string
	dir               string
	closeOnce         sync.Once
	registered        bool
	catalogRegistered bool
	runtimeClient     *runtimev1.Client
	runtimeDescriptor *runtimev1.DescribeResponse
	runtimeRegistered bool

	// Lifecycle ownership metadata used by the managed ProviderPluginManager.
	kind              string
	version           string
	modelAdapter      providerAdapter
	catalogProjection catalog.CatalogProvider
	runtimeAdapter    runtimeAdapter
	runtimeProjection catalog.CatalogProvider
}

var providerPluginID = regexp.MustCompile(`^[a-z][a-z0-9._-]{0,127}$`)

// LoadProviderPlugin uses the same private probe as managed activation, then
// publishes the validated handle for direct installation callers.
func LoadProviderPlugin(ctx context.Context, config ProviderPluginConfig) (*ProviderPlugin, error) {
	plugin, err := probeProviderPlugin(ctx, config)
	if err != nil {
		return nil, err
	}
	if err := plugin.AttachProjections(); err != nil {
		_ = plugin.Close(ctx)
		return nil, err
	}
	return plugin, nil
}

// probeProviderPlugin prepares a candidate without changing live registries.
// The lifecycle owner publishes it only after this complete probe succeeds.
func probeProviderPlugin(ctx context.Context, config ProviderPluginConfig) (*ProviderPlugin, error) {
	if !providerPluginID.MatchString(config.PluginID) || config.Version == "" ||
		!filepath.IsAbs(config.ExecPath) ||
		(config.Kind != "" && config.Kind != "model" && config.Kind != "runtime") {
		return nil, fmt.Errorf("plugin ID, version and absolute executable path are required")
	}
	dir, err := os.MkdirTemp("", "pt-provider-plugin-")
	if err != nil {
		return nil, err
	}
	kind := config.Kind
	if kind == "" {
		kind = "model"
	}
	plugin := &ProviderPlugin{
		id: config.PluginID, protocol: "plugin:" + config.PluginID, dir: dir,
		kind: kind, version: config.Version,
	}
	defer func() {
		if err != nil {
			_ = plugin.Close(ctx)
		}
	}()
	env := []string{"PATH=" + os.Getenv("PATH"), "HOME=" + dir, "TMPDIR=" + dir,
		"XDG_CONFIG_HOME=" + dir, "XDG_CACHE_HOME=" + dir, "LANG=C.UTF-8"}
	if config.EnrollmentToken != "" {
		env = append(env, providerplugin.EnvEnrollmentToken+"="+config.EnrollmentToken)
	}
	var gate *enrollmentGate
	hostHandlers := map[string]pluginruntime.HostMethodHandler{}
	if config.EnrollmentRequired {
		if config.EnrollmentVerifier == nil {
			return nil, &providerplugin.EnrollmentError{Kind: providerplugin.EnrollmentUnavailable, Reason: "enrollment verifier not configured"}
		}
		gate = newEnrollmentGate()
		hostHandlers[providerv1.MethodEnroll] = enrollHandler(gate, config.EnrollmentVerifier)
	}
	plugin.state, err = pluginruntime.Start(ctx, pluginruntime.ProcessConfig{
		ExecPath: config.ExecPath, Args: config.Args, Dir: dir,
		Env: env, StopGrace: time.Second, HostHandlers: hostHandlers,
	})
	if err != nil {
		// If the initialize-time enroll was rejected, the enroll handler already
		// captured the typed EnrollmentError on the gate; surface it instead of
		// the generic handshake failure so code 12/reason reaches the ledger/UI.
		if gate != nil {
			if gateErr := gate.terminalError(); gateErr != nil {
				return nil, gateErr
			}
		}
		return nil, err
	}
	if gate != nil {
		claim, gateErr := gate.wait(ctx, 10*time.Second)
		if gateErr != nil {
			return nil, gateErr
		}
		if claim.PluginID != config.PluginID || claim.Version != config.Version {
			return nil, &providerplugin.EnrollmentError{Kind: providerplugin.EnrollmentInvalid, Reason: "enrollment identity mismatch"}
		}
	}
	if kind == "runtime" {
		if err = plugin.activateRuntime(ctx, config); err != nil {
			return nil, err
		}
		// Exit ownership belongs to the managed ProviderPluginManager, which is
		// the sole Exited subscriber and owns restart/supervision policy.
		return plugin, nil
	}
	plugin.client = providerv1.NewClient(plugin.state)
	handshakeCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	descriptor, err := plugin.client.Describe(handshakeCtx)
	if err != nil {
		err = providerPluginCallError(err)
		return nil, err
	}
	if descriptor.PluginId != config.PluginID || descriptor.Version != config.Version {
		err = fmt.Errorf("provider plugin identity differs from installed configuration")
		return nil, err
	}
	plugin.descriptor = descriptor
	models, err := providerPluginModels(descriptor.Models, descriptor.Kind)
	if err != nil {
		return nil, err
	}
	adapter := providerAdapter{kind: plugin.protocol, runtimeKind: descriptor.Kind, version: descriptor.Version,
		call: func(ctx context.Context, service *ProviderService, in providerInvocation) (*ProviderCallResponse, error) {
			return plugin.generate(ctx, service, in)
		}}
	if providerv1.HasCapability(descriptor, "list_models") {
		adapter.listModels = plugin.listModels
	}
	projection := catalog.CatalogProvider{
		ID: config.PluginID, Name: descriptor.Name, Enabled: true, Protocol: plugin.protocol,
		RuntimeKind: descriptor.Kind, Discovery: "static", Models: models,
	}
	if providerv1.HasCapability(descriptor, "list_models") {
		projection.Discovery = "plugin"
	}
	if providerv1.HasCapability(descriptor, "stream") {
		projection.Capabilities = []string{"streaming"}
	}
	plugin.modelAdapter = adapter
	plugin.catalogProjection = projection
	return plugin, nil
}

// registerModelProjections registers the model adapter and catalog projection.
// It is used both by initial load and by hot-swap rollback re-attachment.
func (p *ProviderPlugin) registerModelProjections() error {
	if !p.registered {
		if err := providerAdapters.register(p.protocol, p.modelAdapter); err != nil {
			return err
		}
		p.registered = true
	}
	if !p.catalogRegistered {
		if err := catalog.Register(p.catalogProjection); err != nil {
			return err
		}
		p.catalogRegistered = true
	}
	return nil
}

func (p *ProviderPlugin) listModels(ctx context.Context, record *persistence.AgentProvider) ([]catalog.CatalogModel, time.Time, error) {
	connection, err := providerPluginConnection(record)
	if err != nil {
		return nil, time.Time{}, err
	}
	result, err := p.client.ListModels(ctx, connection)
	if err != nil {
		return nil, time.Time{}, providerPluginCallError(err)
	}
	models, err := providerPluginModels(result.Models, p.descriptor.Kind)
	if err != nil {
		return nil, time.Time{}, err
	}
	if err := publishProviderExchange(ctx, record, p.descriptor.Version, result.Exchange); err != nil {
		return nil, time.Time{}, err
	}
	return models, time.Now().UTC(), nil
}

func (p *ProviderPlugin) Close(ctx context.Context) error {
	p.closeOnce.Do(func() {
		if p.registered {
			providerAdapters.remove(p.protocol)
		}
		if p.runtimeRegistered {
			runtimeAdapters.remove(p.protocol)
		}
		if p.catalogRegistered {
			catalog.Unregister(p.id)
		}
		if p.state != nil {
			_ = p.state.Stop(ctx)
		}
		_ = os.RemoveAll(p.dir)
	})
	return nil
}

// Exited exposes the process exit channel to the Manager (sole subscriber).
func (p *ProviderPlugin) Exited() <-chan struct{} { return p.state.Exited() }

// PluginID returns the stable plugin identifier (protocol plugin:<id> anchor).
func (p *ProviderPlugin) PluginID() string { return p.id }

// PluginVersion returns the validated installed version.
func (p *ProviderPlugin) PluginVersion() string { return p.version }

// PluginKind returns "model" or "runtime".
func (p *ProviderPlugin) PluginKind() string { return p.kind }

// DetachProjections removes adapter/catalog registrations while keeping the
// process alive (hot swap window or crash restart). Flags are cleared so a
// later Close does not double-remove.
func (p *ProviderPlugin) DetachProjections() {
	if p.registered {
		providerAdapters.remove(p.protocol)
		p.registered = false
	}
	if p.runtimeRegistered {
		runtimeAdapters.remove(p.protocol)
		p.runtimeRegistered = false
	}
	if p.catalogRegistered {
		catalog.Unregister(p.id)
		p.catalogRegistered = false
	}
}

// AttachProjections publishes a validated candidate or re-registers a
// still-alive handle after a failed swap / registry or ledger switch.
func (p *ProviderPlugin) AttachProjections() error {
	if p.kind == "runtime" {
		if !p.runtimeRegistered {
			if err := runtimeAdapters.register(p.protocol, p.runtimeAdapter); err != nil {
				return err
			}
			p.runtimeRegistered = true
		}
		if !p.catalogRegistered {
			if err := catalog.Register(p.runtimeProjection); err != nil {
				return err
			}
			p.catalogRegistered = true
		}
		return nil
	}
	return p.registerModelProjections()
}

func providerPluginModels(items []*providerv1.Model, kind string) ([]catalog.CatalogModel, error) {
	models := make([]catalog.CatalogModel, 0, len(items))
	seen := make(map[string]bool)
	for _, item := range items {
		if item == nil || item.Id == "" || item.ContextWindow <= 1 || seen[item.Id] ||
			(kind == "http" && len(item.Protocols) == 0) {
			return nil, fmt.Errorf("invalid provider plugin model directory")
		}
		seen[item.Id] = true
		if err := providerv1.ValidateProtocols(item.Protocols); err != nil {
			return nil, err
		}
		capabilities := append([]string(nil), item.Capabilities...)
		models = append(models, catalog.CatalogModel{ID: item.Id, DisplayName: item.DisplayName,
			Type: item.Type, ContextWindow: int(item.ContextWindow), Enabled: true,
			Capabilities: capabilities, Protocols: append([]string(nil), item.Protocols...)})
	}
	return models, nil
}

func providerPluginConnection(record *persistence.AgentProvider) (*providerv1.Connection, error) {
	state, err := providerCredentialState(record)
	if err != nil {
		return nil, err
	}
	config := make(map[string]string)
	if len(record.Config) > 0 && string(record.Config) != "null" {
		var values map[string]json.RawMessage
		if json.Unmarshal(record.Config, &values) != nil {
			return nil, fmt.Errorf("invalid provider configuration")
		}
		for name, raw := range values {
			var value string
			if json.Unmarshal(raw, &value) != nil {
				value = string(raw)
			}
			config[name] = value
		}
	}
	return &providerv1.Connection{ProviderId: record.Name, RecordId: record.ID,
		ConfigVersion: fmt.Sprint(record.Version), BaseUrl: record.BaseURL, Config: config,
		Credential: state.Source, Derived: matchingDerivedCredential(state, record, providerAdapterVersion(record.Protocol))}, nil
}

func (p *ProviderPlugin) generate(ctx context.Context, service *ProviderService, in providerInvocation) (*ProviderCallResponse, error) {
	connection, err := providerPluginConnection(in.provider)
	if err != nil {
		return nil, err
	}
	req := in.request
	request := &providerv1.GenerateRequest{Connection: connection, Model: in.model,
		SystemPrompt: req.SystemPrompt, MaxOutputTokens: int32(in.maxOutputTokens),
		Effort: req.Effort, ThinkingMode: in.thinkingMode}
	messages, err := toOpenAIMessages(req.Messages)
	if err != nil {
		return nil, err
	}
	for _, message := range messages {
		content, _ := message.Content.(string)
		wire := &providerv1.Message{Role: message.Role, Content: content, ToolCallId: message.ToolCallID}
		for _, tool := range message.ToolCalls {
			wire.ToolCalls = append(wire.ToolCalls, &providerv1.ToolCall{Id: tool.ID,
				Name: tool.Function.Name, Arguments: tool.Function.Arguments})
		}
		request.Messages = append(request.Messages, wire)
	}
	for _, attachment := range req.Attachments {
		if attachment.OmissionReason != "" {
			continue
		}
		if attachment.Ref == nil {
			return nil, fmt.Errorf("attachment reference is missing")
		}
		request.Attachments = append(request.Attachments, &providerv1.Attachment{
			Id: attachment.Ref.AttachmentId, Name: attachment.Ref.Filename,
			MimeType: attachment.Ref.MimeType, Data: attachment.Body})
	}
	for _, tool := range req.Tools {
		if tool == nil {
			return nil, fmt.Errorf("tool definition is missing")
		}
		request.Tools = append(request.Tools, &providerv1.Tool{Name: tool.Name,
			Description: tool.Description, ParametersJson: string(tool.JSONSchema)})
	}
	var sink providerv1.EventSink
	if req.DeltaSink != nil && providerv1.HasCapability(p.descriptor, "stream") {
		sink = func(ctx context.Context, event *providerv1.StreamEvent) error {
			if event.Type == "tool_call_delta" {
				return nil
			} // final result owns tool execution
			kind := "text"
			if event.Type == "reasoning_delta" {
				kind = "thinking"
			}
			return req.DeltaSink(ctx, ProviderDelta{Type: kind, Content: event.Content})
		}
	}
	result, err := p.client.Generate(ctx, request, sink)
	if err != nil {
		return nil, providerPluginCallError(err)
	}
	if result.Exchange != nil {
		if err := publishProviderExchange(ctx, in.provider, p.descriptor.Version, result.Exchange); err != nil {
			return nil, err
		}
	}
	response := &ProviderCallResponse{Content: result.Content, Model: result.Model,
		FinishReason: result.FinishReason, Streamed: sink != nil}
	for _, tool := range result.ToolCalls {
		if tool == nil || tool.Id == "" || tool.Name == "" || !json.Valid([]byte(tool.Arguments)) {
			return nil, fmt.Errorf("provider returned an invalid tool call")
		}
		response.ToolCalls = append(response.ToolCalls, ProviderToolCall{ID: tool.Id,
			Name: tool.Name, Arguments: tool.Arguments})
	}
	if usage := result.Usage; usage != nil {
		if usage.InputTokens < 0 || usage.OutputTokens < 0 {
			return nil, fmt.Errorf("invalid provider token usage")
		}
		response.InputTokens, response.OutputTokens = int(usage.InputTokens), int(usage.OutputTokens)
		response.BilledMoney, response.BillingSource = usage.BilledMoney, usage.BillingSource
		response.BillingCurrency, response.CacheHit = usage.BillingCurrency, usage.CacheHit
	}
	return response, nil
}

// Never log plugin diagnostics or error text. Preserve only known categories
// through the existing HTTP error classifier.
func providerPluginCallError(err error) error {
	if errors.Is(err, context.Canceled) {
		return context.Canceled
	}
	if errors.Is(err, context.DeadlineExceeded) {
		return context.DeadlineExceeded
	}
	var typed *providerv1.Error
	if errors.As(err, &typed) {
		status := http.StatusBadGateway
		kind := typed.Details.GetKind()
		switch kind {
		case "cancelled":
			return context.Canceled
		case "invalid_request":
			status = http.StatusBadRequest
		case "unauthorized":
			status = http.StatusUnauthorized
		case "rate_limit":
			status = http.StatusTooManyRequests
		case "unavailable":
			status = http.StatusServiceUnavailable
		default:
			kind = "internal"
		}
		return &ProviderHTTPError{Provider: "plugin", StatusCode: status, Body: kind}
	}
	return fmt.Errorf("provider plugin transport or result failed")
}
