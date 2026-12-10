package cli

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"os"
	"path/filepath"
	"strings"

	runtimev1 "github.com/peers-labs/peers-touch/packages/sdk/go/runtime/v1"
	"google.golang.org/protobuf/encoding/protojson"
)

const NativeOutputFileLimit = 8 << 20
const NativeOutputTotalLimit = 16 << 20
const NativeOutputCountLimit = 128

// A snapshot is read at the original execution location, never from a path
// supplied by a Station read request. Failed captures retain their candidate
// and error, without pretending to have an empty file.
type NativeOutputSnapshot struct {
	Reference   string                  `json:"reference"`
	Role        string                  `json:"role"`
	Path        string                  `json:"path,omitempty"`
	Name        string                  `json:"name"`
	MIMEType    string                  `json:"mime_type"`
	Size        uint64                  `json:"size"`
	SHA256      string                  `json:"sha256,omitempty"`
	Body        []byte                  `json:"body,omitempty"`
	Error       string                  `json:"error,omitempty"`
	ChangeType  string                  `json:"change_type,omitempty"`
	UnifiedDiff string                  `json:"unified_diff,omitempty"`
	EntryPath   string                  `json:"entry_path,omitempty"`
	Resources   []*NativeOutputResource `json:"resources,omitempty"`
	BundleError string                  `json:"bundle_error,omitempty"`
}

type nativeOutputCandidate struct {
	role, path, name            string
	changeType, diff            string
	body                        []byte
	reference, mimeType, sha256 string
	size                        uint64
}

func nativeOutputDigest(body []byte) string {
	sum := sha256.Sum256(body)
	return hex.EncodeToString(sum[:])
}

// Known original document formats must have the same type at every execution
// location. OS extension databases are used only for other file formats.
func nativeOutputContentType(name string) string {
	switch strings.ToLower(filepath.Ext(name)) {
	case ".md", ".markdown":
		return "text/markdown"
	case ".csv":
		return "text/csv"
	case ".tsv":
		return "text/tab-separated-values"
	case ".json":
		return "application/json"
	case ".jsonl", ".ndjson":
		return "application/x-ndjson"
	case ".yaml", ".yml":
		return "application/yaml"
	case ".toml":
		return "application/toml"
	case ".xml":
		return "application/xml"
	case ".html", ".htm":
		return "text/html"
	case ".txt", ".log", ".go", ".rs", ".js", ".jsx", ".ts", ".tsx",
		".mjs", ".cjs", ".py", ".rb", ".java", ".kt", ".swift", ".c",
		".h", ".cpp", ".hpp", ".cs", ".sh", ".bash", ".sql", ".css",
		".scss", ".vue", ".svelte", ".ini", ".conf":
		return "text/plain"
	}
	if kind, _, err := mime.ParseMediaType(mime.TypeByExtension(filepath.Ext(name))); err == nil {
		return kind
	}
	return "application/octet-stream"
}

func nativeOutputCandidates(event *NativeItemEvent) ([]nativeOutputCandidate, error) {
	item, err := DecodeNativeItem(event)
	if err != nil || !item.Complete || item.Status == "declined" {
		return nil, err
	}
	if event.Method == RuntimeActivityMethod {
		activity := &runtimev1.ToolActivity{}
		if protojson.Unmarshal(event.Params, activity) != nil {
			return nil, errors.New("runtime output references are invalid")
		}
		result := make([]nativeOutputCandidate, 0, len(activity.Outputs))
		for _, output := range activity.Outputs {
			result = append(result, nativeOutputCandidate{role: output.Role, path: output.Path, name: output.Name,
				changeType: output.ChangeType, diff: output.UnifiedDiff, reference: output.Reference,
				mimeType: output.MimeType, sha256: output.Sha256, size: output.Size})
		}
		return result, nil
	}
	switch item.Kind {
	case "command_execution":
		var command struct {
			Output     *string `json:"aggregatedOutput"`
			ExecOutput *string `json:"aggregated_output"`
		}
		if json.Unmarshal(item.Item, &command) != nil {
			return nil, errors.New("native command output is invalid")
		}
		output := command.Output
		if strings.HasPrefix(event.Method, "exec/") {
			output = command.ExecOutput
		}
		if output == nil {
			return nil, nil
		}
		return []nativeOutputCandidate{{role: "output", name: "command-output.log", body: []byte(*output)}}, nil
	case "file_change":
		var file struct {
			Changes []struct {
				Path string          `json:"path"`
				Diff string          `json:"diff"`
				Kind json.RawMessage `json:"kind"`
			} `json:"changes"`
		}
		if json.Unmarshal(item.Item, &file) != nil || len(file.Changes) > NativeOutputCountLimit {
			return nil, errors.New("native file candidates are invalid or exceed their bound")
		}
		result := make([]nativeOutputCandidate, 0, len(file.Changes))
		seen := map[string]bool{}
		for _, change := range file.Changes {
			var kind struct {
				Type     string  `json:"type"`
				MovePath *string `json:"move_path"`
			}
			var kindErr error
			if strings.HasPrefix(event.Method, "exec/") {
				kindErr = json.Unmarshal(change.Kind, &kind.Type)
			} else {
				kindErr = json.Unmarshal(change.Kind, &kind)
			}
			if kindErr != nil {
				return nil, errors.New("native file change has an invalid kind")
			}
			switch kind.Type {
			case "delete":
				continue // The original activity retains deletion; no After bytes exist.
			case "add", "update":
			default:
				return nil, errors.New("native file change has an unsupported kind")
			}
			name := change.Path
			if kind.MovePath != nil {
				name = *kind.MovePath
			}
			if name == "" || strings.ContainsAny(name, "\x00\r\n") || seen[name] {
				return nil, errors.New("native file candidate is missing or duplicated")
			}
			seen[name] = true
			changeType := "modified"
			if kind.Type == "add" {
				changeType = "created"
			}
			result = append(result, nativeOutputCandidate{role: "after", path: name, name: filepath.Base(name),
				changeType: changeType, diff: change.Diff})
		}
		return result, nil
	}
	return nil, nil
}

func nativeOutputReference(event *NativeItemEvent, candidate nativeOutputCandidate) string {
	return "native-output-" + nativeOutputDigest(append([]byte(
		event.Method+"\x00"+candidate.role+"\x00"+candidate.path+"\x00"), event.Params...))[:32]
}

// CaptureNativeItemOutputs reads only the provider's structured candidates.
// os.Root confines the read; all components must be ordinary entries, and the
// retained opened file must still be the same file after its bounded read.
func CaptureNativeItemOutputs(ctx context.Context, project string, event *NativeItemEvent) error {
	return CaptureNativeItemOutputsWithReader(ctx, project, event, nil)
}

// The resource owner supplies this read only for explicitly reported outputs.
// Dependency reads come from the same original HTML parser, never a scanner.
type NativeOutputRead func(ctx context.Context, reference, name string, dependency bool) ([]byte, error)

func CaptureNativeItemOutputsWithReader(ctx context.Context, project string, event *NativeItemEvent, reader NativeOutputRead) error {
	candidates, err := nativeOutputCandidates(event)
	if err != nil || len(candidates) == 0 {
		return err
	}
	if len(event.Outputs) != 0 {
		return errors.New("native output was already captured")
	}
	var root *os.Root
	if reader == nil && project != "" && filepath.IsAbs(project) {
		root, err = os.OpenRoot(project)
	}
	if root != nil {
		defer root.Close()
	}
	var readFailure error
	ownedRead := reader
	if reader != nil {
		ownedRead = func(ctx context.Context, reference, name string, dependency bool) ([]byte, error) {
			body, err := reader(ctx, reference, name, dependency)
			if errors.Is(err, runtimev1.ErrCancellationUnconfirmed) {
				readFailure = err
			}
			return body, err
		}
	}
	total := 0
	for _, candidate := range candidates {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		snapshot := &NativeOutputSnapshot{Reference: nativeOutputReference(event, candidate),
			Role: candidate.role, Path: candidate.path, Name: candidate.name, MIMEType: "text/plain",
			ChangeType: candidate.changeType, UnifiedDiff: candidate.diff}
		body := candidate.body
		if candidate.path != "" {
			if candidate.mimeType != "" {
				snapshot.MIMEType = candidate.mimeType
			} else {
				snapshot.MIMEType = nativeOutputContentType(candidate.name)
			}
			if reader != nil {
				body, err = ownedRead(ctx, candidate.reference, candidate.path, false)
				if err != nil {
					if errors.Is(err, runtimev1.ErrCancellationUnconfirmed) {
						return err
					}
					if ctx.Err() != nil {
						return ctx.Err()
					}
					snapshot.Error = "native_output_original_unreadable"
				}
			} else if root == nil {
				snapshot.Error = "native_output_location_unavailable"
			} else {
				body, err = readNativeOutputFile(ctx, root, project, candidate.path)
				if err != nil {
					snapshot.Error = "native_output_original_unreadable"
				}
			}
		}
		if snapshot.Error == "" && candidate.sha256 != "" &&
			(candidate.sha256 != nativeOutputDigest(body) || candidate.size != uint64(len(body))) {
			return errors.New("native output differs from its reported original bytes")
		}
		if snapshot.Error == "" && candidate.size != 0 && candidate.size != uint64(len(body)) {
			return errors.New("native output differs from its reported original size")
		}
		if snapshot.Error == "" && (len(body) > NativeOutputFileLimit || len(body) > NativeOutputTotalLimit-total) {
			snapshot.Error = "native_output_limit_exceeded"
		}
		if snapshot.Error == "" {
			snapshot.Body, snapshot.Size, snapshot.SHA256 = body, uint64(len(body)), nativeOutputDigest(body)
			total += len(body)
			if isNativeHTML(candidate.name) && candidate.path != "" {
				relative := candidate.path
				if filepath.IsAbs(relative) {
					relative, err = filepath.Rel(project, relative)
				}
				if err != nil || !filepath.IsLocal(relative) {
					snapshot.BundleError = "native_output_dependency_location_invalid"
				} else {
					snapshot.EntryPath = filepath.ToSlash(filepath.Clean(relative))
					snapshot.Resources, err = nativeHTMLResources(ctx, snapshot.EntryPath, body, NativeOutputTotalLimit-total,
						func(name string) ([]byte, error) {
							if reader != nil {
								return ownedRead(ctx, candidate.reference, name, true)
							}
							return readNativeOutputFile(ctx, root, project, filepath.FromSlash(name))
						})
					if err != nil {
						snapshot.BundleError = "native_output_dependency_unavailable: " + err.Error()
					}
					if readFailure != nil {
						return readFailure
					}
					for _, resource := range snapshot.Resources {
						total += len(resource.Body)
					}
				}
			}
		}
		event.Outputs = append(event.Outputs, snapshot)
	}
	return nil
}

// Recapture reads the same structured candidates after their producing Turn.
// Previously observed bytes are immutable even when the original upload failed.
func RecaptureNativeItemOutputs(ctx context.Context, project string, original *NativeItemEvent) (*NativeItemEvent, error) {
	return RecaptureNativeItemOutputsWithReader(ctx, project, original, nil)
}

func RecaptureNativeItemOutputsWithReader(ctx context.Context, project string, original *NativeItemEvent,
	reader NativeOutputRead,
) (*NativeItemEvent, error) {
	if original == nil || len(original.Outputs) == 0 {
		return nil, errors.New("native recapture has no original candidates")
	}
	captured := &NativeItemEvent{Method: original.Method, Params: append(json.RawMessage(nil), original.Params...)}
	if err := CaptureNativeItemOutputsWithReader(ctx, project, captured, reader); err != nil {
		return nil, err
	}
	if err := ValidateNativeOutputSnapshots(ctx, captured); err != nil {
		return nil, err
	}
	if err := ValidateNativeRecaptureMetadata(original, captured); err != nil {
		return nil, err
	}
	return captured, nil
}

// Both events may contain metadata only. Full new bytes are checked separately
// at the transport boundary; this check also authenticates durable retry links.
func ValidateNativeRecaptureMetadata(original, captured *NativeItemEvent) error {
	if original == nil || captured == nil || original.Method != captured.Method ||
		!bytes.Equal(original.Params, captured.Params) || len(original.Outputs) == 0 ||
		len(original.Outputs) != len(captured.Outputs) {
		return errors.New("native recapture changed its producing item")
	}
	candidates, err := nativeOutputCandidates(original)
	if err != nil || len(candidates) != len(original.Outputs) {
		return errors.New("native recapture original candidates are invalid")
	}
	for index, prior := range original.Outputs {
		next, candidate := captured.Outputs[index], candidates[index]
		if prior == nil || next == nil || prior.Reference != nativeOutputReference(original, candidate) ||
			prior.Role != candidate.role || prior.Path != candidate.path || prior.Name != candidate.name ||
			prior.ChangeType != candidate.changeType || prior.UnifiedDiff != candidate.diff ||
			next.Reference != prior.Reference || next.Role != prior.Role || next.Path != prior.Path ||
			next.Name != prior.Name || next.ChangeType != prior.ChangeType || next.UnifiedDiff != prior.UnifiedDiff ||
			next.MIMEType != prior.MIMEType {
			return errors.New("native recapture changed its original reference")
		}
		if prior.Error != "" {
			if prior.Size != 0 || prior.SHA256 != "" || len(prior.Body) != 0 ||
				prior.EntryPath != "" || len(prior.Resources) != 0 || prior.BundleError != "" {
				return errors.New("failed original capture claims bytes")
			}
			continue
		}
		if next.Error != "" || prior.SHA256 == "" || prior.SHA256 != next.SHA256 ||
			prior.Size != next.Size || prior.EntryPath != next.EntryPath {
			return errors.New("native recapture original bytes changed or disappeared")
		}
		if len(prior.Resources) > len(next.Resources) ||
			(prior.BundleError == "" && (next.BundleError != "" || len(prior.Resources) != len(next.Resources))) {
			return errors.New("native recapture original bundle changed or disappeared")
		}
		for i, resource := range prior.Resources {
			current := next.Resources[i]
			if resource == nil || current == nil || resource.Path != current.Path || resource.Name != current.Name ||
				resource.MIMEType != current.MIMEType {
				return errors.New("native recapture original dependency changed")
			}
			if resource.Error == "" && (current.Error != "" || resource.SHA256 == "" ||
				resource.SHA256 != current.SHA256 || resource.Size != current.Size) {
				return errors.New("native recapture dependency bytes changed or disappeared")
			}
		}
	}
	return nil
}

func readNativeOutputFile(ctx context.Context, root *os.Root, project, candidate string) ([]byte, error) {
	relative := candidate
	if filepath.IsAbs(relative) {
		var err error
		relative, err = filepath.Rel(project, relative)
		if err != nil {
			return nil, err
		}
	}
	relative = filepath.Clean(relative)
	if !filepath.IsLocal(relative) || relative == "." {
		return nil, errors.New("native output is outside its original project")
	}
	parent := ""
	for _, component := range strings.Split(relative, string(filepath.Separator)) {
		parent = filepath.Join(parent, component)
		info, err := root.Lstat(parent)
		if err != nil || info.Mode()&os.ModeSymlink != 0 {
			return nil, errors.New("native output entry is unavailable or linked")
		}
	}
	file, err := root.Open(relative)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	before, err := file.Stat()
	if err != nil || !before.Mode().IsRegular() || before.Size() < 0 || before.Size() > NativeOutputFileLimit {
		return nil, errors.New("native output is not a bounded regular file")
	}
	body, err := io.ReadAll(io.LimitReader(file, NativeOutputFileLimit+1))
	if err != nil || ctx.Err() != nil {
		return nil, errors.Join(err, ctx.Err())
	}
	after, err := root.Lstat(relative)
	if err != nil || !os.SameFile(before, after) || before.Size() != after.Size() ||
		after.Mode()&os.ModeSymlink != 0 || !before.ModTime().Equal(after.ModTime()) || int64(len(body)) != before.Size() {
		return nil, errors.New("native output changed while being read")
	}
	return body, nil
}

// The original event, candidate identity, exact size and digest are checked
// again after transport, before any Artifact owner accepts bytes.
func ValidateNativeOutputSnapshots(ctx context.Context, event *NativeItemEvent) error {
	if event == nil {
		return errors.New("native output event is missing")
	}
	if len(event.Outputs) == 0 {
		return nil // Observation-only callers do not invent captured originals.
	}
	candidates, err := nativeOutputCandidates(event)
	if err != nil {
		return err
	}
	if len(candidates) != len(event.Outputs) {
		return errors.New("native output candidates changed after capture")
	}
	total := uint64(0)
	for index, snapshot := range event.Outputs {
		candidate := candidates[index]
		if snapshot == nil || snapshot.Reference != nativeOutputReference(event, candidate) ||
			snapshot.Role != candidate.role || snapshot.Path != candidate.path || snapshot.Name != candidate.name ||
			snapshot.ChangeType != candidate.changeType || snapshot.UnifiedDiff != candidate.diff ||
			snapshot.MIMEType == "" {
			return errors.New("native output source changed after capture")
		}
		if snapshot.Error != "" {
			if len(snapshot.Body) != 0 || snapshot.Size != 0 || snapshot.SHA256 != "" ||
				snapshot.EntryPath != "" || len(snapshot.Resources) != 0 || snapshot.BundleError != "" {
				return errors.New("failed native capture cannot claim original bytes")
			}
			continue
		}
		if snapshot.Size != uint64(len(snapshot.Body)) || snapshot.Size > NativeOutputFileLimit ||
			snapshot.Size > NativeOutputTotalLimit-total || snapshot.SHA256 != nativeOutputDigest(snapshot.Body) {
			return errors.New("native output bytes differ from their original capture")
		}
		if candidate.sha256 != "" && (snapshot.SHA256 != candidate.sha256 || snapshot.Size != candidate.size) {
			return errors.New("native output bytes changed from their reported reference")
		}
		if candidate.size != 0 && snapshot.Size != candidate.size {
			return errors.New("native output size changed from its reported reference")
		}
		if candidate.path == "" && string(candidate.body) != string(snapshot.Body) {
			return errors.New("native command output differs from its original item")
		}
		total += snapshot.Size
		if isNativeHTML(snapshot.Name) && snapshot.Error == "" {
			if filepath.Base(filepath.FromSlash(snapshot.EntryPath)) != candidate.name ||
				(!filepath.IsAbs(candidate.path) && snapshot.EntryPath != filepath.ToSlash(filepath.Clean(candidate.path))) {
				return errors.New("HTML entry changed from its original candidate path")
			}
			if err := ValidateNativeHTMLResources(ctx, snapshot.EntryPath, snapshot.Body, snapshot.Resources,
				snapshot.BundleError, NativeOutputTotalLimit-int(total)); err != nil {
				return err
			}
			for _, resource := range snapshot.Resources {
				total += resource.Size
			}
		} else if snapshot.EntryPath != "" || len(snapshot.Resources) != 0 || snapshot.BundleError != "" {
			return errors.New("non-HTML output cannot claim an HTML bundle")
		}
	}
	return nil
}
