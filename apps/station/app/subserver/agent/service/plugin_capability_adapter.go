package service

import (
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"strings"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
)

type pluginCapabilityDefinition struct {
	PluginID       string          `json:"plugin_id"`
	ToolName       string          `json:"tool_name"`
	Description    string          `json:"description"`
	PackageVersion string          `json:"package_version"`
	Schema         json.RawMessage `json:"schema"`
	RuntimeDigest  string          `json:"runtime_digest"`
}

func pluginIdentityHash(parts ...string) string {
	h := sha256.New()
	for _, part := range parts {
		_ = binary.Write(h, binary.BigEndian, uint64(len(part)))
		_, _ = h.Write([]byte(part))
	}
	return hex.EncodeToString(h.Sum(nil))
}

func pluginCapabilityProjection(ptid string, capability *model.ClientCapability) (*model.CapabilityManifest, *domain.ToolDefinition, error) {
	raw := capability.GetPluginDefinitionJson()
	if !strings.HasPrefix(capability.GetCapabilityId(), "plugin.tool.") {
		if len(raw) != 0 {
			return nil, nil, invalidToolRequest("plugin definition requires plugin capability identity")
		}
		return nil, nil, nil
	}
	if len(raw) == 0 || len(raw) > 128*1024 {
		return nil, nil, invalidToolRequest("bounded plugin definition is required")
	}
	var definition pluginCapabilityDefinition
	if err := json.Unmarshal(raw, &definition); err != nil {
		return nil, nil, invalidToolRequest("invalid plugin definition")
	}
	nameValid := func(name string) bool {
		if name == "" || len(name) > 128 {
			return false
		}
		for _, r := range name {
			if !(r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' || r == '_' || r == '-') {
				return false
			}
		}
		return true
	}
	var schema map[string]interface{}
	if !strings.HasPrefix(ptid, "ptid:") || !nameValid(definition.PluginID) || !nameValid(definition.ToolName) ||
		definition.PackageVersion == "" || len(definition.Description) > 16*1024 ||
		json.Unmarshal(definition.Schema, &schema) != nil || schema["type"] != "object" {
		return nil, nil, invalidToolRequest("plugin identity or input schema is invalid")
	}
	digest, err := hex.DecodeString(definition.RuntimeDigest)
	if err != nil || len(digest) != 32 {
		return nil, nil, invalidToolRequest("plugin runtime digest is invalid")
	}
	identity := pluginIdentityHash(ptid, definition.PluginID, definition.ToolName)
	version := hashBytes(raw)
	if capability.GetCapabilityId() != "plugin.tool."+identity || capability.GetSchemaVersion() != version {
		return nil, nil, invalidToolRequest("plugin definition does not match signed capability identity")
	}
	name := "plugin_tool_" + identity[:24] + "_" + version[:24]
	manifest := &model.CapabilityManifest{
		CapabilityId: capability.GetCapabilityId(), Version: version,
		SourceKind:       model.CapabilitySourceKind_CAPABILITY_SOURCE_KIND_CLIENT_NATIVE,
		SourceInstanceId: name, OwnerPtid: ptid,
		DisplayMetadata:             &model.CapabilityDisplayMetadata{Name: definition.PluginID + " / " + definition.ToolName, Description: definition.Description},
		InputSchemaRef:              "inline-sha256:" + hashBytes(definition.Schema),
		OutputSchemaRef:             "schema://agent/client-tool-result",
		ExecutionOwner:              model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_CLIENT_CAPABILITY,
		RequiredRuntimeCapabilities: []string{capability.GetCapabilityId()},
		RiskClass:                   "high",
		DefaultApprovalPolicy:       model.CapabilityApprovalPolicy_CAPABILITY_APPROVAL_POLICY_MANUAL,
		SecretBoundary:              "client:plugin:" + definition.PluginID,
		Availability:                model.CapabilityAvailability_CAPABILITY_AVAILABILITY_AVAILABLE,
	}
	tool := &domain.ToolDefinition{
		Name: name, Description: definition.Description, JSONSchema: append(json.RawMessage(nil), definition.Schema...),
		CapabilityVersion: version,
		Handler: func(context.Context, *domain.ToolCallMeta, json.RawMessage) (*domain.ToolResult, error) {
			return nil, invalidToolState("plugin requires the fenced client capability executor")
		},
	}
	return manifest, tool, nil
}

func (s *ToolDispatchService) SetPluginCatalog(authority *CapabilityAuthorityService, registry *ToolRegistryService) {
	s.pluginAuthority, s.pluginRegistry = authority, registry
}

func (s *ToolDispatchService) registerPluginDefinitionsTx(tx *gorm.DB, ptid string, capabilities []*model.ClientCapability) error {
	for _, capability := range capabilities {
		manifest, _, err := pluginCapabilityProjection(ptid, capability)
		if err != nil {
			return err
		}
		if manifest == nil {
			continue
		}
		if s.pluginAuthority == nil || s.pluginRegistry == nil {
			return invalidToolState("plugin catalog is not configured")
		}
		if _, _, err := s.pluginAuthority.registerManifestTx(tx, manifest); err != nil {
			return err
		}
	}
	return nil
}

func (s *ToolDispatchService) projectPluginDefinitions(ptid string, capabilities []*model.ClientCapability) error {
	for _, capability := range capabilities {
		_, tool, err := pluginCapabilityProjection(ptid, capability)
		if err != nil {
			return err
		}
		if tool != nil && s.pluginRegistry != nil {
			s.pluginRegistry.Register(tool)
		}
	}
	return nil
}

// Reconstruct the existing in-memory registry from signed lease projections.
// It does not supply readiness: the normal live lease and current binding
// checks still decide whether these installed definitions may execute.
func (s *ToolDispatchService) RestorePluginDefinitions(ctx context.Context) error {
	db, err := s.getDB(ctx)
	if err != nil {
		return err
	}
	var rows []persistence.ClientCapabilityLease
	if err := db.WithContext(ctx).Where("revoked_at IS NULL AND expires_at > ?", s.now()).Find(&rows).Error; err != nil {
		return err
	}
	for _, row := range rows {
		var lease model.ClientCapabilityLease
		if err := proto.Unmarshal(row.LeasePayload, &lease); err != nil {
			return fmt.Errorf("decode plugin lease: %w", err)
		}
		if err := s.projectPluginDefinitions(lease.GetPtid(), lease.GetCapabilities()); err != nil {
			return err
		}
	}
	return nil
}
