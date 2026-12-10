// Package providerplugin owns the managed installation kernel for external
// Provider plugins: the provider-plugin.json package contract, install-time
// validation and safe archive extraction. It is a pure Station-side kernel:
// it never spawns plugin processes, touches the ledger or imports Station
// business subservers. Those orchestration concerns live in the Manager (T3).
package providerplugin

import (
	"encoding/json"
	"fmt"
	"path"
	"regexp"
	"runtime"
	"strings"

	"github.com/peers-labs/peers-touch/packages/sdk/go/pluginrpc"
	providerv1 "github.com/peers-labs/peers-touch/packages/sdk/go/provider/v1"
)

const (
	// ManifestFileName is the required manifest at the package root.
	ManifestFileName = "provider-plugin.json"
	// CurrentSchemaVersion is the only manifest schema version accepted in v1.
	CurrentSchemaVersion = 1

	KindModel   = "model"
	KindRuntime = "runtime"

	// Enrollment modes (PPL-D11). off/absent is the legacy spawn-trust path;
	// required mandates a successful plugin.enroll before registration.
	EnrollmentModeOff      = "off"
	EnrollmentModeRequired = "required"

	maxIDLength      = 128
	maxVersionLength = 64
	maxNameLength    = 128
	maxCapabilities  = 32
)

// pluginIDPattern matches the historical loader identity rule so an installed
// package keeps the same plugin_id namespace as the former env registration.
var pluginIDPattern = regexp.MustCompile(`^[a-z][a-z0-9._-]{0,127}$`)

// modelCapabilities is the install-time allow-list for kind=model manifests.
// It MUST stay identical to the capability set accepted by
// providerv1.ValidateDescriptor; the conformance test in this package proves
// the two lists cannot drift. The removed CLI-era "prepare_backend" and
// "backend_protocols" tokens are intentionally absent.
var modelCapabilities = map[string]struct{}{
	"connect":     {},
	"list_models": {},
	"generate":    {},
	"stream":      {},
	"cancel":      {},
}

var requiredModelCapabilities = []string{"generate", "cancel"}

// Manifest is the provider-plugin.json package descriptor (format v1).
type Manifest struct {
	SchemaVersion int    `json:"schemaVersion"`
	Kind          string `json:"kind"`
	ID            string `json:"id"`
	Version       string `json:"version"`
	Name          string `json:"name"`
	Description   string `json:"description,omitempty"`
	// Entry maps GOOS/GOARCH (e.g. "linux/amd64") to the in-package executable.
	Entry map[string]Entrypoint `json:"entry"`
	// Protocol is the supported stdio JSON-RPC protocol range.
	Protocol ProtocolRange `json:"protocol"`
	// Capabilities are the coarse host-admission declarations. The runtime
	// Describe response remains the authoritative registration contract.
	Capabilities []string    `json:"capabilities,omitempty"`
	Models       []ModelDecl `json:"models,omitempty"`
	// Enrollment is the PPL-D11 startup admission declaration. It is a
	// dedicated field and MUST NOT be folded into the closed capabilities
	// allow-list. Absent/nil means mode=off (legacy).
	Enrollment *EnrollmentDecl `json:"enrollment,omitempty"`
	Provenance Provenance      `json:"provenance,omitempty"`
}

// EnrollmentDecl declares the plugin's startup enrollment requirement.
type EnrollmentDecl struct {
	// Mode is one of off|required. Empty decodes to off.
	Mode string `json:"mode,omitempty"`
}

// EnrollmentRequired reports whether the package mandates enrollment.
func (m *Manifest) EnrollmentRequired() bool {
	return m != nil && m.Enrollment != nil && strings.TrimSpace(m.Enrollment.Mode) == EnrollmentModeRequired
}

// Entrypoint names the executable relative to the package root.
type Entrypoint struct {
	Path string   `json:"path"`
	Args []string `json:"args,omitempty"` // fixed, non-user-supplied arguments
}

// ProtocolRange is the host/plugin negotiated stdio contract range.
type ProtocolRange struct {
	Min int `json:"min"`
	Max int `json:"max"`
}

// ModelDecl is an optional static model directory carried by the package.
type ModelDecl struct {
	ID            string   `json:"id"`
	DisplayName   string   `json:"displayName,omitempty"`
	ContextWindow int32    `json:"contextWindow"`
	Protocols     []string `json:"protocols"`
}

// Provenance is non-secret attribution; it is not a security boundary.
type Provenance struct {
	Source     string `json:"source,omitempty"`
	ImportedAt string `json:"importedAt,omitempty"`
}

// ValidationError reports every manifest problem at once so the admin UI can
// show all fixable issues instead of one failure per round trip.
type ValidationError struct {
	Kind     string // "manifest_invalid"
	Problems []string
}

func (e *ValidationError) Error() string {
	return "invalid provider plugin manifest: " + strings.Join(e.Problems, "; ")
}

// HostPlatform returns the GOOS/GOARCH key used for entry selection.
func HostPlatform() string { return runtime.GOOS + "/" + runtime.GOARCH }

// ParseManifest decodes a manifest and validates it for the current host
// platform. Unknown JSON fields are tolerated so attribution/forward fields
// do not break parsing; SchemaVersion gates the contract.
func ParseManifest(raw []byte) (*Manifest, Entrypoint, error) {
	var m Manifest
	if err := json.Unmarshal(raw, &m); err != nil {
		return nil, Entrypoint{}, &ValidationError{Kind: "manifest_invalid", Problems: []string{"manifest is not valid JSON: " + err.Error()}}
	}
	entry, err := m.Lint(HostPlatform())
	if err != nil {
		return nil, Entrypoint{}, err
	}
	return &m, entry, nil
}

// Lint validates the manifest and resolves the entrypoint for hostPlatform.
// It performs no filesystem work; archive containment is enforced separately.
func (m *Manifest) Lint(hostPlatform string) (Entrypoint, error) {
	var problems []string

	if m.SchemaVersion != CurrentSchemaVersion {
		problems = append(problems, fmt.Sprintf("schemaVersion must be %d", CurrentSchemaVersion))
	}
	switch m.Kind {
	case KindModel, KindRuntime:
	default:
		problems = append(problems, `kind must be "model" or "runtime"`)
	}
	id := strings.TrimSpace(m.ID)
	if !pluginIDPattern.MatchString(id) {
		problems = append(problems, "id must match ^[a-z][a-z0-9._-]{0,127}$")
	}
	version := strings.TrimSpace(m.Version)
	if version == "" || len(version) > maxVersionLength {
		problems = append(problems, "version is required and must be at most 64 characters")
	}
	name := strings.TrimSpace(m.Name)
	if name == "" || len(name) > maxNameLength {
		problems = append(problems, "name is required and must be at most 128 characters")
	}
	if m.Protocol.Min < 1 || m.Protocol.Max < m.Protocol.Min {
		problems = append(problems, "protocol range is invalid")
	} else if m.Protocol.Min > pluginrpc.ProtocolMax || m.Protocol.Max < pluginrpc.ProtocolMin {
		problems = append(problems, fmt.Sprintf("protocol range %d..%d does not overlap host supported %d..%d",
			m.Protocol.Min, m.Protocol.Max, pluginrpc.ProtocolMin, pluginrpc.ProtocolMax))
	}

	entry, entryOK := m.Entry[hostPlatform]
	if !entryOK {
		problems = append(problems, "no executable entry for platform "+hostPlatform)
	} else {
		if strings.TrimSpace(entry.Path) == "" {
			problems = append(problems, "entry path for "+hostPlatform+" is empty")
		} else if !safeRelativePOSIX(entry.Path) {
			problems = append(problems, "entry path must be a safe relative path inside the package: "+entry.Path)
		}
		for _, arg := range entry.Args {
			if strings.ContainsAny(arg, "\x00\r\n") {
				problems = append(problems, "entry args must not contain control characters")
				break
			}
		}
	}

	lintCapabilities(m.Kind, m.Capabilities, &problems)
	lintEnrollment(m.Enrollment, &problems)
	lintModels(m.Models, &problems)

	if len(problems) > 0 {
		return Entrypoint{}, &ValidationError{Kind: "manifest_invalid", Problems: problems}
	}
	return entry, nil
}

func lintCapabilities(kind string, caps []string, problems *[]string) {
	if len(caps) > maxCapabilities {
		*problems = append(*problems, fmt.Sprintf("capabilities must contain at most %d entries", maxCapabilities))
	}
	seen := make(map[string]struct{}, len(caps))
	for _, capName := range caps {
		if strings.TrimSpace(capName) == "" {
			*problems = append(*problems, "capability names must not be empty")
			continue
		}
		if _, dup := seen[capName]; dup {
			*problems = append(*problems, "duplicate capability: "+capName)
		}
		seen[capName] = struct{}{}
		if kind == KindModel {
			if _, ok := modelCapabilities[capName]; !ok {
				*problems = append(*problems, "unknown model capability (install allow-list): "+capName)
			}
		}
	}
	if kind == KindModel {
		for _, required := range requiredModelCapabilities {
			if _, ok := seen[required]; !ok {
				*problems = append(*problems, "model plugin must declare required capability: "+required)
			}
		}
	}
}

// lintEnrollment validates the PPL-D11 declaration. An absent/empty mode is
// the legacy "off" default; any other value is a contract error so a typo
// can never silently downgrade a required package.
func lintEnrollment(enrollment *EnrollmentDecl, problems *[]string) {
	if enrollment == nil {
		return
	}
	switch strings.TrimSpace(enrollment.Mode) {
	case "", EnrollmentModeOff, EnrollmentModeRequired:
	default:
		*problems = append(*problems, `enrollment.mode must be "off" or "required"`)
	}
}

func lintModels(models []ModelDecl, problems *[]string) {
	seen := make(map[string]struct{}, len(models))
	for i, model := range models {
		if strings.TrimSpace(model.ID) == "" {
			*problems = append(*problems, fmt.Sprintf("models[%d].id is required", i))
			continue
		}
		if _, dup := seen[model.ID]; dup {
			*problems = append(*problems, "duplicate static model id: "+model.ID)
		}
		seen[model.ID] = struct{}{}
		if model.ContextWindow <= 1 {
			*problems = append(*problems, "model "+model.ID+" requires context_window > 1")
		}
		if len(model.Protocols) == 0 {
			*problems = append(*problems, "model "+model.ID+" must declare at least one protocol")
		}
		protoSeen := make(map[string]struct{}, len(model.Protocols))
		for _, protocol := range model.Protocols {
			if !providerv1.ValidProtocol(protocol) {
				*problems = append(*problems, "model "+model.ID+" declares invalid protocol: "+protocol)
			}
			if _, dup := protoSeen[protocol]; dup {
				*problems = append(*problems, "model "+model.ID+" duplicates protocol: "+protocol)
			}
			protoSeen[protocol] = struct{}{}
		}
	}
}

// safeRelativePOSIX validates a slash-separated package-relative path: no
// absolute prefix, no backslash/volume, and no ".." traversal component.
func safeRelativePOSIX(name string) bool {
	if name == "" || strings.ContainsAny(name, "\\\x00") {
		return false
	}
	if strings.HasPrefix(name, "/") || hasWindowsVolume(name) {
		return false
	}
	clean := path.Clean(name)
	if clean == ".." || strings.HasPrefix(clean, "../") {
		return false
	}
	return clean != "."
}

func hasWindowsVolume(name string) bool {
	return len(name) >= 2 && ((name[0] >= 'a' && name[0] <= 'z') || (name[0] >= 'A' && name[0] <= 'Z')) && name[1] == ':'
}
