// MCP "resources" capability for Station-owned MCP servers.
//
// The already-supported MCP tools surface the "tools" capability
// (tools/list, tools/call). This file adds the read-only "resources"
// capability as two builtin agent tools:
//
//   - mcp_list_resources: discover resources exposed by configured servers
//   - mcp_read_resource:   read one resource by its exact URI
//
// It deliberately reuses the existing JSON-RPC client seam (callMcpRuntime)
// and the McpServerService persistence/secret handling instead of introducing
// another transport or dependency. Only new declarations live in this file;
// no existing owner is modified.
package service

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
)

const (
	// mcpResourcesToolTimeout bounds one whole tool invocation, including the
	// bounded fan-out across several servers. Each individual JSON-RPC call
	// still applies the shorter mcpRuntimeTimeout inside callMcpRuntime.
	mcpResourcesToolTimeout = 20 * time.Second

	mcpResourcesDefaultLimit = 50
	mcpResourcesMaxLimit     = 100
	// mcpResourcesMaxServers bounds the cross-server discovery/read fan-out so
	// one tool call cannot open an unbounded number of live MCP sessions.
	mcpResourcesMaxServers = 32

	mcpResourceURIMaxRunes         = 2048
	mcpResourceServerNameMaxRunes  = 120
	mcpResourceCursorMaxLength     = 2048
	mcpResourceMaxNameRunes        = 200
	mcpResourceMaxDescriptionRunes = 1000
	mcpResourceMaxMimeRunes        = 256
	mcpResourceMaxErrorRunes       = 512

	// mcpResourceMaxContents bounds how many content parts one read returns.
	mcpResourceMaxContents = 8
	// mcpResourceMaxContentBytes is the per-part raw payload cap before the
	// global result-size fit. It keeps a single large blob/text bounded even
	// when the caller narrows the read to one content part.
	mcpResourceMaxContentBytes = 64 * 1024
	// mcpResourcesMaxResultBytes is the hard serialized tool-result cap. The
	// fit loops below guarantee the encoded result never exceeds it.
	mcpResourcesMaxResultBytes = maxManagementToolResultBytes
)

// MCPResourceCatalog is the narrow read-only server-resolution surface the
// resources tools need. *McpServerService satisfies it through
// ResolveMCPResourceTargets, declared in this file, so the existing MCP owner
// keeps owning persistence and secrets.
type MCPResourceCatalog interface {
	ResolveMCPResourceTargets(
		ctx context.Context,
		ptid string,
		serverName string,
	) ([]MCPResourceTarget, bool, error)
}

// MCPResourceTarget is one resolved, Station-executable MCP server. The runtime
// config and secret bundle stay unexported: they are used to dial the server
// and are never serialized into a tool result.
type MCPResourceTarget struct {
	ServerID string
	Name     string

	config  mcpRuntimeConfig
	secrets mcpSecretConfig
}

// Compile-time guard: the existing MCP owner is the catalog the wiring passes.
var _ MCPResourceCatalog = (*McpServerService)(nil)

// mcpResourceCaller performs one MCP JSON-RPC method against a resolved runtime
// config. The production value is callMcpRuntime; tests inject an in-process
// fake at this seam instead of opening real sockets.
type mcpResourceCaller func(
	ctx context.Context,
	config mcpRuntimeConfig,
	method string,
	params interface{},
) (map[string]interface{}, error)

// MCPResourcesService validates resource requests, resolves the owning
// configured servers, and normalizes/bounds the MCP resources responses.
type MCPResourcesService struct {
	catalog MCPResourceCatalog
	call    mcpResourceCaller
}

// NewMCPResourcesService builds the service against the existing MCP server
// owner. Pass the same *McpServerService instance used for tool management so
// configuration and secret resolution have one source of truth.
func NewMCPResourcesService(catalog MCPResourceCatalog) *MCPResourcesService {
	return &MCPResourcesService{catalog: catalog, call: callMcpRuntime}
}

func (s *MCPResourcesService) caller() mcpResourceCaller {
	if s != nil && s.call != nil {
		return s.call
	}
	return callMcpRuntime
}

// ---------------------------------------------------------------------------
// Result envelopes (tool JSON, not a parallel domain contract)
// ---------------------------------------------------------------------------

type mcpResourceEntry struct {
	ServerID    string `json:"server_id"`
	Server      string `json:"server"`
	URI         string `json:"uri"`
	Name        string `json:"name,omitempty"`
	Description string `json:"description,omitempty"`
	MimeType    string `json:"mimeType,omitempty"`
}

type mcpResourceServerError struct {
	Server string `json:"server"`
	Error  string `json:"error"`
}

type mcpListResourcesOutput struct {
	Resources        []mcpResourceEntry       `json:"resources"`
	NextCursor       string                   `json:"next_cursor,omitempty"`
	ServersQueried   int                      `json:"servers_queried"`
	ServersTruncated bool                     `json:"servers_truncated,omitempty"`
	Truncated        bool                     `json:"truncated,omitempty"`
	Errors           []mcpResourceServerError `json:"errors,omitempty"`
}

type mcpResourceContent struct {
	URI       string `json:"uri,omitempty"`
	MimeType  string `json:"mimeType,omitempty"`
	Encoding  string `json:"encoding"`
	Text      string `json:"text,omitempty"`
	Blob      string `json:"blob,omitempty"`
	Truncated bool   `json:"truncated,omitempty"`
}

type mcpReadResourceOutput struct {
	ServerID  string               `json:"server_id"`
	Server    string               `json:"server"`
	URI       string               `json:"uri"`
	Contents  []mcpResourceContent `json:"contents"`
	Truncated bool                 `json:"truncated,omitempty"`
}

// mcpResourceDescriptor is the normalized resources/list item.
type mcpResourceDescriptor struct {
	URI         string
	Name        string
	Description string
	MimeType    string
}

type mcpResourcePage struct {
	Resources  []mcpResourceDescriptor
	NextCursor string
}

// mcpResourceContentData is the parsed resources/read part before bounding and
// base64 encoding. Blob holds decoded bytes so truncation stays byte-exact.
type mcpResourceContentData struct {
	URI      string
	MimeType string
	Text     string
	Blob     []byte
	IsBlob   bool
}

// ---------------------------------------------------------------------------
// Server resolution (method on the existing owner, declared in this new file)
// ---------------------------------------------------------------------------

// ResolveMCPResourceTargets returns the enabled Station-owned MCP servers a
// resources call may target for ptid. A non-empty serverName selects exactly
// that named server; an empty name selects the bounded first page of every
// enabled Station-owned server. The bool reports whether the aggregate scan
// reached mcpResourcesMaxServers and dropped additional servers.
func (s *McpServerService) ResolveMCPResourceTargets(
	ctx context.Context,
	ptid string,
	serverName string,
) ([]MCPResourceTarget, bool, error) {
	ptid = strings.TrimSpace(ptid)
	if ptid == "" {
		return nil, false, capabilityInvalid("ptid is required")
	}
	name := strings.TrimSpace(serverName)
	if err := validateMCPResourceServerName(name); err != nil {
		return nil, false, err
	}

	if name != "" {
		var record persistence.McpServer
		err := s.db.WithContext(ctx).
			Where("ptid = ? AND name = ? AND deleted_at IS NULL", ptid, name).
			First(&record).Error
		if err != nil {
			return nil, false, mcpNotFound(err)
		}
		if !record.Enabled {
			return nil, false, capabilityInvalid("MCP server is disabled: " + name)
		}
		if model.ToolExecutionOwner(record.ExecutionOwner) !=
			model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_STATION {
			return nil, false, capabilityInvalid(
				"client-owned MCP server resources execute through the client capability bridge",
			)
		}
		target, err := mcpResourceTargetFromRecord(&record)
		if err != nil {
			return nil, false, err
		}
		return []MCPResourceTarget{target}, false, nil
	}

	var records []persistence.McpServer
	if err := s.db.WithContext(ctx).
		Where(
			"ptid = ? AND deleted_at IS NULL AND enabled = ? AND execution_owner = ?",
			ptid,
			true,
			int32(model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_STATION),
		).
		Order("name, server_id").
		Limit(mcpResourcesMaxServers + 1).
		Find(&records).Error; err != nil {
		return nil, false, capabilityInternal("list MCP servers for resources", err)
	}
	serversTruncated := len(records) > mcpResourcesMaxServers
	if serversTruncated {
		records = records[:mcpResourcesMaxServers]
	}
	targets := make([]MCPResourceTarget, 0, len(records))
	for i := range records {
		target, err := mcpResourceTargetFromRecord(&records[i])
		if err != nil {
			return nil, false, err
		}
		targets = append(targets, target)
	}
	return targets, serversTruncated, nil
}

func mcpResourceTargetFromRecord(record *persistence.McpServer) (MCPResourceTarget, error) {
	server, err := mcpServerModel(record)
	if err != nil {
		return MCPResourceTarget{}, err
	}
	secrets, err := decodeMcpSecrets(record)
	if err != nil {
		return MCPResourceTarget{}, err
	}
	return MCPResourceTarget{
		ServerID: record.ServerID,
		Name:     record.Name,
		config:   mcpRuntimeConfigFrom(server, secrets),
		secrets:  secrets,
	}, nil
}

// ---------------------------------------------------------------------------
// Service operations
// ---------------------------------------------------------------------------

// ListResources discovers resources on one named server or across all enabled
// Station-owned servers for the actor.
func (s *MCPResourcesService) ListResources(
	ctx context.Context,
	actorID string,
	args mcpListResourcesArgs,
) (*mcpListResourcesOutput, error) {
	if s == nil || s.catalog == nil {
		return nil, invalidToolState("MCP resources owner is unavailable")
	}
	actorID = strings.TrimSpace(actorID)
	if actorID == "" {
		return nil, capabilityInvalid("actor identity is required")
	}
	serverName := strings.TrimSpace(args.Server)
	if err := validateMCPResourceServerName(serverName); err != nil {
		return nil, err
	}
	cursor := strings.TrimSpace(args.Cursor)
	if len(cursor) > mcpResourceCursorMaxLength {
		return nil, capabilityInvalid("MCP resource cursor exceeds the bounded length")
	}
	if cursor != "" && serverName == "" {
		// Cursor state belongs to one server's pagination stream; an
		// aggregate scan cannot resume across several servers.
		return nil, capabilityInvalid("a resource cursor requires an explicit server")
	}
	limit := normalizeMCPResourceLimit(args.Limit)

	targets, serversTruncated, err := s.catalog.ResolveMCPResourceTargets(ctx, actorID, serverName)
	if err != nil {
		return nil, err
	}

	out := &mcpListResourcesOutput{
		Resources:        make([]mcpResourceEntry, 0, len(targets)),
		ServersQueried:   len(targets),
		ServersTruncated: serversTruncated,
		Errors:           []mcpResourceServerError{},
	}

	if serverName != "" {
		if len(targets) != 1 {
			return nil, capabilityInternal("resolved MCP server target count mismatch", nil)
		}
		page, err := s.listPage(ctx, targets[0], cursor)
		if err != nil {
			return nil, err
		}
		out.NextCursor = page.NextCursor
		for _, resource := range page.Resources {
			if len(out.Resources) >= limit {
				out.Truncated = true
				break
			}
			out.Resources = append(out.Resources, newMCPResourceEntry(targets[0], resource))
		}
		boundMCPListOutput(out)
		return out, nil
	}

	for _, target := range targets {
		if len(out.Resources) >= limit {
			out.Truncated = true
			break
		}
		page, err := s.listPage(ctx, target, "")
		if err != nil {
			// A single unreachable server must not hide discovery from the
			// others; the redacted failure stays visible in the envelope.
			out.Errors = append(out.Errors, mcpResourceServerError{
				Server: target.Name,
				Error:  mcpRedactedCallError(target, err),
			})
			continue
		}
		for _, resource := range page.Resources {
			if len(out.Resources) >= limit {
				out.Truncated = true
				break
			}
			out.Resources = append(out.Resources, newMCPResourceEntry(target, resource))
		}
	}
	boundMCPListOutput(out)
	return out, nil
}

// ReadResource reads one resource by exact URI. With an explicit server it
// targets that server directly; without one it searches the bounded set of
// enabled Station-owned servers and returns the first readable copy.
func (s *MCPResourcesService) ReadResource(
	ctx context.Context,
	actorID string,
	args mcpReadResourceArgs,
) (*mcpReadResourceOutput, error) {
	if s == nil || s.catalog == nil {
		return nil, invalidToolState("MCP resources owner is unavailable")
	}
	actorID = strings.TrimSpace(actorID)
	if actorID == "" {
		return nil, capabilityInvalid("actor identity is required")
	}
	uri := strings.TrimSpace(args.URI)
	if err := validateMCPResourceURI(uri); err != nil {
		return nil, err
	}
	serverName := strings.TrimSpace(args.Server)
	if err := validateMCPResourceServerName(serverName); err != nil {
		return nil, err
	}

	targets, _, err := s.catalog.ResolveMCPResourceTargets(ctx, actorID, serverName)
	if err != nil {
		return nil, err
	}
	if len(targets) == 0 {
		return nil, errcode.New(
			errcode.AgentNotFound,
			http.StatusNotFound,
			"no enabled Station-owned MCP server can serve the resource",
			nil,
		)
	}

	// An explicit server has exactly one target: surface its transport or
	// protocol failure directly instead of hiding it in a fan-out summary.
	if serverName != "" {
		data, err := s.readOnServer(ctx, targets[0], uri)
		if err != nil {
			return nil, err
		}
		return buildMCPReadOutput(targets[0], uri, data), nil
	}

	failures := make([]mcpResourceServerError, 0, len(targets))
	for _, target := range targets {
		data, err := s.readOnServer(ctx, target, uri)
		if err == nil {
			return buildMCPReadOutput(target, uri, data), nil
		}
		failures = append(failures, mcpResourceServerError{
			Server: target.Name,
			Error:  mcpRedactedCallError(target, err),
		})
	}
	detail, _ := json.Marshal(failures)
	return nil, errcode.New(
		errcode.AgentNotFound,
		http.StatusNotFound,
		"MCP resource URI was not readable on any configured Station MCP server",
		errors.New(string(detail)),
	)
}

func (s *MCPResourcesService) listPage(
	ctx context.Context,
	target MCPResourceTarget,
	cursor string,
) (mcpResourcePage, error) {
	params := map[string]interface{}{}
	if strings.TrimSpace(cursor) != "" {
		params["cursor"] = strings.TrimSpace(cursor)
	}
	response, err := s.caller()(ctx, target.config, "resources/list", params)
	if err != nil {
		return mcpResourcePage{}, fmt.Errorf(
			"list MCP resources on server %q: %s",
			target.Name,
			mcpRedactedCallError(target, err),
		)
	}
	return parseMCPResourcePage(response)
}

func (s *MCPResourcesService) readOnServer(
	ctx context.Context,
	target MCPResourceTarget,
	uri string,
) ([]mcpResourceContentData, error) {
	response, err := s.caller()(ctx, target.config, "resources/read", map[string]interface{}{
		"uri": uri,
	})
	if err != nil {
		return nil, fmt.Errorf(
			"read MCP resource on server %q: %s",
			target.Name,
			mcpRedactedCallError(target, err),
		)
	}
	return parseMCPResourceRead(response)
}

// mcpRedactedCallError removes configured secret material from an upstream
// error and bounds its length before it reaches tool output or receipts.
func mcpRedactedCallError(target MCPResourceTarget, cause error) string {
	if cause == nil {
		return ""
	}
	redacted := redactMcpRuntimeError(cause.Error(), target.secrets)
	return capRunes(strings.TrimSpace(redacted), mcpResourceMaxErrorRunes)
}

// ---------------------------------------------------------------------------
// Protocol parsing and bounding
// ---------------------------------------------------------------------------

func parseMCPResourcePage(response map[string]interface{}) (mcpResourcePage, error) {
	result, ok := response["result"].(map[string]interface{})
	if !ok {
		return mcpResourcePage{}, fmt.Errorf("MCP resources/list response did not include result")
	}
	page := mcpResourcePage{
		NextCursor: capRunes(mcpStringField(result, "nextCursor"), mcpResourceCursorMaxLength),
	}
	rawResources, exists := result["resources"]
	if !exists || rawResources == nil {
		return page, nil
	}
	values, ok := rawResources.([]interface{})
	if !ok {
		return mcpResourcePage{}, fmt.Errorf("MCP resources/list result.resources is not an array")
	}
	page.Resources = make([]mcpResourceDescriptor, 0, len(values))
	for _, value := range values {
		item, ok := value.(map[string]interface{})
		if !ok {
			continue
		}
		uri := strings.TrimSpace(mcpStringField(item, "uri"))
		if uri == "" {
			// A resource without a URI cannot be read and is not actionable.
			continue
		}
		page.Resources = append(page.Resources, mcpResourceDescriptor{
			URI:         capRunes(uri, mcpResourceURIMaxRunes),
			Name:        capRunes(strings.TrimSpace(mcpStringField(item, "name")), mcpResourceMaxNameRunes),
			Description: capRunes(strings.TrimSpace(mcpStringField(item, "description")), mcpResourceMaxDescriptionRunes),
			MimeType:    capRunes(strings.TrimSpace(mcpStringField(item, "mimeType")), mcpResourceMaxMimeRunes),
		})
	}
	return page, nil
}

func parseMCPResourceRead(response map[string]interface{}) ([]mcpResourceContentData, error) {
	result, ok := response["result"].(map[string]interface{})
	if !ok {
		return nil, fmt.Errorf("MCP resources/read response did not include result")
	}
	rawContents, exists := result["contents"]
	if !exists || rawContents == nil {
		return nil, fmt.Errorf("MCP resources/read response did not include result.contents")
	}
	values, ok := rawContents.([]interface{})
	if !ok {
		return nil, fmt.Errorf("MCP resources/read result.contents is not an array")
	}
	contents := make([]mcpResourceContentData, 0, len(values))
	for _, value := range values {
		item, ok := value.(map[string]interface{})
		if !ok {
			continue
		}
		data := mcpResourceContentData{
			URI:      capRunes(strings.TrimSpace(mcpStringField(item, "uri")), mcpResourceURIMaxRunes),
			MimeType: capRunes(strings.TrimSpace(mcpStringField(item, "mimeType")), mcpResourceMaxMimeRunes),
		}
		if text, present := item["text"].(string); present {
			data.Text = text
		} else if blob, present := item["blob"].(string); present {
			decoded, err := decodeMCPResourceBlob(strings.TrimSpace(blob))
			if err != nil {
				return nil, fmt.Errorf("decode MCP resource blob for %q: %w", data.URI, err)
			}
			data.IsBlob = true
			data.Blob = decoded
		}
		contents = append(contents, data)
	}
	return contents, nil
}

func decodeMCPResourceBlob(encoded string) ([]byte, error) {
	if decoded, err := base64.StdEncoding.DecodeString(encoded); err == nil {
		return decoded, nil
	}
	// Some servers omit canonical padding; accept the unpadded alphabet too.
	return base64.RawStdEncoding.DecodeString(encoded)
}

func newMCPResourceEntry(target MCPResourceTarget, resource mcpResourceDescriptor) mcpResourceEntry {
	return mcpResourceEntry{
		ServerID:    target.ServerID,
		Server:      target.Name,
		URI:         resource.URI,
		Name:        resource.Name,
		Description: resource.Description,
		MimeType:    resource.MimeType,
	}
}

// buildMCPReadOutput converts parsed parts into the bounded DTO. It first
// applies per-part caps and then fits the complete serialized envelope to the
// hard result cap by shrinking the largest payloads.
func buildMCPReadOutput(
	target MCPResourceTarget,
	uri string,
	data []mcpResourceContentData,
) *mcpReadResourceOutput {
	truncated := false
	if len(data) > mcpResourceMaxContents {
		data = data[:mcpResourceMaxContents]
		truncated = true
	}
	for i := range data {
		part := &data[i]
		if part.IsBlob {
			if len(part.Blob) > mcpResourceMaxContentBytes {
				part.Blob = part.Blob[:mcpResourceMaxContentBytes]
				truncated = true
			}
		} else if bounded, wasTruncated := truncateUTF8Bytes(
			part.Text, int64(mcpResourceMaxContentBytes),
		); wasTruncated {
			part.Text = bounded
			truncated = true
		}
	}
	out := &mcpReadResourceOutput{
		ServerID:  target.ServerID,
		Server:    target.Name,
		URI:       uri,
		Contents:  make([]mcpResourceContent, 0, len(data)),
		Truncated: truncated,
	}
	for _, part := range data {
		content := mcpResourceContent{URI: part.URI, MimeType: part.MimeType}
		if part.IsBlob {
			content.Encoding = "base64"
			content.Blob = base64.StdEncoding.EncodeToString(part.Blob)
		} else {
			content.Encoding = "text"
			content.Text = part.Text
		}
		out.Contents = append(out.Contents, content)
	}
	boundMCPReadOutput(out)
	return out
}

// boundMCPListOutput guarantees the encoded list stays under the result cap by
// dropping trailing entries once metadata and descriptions alone exceed it.
func boundMCPListOutput(out *mcpListResourcesOutput) {
	for len(out.Resources) > 0 {
		payload, err := json.Marshal(out)
		if err != nil {
			return
		}
		if len(payload) <= mcpResourcesMaxResultBytes {
			return
		}
		out.Resources = out.Resources[:len(out.Resources)-1]
		out.Truncated = true
	}
}

// boundMCPReadOutput guarantees the encoded read stays under the result cap by
// halving the largest text/base64 payload, then dropping empty parts.
func boundMCPReadOutput(out *mcpReadResourceOutput) {
	for len(out.Contents) > 0 {
		payload, err := json.Marshal(out)
		if err != nil {
			return
		}
		if len(payload) <= mcpResourcesMaxResultBytes {
			return
		}
		index := largestMCPReadContent(out)
		if index < 0 {
			out.Contents = out.Contents[:len(out.Contents)-1]
			out.Truncated = true
			continue
		}
		content := &out.Contents[index]
		shrunk := false
		if content.Encoding == "text" && len(content.Text) > 1 {
			halved, _ := truncateUTF8Bytes(content.Text, int64(len(content.Text)/2))
			content.Text = halved
			content.Truncated = true
			shrunk = true
		} else if content.Encoding == "base64" && content.Blob != "" {
			if raw, decodeErr := base64.StdEncoding.DecodeString(content.Blob); decodeErr == nil && len(raw) > 1 {
				content.Blob = base64.StdEncoding.EncodeToString(raw[:len(raw)/2])
				content.Truncated = true
				shrunk = true
			}
		}
		if !shrunk {
			out.Contents = append(out.Contents[:index], out.Contents[index+1:]...)
		}
		out.Truncated = true
	}
}

func largestMCPReadContent(out *mcpReadResourceOutput) int {
	index := -1
	largest := 0
	for i := range out.Contents {
		size := len(out.Contents[i].Text) + len(out.Contents[i].Blob)
		if size > largest {
			largest = size
			index = i
		}
	}
	return index
}

// ---------------------------------------------------------------------------
// Validation and small helpers
// ---------------------------------------------------------------------------

type mcpListResourcesArgs struct {
	Server string `json:"server"`
	Limit  int    `json:"limit"`
	Cursor string `json:"cursor"`
}

type mcpReadResourceArgs struct {
	URI    string `json:"uri"`
	Server string `json:"server"`
}

func normalizeMCPResourceLimit(limit int) int {
	if limit <= 0 {
		return mcpResourcesDefaultLimit
	}
	if limit > mcpResourcesMaxLimit {
		return mcpResourcesMaxLimit
	}
	return limit
}

func validateMCPResourceServerName(name string) error {
	if name == "" {
		return nil
	}
	if hasMcpControlCharacter(name) {
		return capabilityInvalid("MCP server name must not contain control characters")
	}
	if len([]rune(name)) > mcpResourceServerNameMaxRunes {
		return capabilityInvalid("MCP server name exceeds 120 characters")
	}
	return nil
}

func validateMCPResourceURI(uri string) error {
	if uri == "" {
		return capabilityInvalid("resource uri is required")
	}
	if hasMcpControlCharacter(uri) {
		return capabilityInvalid("resource uri must not contain control characters")
	}
	if len([]rune(uri)) > mcpResourceURIMaxRunes {
		return capabilityInvalid("resource uri exceeds 2048 characters")
	}
	parsed, err := url.Parse(uri)
	if err != nil || parsed.Scheme == "" {
		return capabilityInvalid("resource uri must be an absolute URI with a scheme")
	}
	return nil
}

func mcpStringField(item map[string]interface{}, key string) string {
	value, _ := item[key].(string)
	return value
}

func capRunes(value string, maxRunes int) string {
	if maxRunes <= 0 || value == "" {
		return ""
	}
	runes := []rune(value)
	if len(runes) <= maxRunes {
		return value
	}
	return string(runes[:maxRunes])
}

// ---------------------------------------------------------------------------
// Tool registration
// ---------------------------------------------------------------------------

const mcpListResourcesSchema = `{
  "type": "object",
  "properties": {
    "server": {
      "type": "string",
      "maxLength": 120,
      "description": "Optional configured MCP server name. Omit to discover resources across all enabled Station-owned MCP servers."
    },
    "limit": {
      "type": "integer",
      "minimum": 1,
      "maximum": 100,
      "description": "Maximum number of resources to return (default 50, hard max 100)."
    },
    "cursor": {
      "type": "string",
      "maxLength": 2048,
      "description": "MCP resources/list pagination cursor. Only valid together with an explicit server."
    }
  },
  "additionalProperties": false
}`

const mcpReadResourceSchema = `{
  "type": "object",
  "properties": {
    "uri": {
      "type": "string",
      "minLength": 1,
      "maxLength": 2048,
      "description": "Exact absolute MCP resource URI returned by mcp_list_resources."
    },
    "server": {
      "type": "string",
      "maxLength": 120,
      "description": "Optional configured MCP server name. Omit to search all enabled Station-owned MCP servers."
    }
  },
  "required": ["uri"],
  "additionalProperties": false
}`

// RegisterMCPResourcesTools registers the read-only MCP resources primitives.
// It is a free function (rather than a registry method) so the slice lands in
// a new file without modifying ToolRegistryService.
func RegisterMCPResourcesTools(registry *ToolRegistryService, svc *MCPResourcesService) {
	register := func(name, description, schema string, handler domain.ToolHandler) {
		registry.Register(&domain.ToolDefinition{
			Name:        name,
			Description: description,
			JSONSchema:  json.RawMessage(schema),
			Handler: func(ctx context.Context, meta *domain.ToolCallMeta, raw json.RawMessage) (*domain.ToolResult, error) {
				if svc == nil {
					return nil, invalidToolState("MCP resources owner is unavailable")
				}
				return handler(ctx, meta, raw)
			},
		})
	}

	register(
		"mcp_list_resources",
		"List read-only resources exposed by configured Station-owned MCP servers. "+
			"Optionally filter by exact server name and bound the page size. Returns each resource's "+
			"server, URI, name, description and MIME type plus an optional pagination cursor. "+
			"Use mcp_read_resource with the exact URI to read content.",
		mcpListResourcesSchema,
		func(ctx context.Context, meta *domain.ToolCallMeta, raw json.RawMessage) (*domain.ToolResult, error) {
			var args mcpListResourcesArgs
			if err := decodeAgentTool(meta, raw, &args); err != nil {
				return nil, err
			}
			callCtx, cancel := context.WithTimeout(ctx, mcpResourcesToolTimeout)
			defer cancel()
			output, err := svc.ListResources(callCtx, meta.ActorID, args)
			if err != nil {
				return nil, err
			}
			return mcpResourcesToolResult(output)
		},
	)

	register(
		"mcp_read_resource",
		"Read one resource exposed by a configured Station-owned MCP server using its exact URI. "+
			"Optionally pin the server by name; otherwise all enabled Station-owned servers are searched. "+
			"Text and base64 (blob) content is returned with bounded size and truncation markers.",
		mcpReadResourceSchema,
		func(ctx context.Context, meta *domain.ToolCallMeta, raw json.RawMessage) (*domain.ToolResult, error) {
			var args mcpReadResourceArgs
			if err := decodeAgentTool(meta, raw, &args); err != nil {
				return nil, err
			}
			callCtx, cancel := context.WithTimeout(ctx, mcpResourcesToolTimeout)
			defer cancel()
			output, err := svc.ReadResource(callCtx, meta.ActorID, args)
			if err != nil {
				return nil, err
			}
			return mcpResourcesToolResult(output)
		},
	)
}

func mcpResourcesToolResult(output interface{}) (*domain.ToolResult, error) {
	payload, err := json.Marshal(output)
	if err != nil {
		return nil, capabilityInternal("encode MCP resources result", err)
	}
	if len(payload) > mcpResourcesMaxResultBytes {
		return nil, capabilityInvalid("MCP resources result exceeds the bounded output limit; narrow the request")
	}
	return &domain.ToolResult{Content: string(payload)}, nil
}
