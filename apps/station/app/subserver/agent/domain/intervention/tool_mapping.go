package intervention

import (
	"encoding/json"
	"errors"
	"fmt"
	"strings"
)

// Errors returned by MapToolCall. Callers fail closed: any non-nil error means
// the call cannot be represented as a grantable intervention request and no
// grant may be written or matched from it.
var (
	// ErrUnsupportedToolFamily means the tool is neither a file nor a shell
	// tool; grants are only defined for those two families.
	ErrUnsupportedToolFamily = errors.New("intervention: unsupported tool family")
	// ErrRootUnavailable means no host-known root (turn config, execution
	// placement or workspace session) was supplied. Model arguments never
	// substitute for it; the mapper never invents a root.
	ErrRootUnavailable = errors.New("intervention: canonical workspace root unavailable")
	// ErrInvalidArguments means the bounded arguments are malformed or miss
	// the target/command required for the family.
	ErrInvalidArguments = errors.New("intervention: invalid tool arguments")
)

// ToolCallInput is the framework-independent view of one persisted tool call.
// It deliberately has no persistence dependency so mapping stays pure and
// unit-testable.
type ToolCallInput struct {
	// ID is the tool call id (used as Request.ID for evidence).
	ID string
	// ToolName is the model-facing tool name (stored as Request.Capability).
	ToolName string
	// CapabilityID is the catalog capability id (e.g. filesystem.write); it
	// helps classify tools whose name is not on the local_* convention.
	CapabilityID string
	// Arguments are the bounded JSON arguments.
	Arguments []byte
	// ParsedArguments optionally supplies already-decoded arguments; when set
	// it wins over Arguments.
	ParsedArguments map[string]any
	// RootFallback is the host-known canonical workspace root (turn config,
	// capability session or sandbox placement). When non-empty it is always
	// preferred over model-supplied root fields: the model never decides the
	// containment fence (plan §3.6.2).
	RootFallback string
	// ResourceRef/DeviceID identify the opaque desktop workspace resource
	// declared by the device (client resource grants). They are used only when
	// no host-known canonical root exists; they never originate from model
	// arguments. In this mode Station cannot perform path-prefix containment
	// and matches grants by resource identity plus argument fingerprint; the
	// device runtime keeps the realpath boundary.
	ResourceRef string
	DeviceID    string
}

// MapToolCall maps one tool call to a grantable Request. Unknown fields and
// malformed JSON never panic: the conservative result is an error plus a
// partially populated request that callers treat as non-grantable.
func MapToolCall(in ToolCallInput) (Request, error) {
	req := Request{
		ID:           in.ID,
		Capability:   strings.TrimSpace(in.ToolName),
		Runtime:      RuntimeDirectModel,
		Adapter:      AdapterDirectModel,
		Source:       "peers_capability",
		Risk:         RiskNormal,
		Rememberable: true,
	}

	family, body, ok := ClassifyTool(in.ToolName, in.CapabilityID)
	if !ok {
		return req, fmt.Errorf("%w: %s", ErrUnsupportedToolFamily, in.ToolName)
	}
	req.Family = family
	req.Body = body
	req.Destructive = IsDestructiveTool(in.ToolName, in.CapabilityID)

	args, err := decodeToolArguments(in)
	if err != nil {
		// Conservative defaults: no target/command, so the request can never
		// match or produce a grant. The classification is retained for logs.
		return req, err
	}

	// The containment fence comes only from the host (turn config, execution
	// placement or an activated workspace session). Model-supplied cwd/root
	// arguments are never consulted: the model cannot decide the fence
	// (plan §3.6.2). A host-known canonical root selects root mode; otherwise
	// a device-declared opaque resource identity selects resource mode, where
	// Station does not learn the path. With neither, mapping fails closed.
	root := NormalizePath(in.RootFallback)
	resourceRef := strings.TrimSpace(in.ResourceRef)
	deviceID := strings.TrimSpace(in.DeviceID)
	switch {
	case root != "":
		req.Root = root
	case resourceRef != "" && deviceID != "":
		req.ResourceRef = resourceRef
		req.DeviceID = deviceID
	default:
		return req, ErrRootUnavailable
	}

	switch family {
	case "file":
		path := firstStringArg(args, "path", "file_path", "filename", "file", "target_path", "target")
		if path == "" {
			return req, fmt.Errorf("%w: missing file path", ErrInvalidArguments)
		}
		if root != "" {
			resolved := resolveFilePath(root, path)
			req.Path = resolved
			if !IsInsideRoot(root, resolved) {
				req.Risk = RiskOutOfRoot
				req.Rememberable = false
			}
		} else {
			// Opaque resource mode: keep the target lexically cleaned but do
			// not anchor it to a fabricated root or classify escape from a
			// path Station does not know. The device runtime enforces realpath
			// containment against its registered locator before execution.
			req.Path = NormalizePath(path)
		}
	case "shell":
		command := shellCommand(args)
		if command == "" {
			return req, fmt.Errorf("%w: missing shell command", ErrInvalidArguments)
		}
		req.Command = command
		if rule := DefaultBlacklistRule(req); rule != "" {
			req.Risk = RiskBlacklist
			req.BlacklistRule = rule
			req.Rememberable = false
		}
	}

	if rule := DefaultBlacklistRule(req); rule != "" && req.Risk != RiskBlacklist {
		req.Risk = RiskBlacklist
		req.BlacklistRule = rule
		req.Rememberable = false
	}
	return req, nil
}

// ClassifyTool maps a tool name/capability id to the policy family and body
// kind. The second return reports whether the tool belongs to a grantable
// family (file/shell).
func ClassifyTool(toolName, capabilityID string) (family string, body BodyKind, ok bool) {
	name := strings.ToLower(strings.TrimSpace(toolName))
	cap := strings.ToLower(strings.TrimSpace(capabilityID))

	switch {
	case strings.HasPrefix(cap, "filesystem."):
		switch {
		case strings.Contains(cap, "edit") || strings.Contains(cap, "patch"):
			return "file", BodyEdit, true
		case strings.Contains(cap, "write"), strings.Contains(cap, "delete"),
			strings.Contains(cap, "rename"), strings.Contains(cap, "move"):
			return "file", BodyWrite, true
		default:
			return "file", BodyRead, true
		}
	case strings.HasPrefix(cap, "shell.") || strings.HasPrefix(cap, "process."):
		return "shell", BodyShell, true
	case strings.HasPrefix(cap, "tool:platform_file_"):
		switch {
		case strings.Contains(name, "delete") || strings.Contains(name, "rename") ||
			strings.Contains(name, "restore") || strings.Contains(name, "visibility"):
			return "file", BodyWrite, true
		default:
			return "file", BodyRead, true
		}
	}

	switch {
	case strings.Contains(name, "file_write") || strings.Contains(name, "file_create") ||
		strings.Contains(name, "file_delete") || strings.Contains(name, "file_rename") ||
		strings.Contains(name, "file_move"):
		return "file", BodyWrite, true
	case strings.Contains(name, "file_edit") || strings.Contains(name, "file_patch"):
		return "file", BodyEdit, true
	case strings.Contains(name, "file_read") || strings.Contains(name, "file_glob") ||
		strings.Contains(name, "file_search") || strings.Contains(name, "workspace_list") ||
		strings.Contains(name, "file_list") || strings.HasPrefix(name, "platform_file_"):
		body := BodyRead
		if strings.Contains(name, "delete") || strings.Contains(name, "rename") ||
			strings.Contains(name, "restore") || strings.Contains(name, "visibility") {
			body = BodyWrite
		}
		return "file", body, true
	case strings.Contains(name, "shell") || strings.Contains(name, "process_"):
		return "shell", BodyShell, true
	default:
		return "", "", false
	}
}

// destructiveToolTokens identify file operations that destroy, relocate or
// otherwise irreversibly change user data. Modes that auto-allow ordinary
// write/edit never auto-allow these; the classification is derived only
// from the authenticated tool name/capability id, never from model arguments.
var destructiveToolTokens = []string{"delete", "remove", "rename", "move"}

// IsDestructiveTool reports whether a tool name or capability id denotes a
// destructive file operation (delete/remove/rename/move).
func IsDestructiveTool(toolName, capabilityID string) bool {
	name := strings.ToLower(strings.TrimSpace(toolName))
	capability := strings.ToLower(strings.TrimSpace(capabilityID))
	for _, token := range destructiveToolTokens {
		if strings.Contains(name, token) || strings.Contains(capability, token) {
			return true
		}
	}
	return false
}

func decodeToolArguments(in ToolCallInput) (map[string]any, error) {
	if in.ParsedArguments != nil {
		return in.ParsedArguments, nil
	}
	if len(in.Arguments) == 0 {
		return nil, fmt.Errorf("%w: empty arguments", ErrInvalidArguments)
	}
	var args map[string]any
	if err := json.Unmarshal(in.Arguments, &args); err != nil {
		return nil, fmt.Errorf("%w: %v", ErrInvalidArguments, err)
	}
	if args == nil {
		// Valid JSON but not an object (array/scalar/null): treat as empty
		// object so extraction yields conservative missing-field errors.
		return map[string]any{}, nil
	}
	if _, ok := args["path"]; !ok {
		if nested, ok := args["params"].(map[string]any); ok {
			// Some connectors wrap invocation arguments in {"params": {...}}.
			merged := make(map[string]any, len(nested)+len(args))
			for k, v := range args {
				merged[k] = v
			}
			for k, v := range nested {
				if _, exists := merged[k]; !exists {
					merged[k] = v
				}
			}
			return merged, nil
		}
	}
	return args, nil
}

// resolveFilePath lexically anchors a workspace-relative path under root.
// Absolute paths are normalized as-is; callers then containment-check the
// result, so `../` escapes are detected instead of being trusted.
func resolveFilePath(root, target string) string {
	clean := NormalizePath(target)
	if strings.HasPrefix(clean, "/") {
		return clean
	}
	return NormalizePath(strings.TrimSuffix(root, "/") + "/" + clean)
}

func shellCommand(args map[string]any) string {
	command := firstStringArg(args, "command", "cmd", "executable", "operation")
	var argv []string
	if raw, ok := args["argv"].([]any); ok {
		for _, item := range raw {
			if s, ok := item.(string); ok && strings.TrimSpace(s) != "" {
				argv = append(argv, s)
			}
		}
	}
	if len(argv) > 0 {
		if command == "" {
			return strings.Join(argv, " ")
		}
		return strings.Join(append([]string{command}, argv...), " ")
	}
	if raw, ok := args["args"].([]any); ok && command != "" {
		tokens := []string{command}
		for _, item := range raw {
			if s, ok := item.(string); ok {
				tokens = append(tokens, s)
			}
		}
		return strings.Join(tokens, " ")
	}
	return command
}

func firstStringArg(args map[string]any, keys ...string) string {
	for _, key := range keys {
		if value, ok := args[key]; ok {
			if s, ok := value.(string); ok {
				if trimmed := strings.TrimSpace(s); trimmed != "" {
					return trimmed
				}
			}
		}
	}
	return ""
}
