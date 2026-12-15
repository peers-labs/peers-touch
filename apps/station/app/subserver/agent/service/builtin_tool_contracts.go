package service

import (
	"encoding/json"
	"fmt"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
)

// The generated projection and Desktop's include_str consume the same authored
// asset. This directory is static metadata; it never grants execution.
type builtinToolContract struct {
	Name              string `json:"name"`
	Description       string `json:"description"`
	ExecutionOwner    string `json:"executionOwner"`
	CapabilityID      string `json:"capabilityId"`
	Version           string `json:"version"`
	CapabilityPrimary string `json:"capabilityPrimary"`
	ReplayPolicy      string `json:"replayPolicy"`
	// NativePlatforms is the authored platform matrix (e.g. ["android","ios"]).
	// Absent means the method is available on every platform, matching the
	// Desktop Rust supports_desktop is_none_or semantics.
	NativePlatforms []string        `json:"nativePlatforms"`
	Schema          json.RawMessage `json:"schema"`
}

var builtinContracts = loadBuiltinToolContracts()

func loadBuiltinToolContracts() map[string]builtinToolContract {
	var catalog struct {
		Tools []builtinToolContract `json:"tools"`
	}
	if err := json.Unmarshal([]byte(builtinToolContractJSON), &catalog); err != nil {
		panic(fmt.Sprintf("invalid compiled builtin tool contracts: %v", err))
	}
	contracts := make(map[string]builtinToolContract, len(catalog.Tools))
	for _, definition := range catalog.Tools {
		if definition.Name == "" || !json.Valid(definition.Schema) {
			panic("invalid compiled builtin tool definition")
		}
		if _, duplicate := contracts[definition.Name]; duplicate {
			panic("duplicate compiled builtin tool name: " + definition.Name)
		}
		contracts[definition.Name] = definition
	}
	return contracts
}

func builtinContract(name string) builtinToolContract {
	definition, exists := builtinContracts[name]
	if !exists {
		panic("missing compiled builtin tool definition: " + name)
	}
	// Callers must not mutate the compiled directory's schema.
	definition.Schema = append(json.RawMessage(nil), definition.Schema...)
	return definition
}

func builtinSchema(name string) json.RawMessage {
	return builtinContract(name).Schema
}

func builtinDescription(name string) string {
	return builtinContract(name).Description
}

// Multiple tools may consume one capability. Its manifest is authored by the
// declared primary tool, independent of registration or alphabetic scan order.
func builtinCapabilityPrimary(definition *domain.ToolDefinition) *domain.ToolDefinition {
	contract, ok := builtinContracts[definition.Name]
	if !ok || contract.CapabilityPrimary == "" {
		return definition
	}
	primary := builtinContract(contract.CapabilityPrimary)
	return &domain.ToolDefinition{Name: primary.Name, Description: primary.Description, JSONSchema: primary.Schema}
}
