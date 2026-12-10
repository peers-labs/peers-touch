package service

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"path"
	"strings"
	"sync"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
)

// artifact_create is a lightweight renderable multi-file artifact channel.
// The model submits a bounded UTF-8 file map plus an entry file; the service
// validates paths and size and returns an artifact id + manifest. Persistence is
// behind ArtifactStore so the integrator can back it with OSS/DB without
// changing the tool contract.
const (
	maxArtifactTitleBytes = 200
	maxArtifactFiles      = 20
	maxArtifactFileBytes  = 64 * 1024
	maxArtifactTotalBytes = 256 * 1024
)

// ArtifactFile is one text file in an artifact.
type ArtifactFile struct {
	Path    string `json:"path"`
	Content string `json:"content"`
	Bytes   int    `json:"bytes"`
}

// Artifact is a stored artifact manifest.
type Artifact struct {
	ID             string         `json:"id"`
	ActorID        string         `json:"actor_id,omitempty"`
	AgentID        string         `json:"agent_id,omitempty"`
	ConversationID string         `json:"conversation_id,omitempty"`
	Title          string         `json:"title"`
	Entry          string         `json:"entry"`
	Files          []ArtifactFile `json:"files"`
	CreatedAt      time.Time      `json:"created_at"`
}

// ArtifactStore persists artifacts. Implementations must scope reads by actor
// so one actor cannot retrieve another actor's bundle.
type ArtifactStore interface {
	Put(ctx context.Context, artifact *Artifact) error
	GetForActor(ctx context.Context, id, actorID string) (*Artifact, error)
}

type memoryArtifactStore struct {
	mu sync.RWMutex
	by map[string]*Artifact
}

// NewMemoryArtifactStore returns an in-process store.
func NewMemoryArtifactStore() ArtifactStore {
	return &memoryArtifactStore{by: map[string]*Artifact{}}
}

func (s *memoryArtifactStore) Put(_ context.Context, a *Artifact) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	cp := *a
	cp.Files = append([]ArtifactFile(nil), a.Files...)
	s.by[a.ID] = &cp
	return nil
}

func (s *memoryArtifactStore) GetForActor(_ context.Context, id, actorID string) (*Artifact, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	a, ok := s.by[id]
	if !ok || a.ActorID != actorID {
		return nil, fmt.Errorf("artifact %q not found", id)
	}
	cp := *a
	return &cp, nil
}

// ArtifactService validates and stores artifacts.
type ArtifactService struct {
	store ArtifactStore
}

// NewArtifactService builds the service with the given store.
func NewArtifactService(store ArtifactStore) *ArtifactService {
	if store == nil {
		store = NewMemoryArtifactStore()
	}
	return &ArtifactService{store: store}
}

type artifactCreateArgs struct {
	Title string            `json:"title"`
	Entry string            `json:"entry"`
	Files map[string]string `json:"files"`
}

type artifactCreateResult struct {
	ID    string         `json:"artifact_id"`
	Title string         `json:"title"`
	Entry string         `json:"entry"`
	Files []artifactFile `json:"files"`
	Bytes int            `json:"total_bytes"`
}

type artifactFile struct {
	Path  string `json:"path"`
	Bytes int    `json:"bytes"`
}

// ArtifactPrincipal is the owning actor/turn context for an artifact.
type ArtifactPrincipal struct {
	ActorID        string
	AgentID        string
	ConversationID string
}

// Create validates and stores an artifact owned by principal.
func (s *ArtifactService) Create(
	ctx context.Context,
	principal ArtifactPrincipal,
	args artifactCreateArgs,
) (*artifactCreateResult, error) {
	title := strings.TrimSpace(args.Title)
	if len([]rune(title)) > maxArtifactTitleBytes {
		return nil, errors.New("artifact title too long")
	}
	if len(args.Files) == 0 {
		return nil, errors.New("artifact requires at least one file")
	}
	if len(args.Files) > maxArtifactFiles {
		return nil, fmt.Errorf("artifact exceeds %d files", maxArtifactFiles)
	}
	files := make([]ArtifactFile, 0, len(args.Files))
	total := 0
	entry := strings.TrimSpace(args.Entry)
	for rawPath, content := range args.Files {
		clean, err := validateArtifactPath(rawPath)
		if err != nil {
			return nil, err
		}
		if strings.ContainsRune(content, 0) {
			return nil, fmt.Errorf("artifact file %q must be text (NUL byte)", clean)
		}
		n := len(content)
		if n > maxArtifactFileBytes {
			return nil, fmt.Errorf("artifact file %q exceeds %d bytes", clean, maxArtifactFileBytes)
		}
		total += n
		files = append(files, ArtifactFile{Path: clean, Content: content, Bytes: n})
	}
	if total > maxArtifactTotalBytes {
		return nil, fmt.Errorf("artifact exceeds %d total bytes", maxArtifactTotalBytes)
	}
	if entry == "" {
		if _, ok := args.Files["index.html"]; ok {
			entry = "index.html"
		} else {
			entry = files[0].Path
		}
	}
	if _, ok := args.Files[entry]; !ok {
		return nil, fmt.Errorf("artifact entry %q is not in files", entry)
	}
	id, err := newArtifactID()
	if err != nil {
		return nil, err
	}
	artifact := &Artifact{
		ID:             id,
		ActorID:        principal.ActorID,
		AgentID:        principal.AgentID,
		ConversationID: principal.ConversationID,
		Title:          title,
		Entry:          entry,
		Files:          files,
		CreatedAt:      time.Now().UTC(),
	}
	if err := s.store.Put(ctx, artifact); err != nil {
		return nil, fmt.Errorf("store artifact: %w", err)
	}
	out := &artifactCreateResult{ID: id, Title: title, Entry: entry, Bytes: total, Files: make([]artifactFile, 0, len(files))}
	for _, f := range files {
		out.Files = append(out.Files, artifactFile{Path: f.Path, Bytes: f.Bytes})
	}
	return out, nil
}

func validateArtifactPath(raw string) (string, error) {
	p := strings.TrimSpace(raw)
	if p == "" {
		return "", errors.New("artifact file path is empty")
	}
	if strings.HasPrefix(p, "/") || strings.Contains(p, ":") {
		return "", fmt.Errorf("artifact path %q must be relative", raw)
	}
	clean := path.Clean(p)
	if clean == ".." || strings.HasPrefix(clean, "../") || clean == "." {
		return "", fmt.Errorf("artifact path %q escapes root", raw)
	}
	if strings.Contains(clean, "\\") {
		return "", fmt.Errorf("artifact path %q must use forward slashes", raw)
	}
	return clean, nil
}

func newArtifactID() (string, error) {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", fmt.Errorf("generate artifact id: %w", err)
	}
	return "art_" + hex.EncodeToString(b[:]), nil
}

// RegisterArtifactTool registers artifact_create.
func RegisterArtifactTool(registry *ToolRegistryService, svc *ArtifactService) {
	schema := json.RawMessage(`{
  "type":"object",
  "properties":{
    "title":{"type":"string","maxLength":200},
    "entry":{"type":"string","description":"Entry file path; defaults to index.html or first file."},
    "files":{"type":"object","additionalProperties":{"type":"string"},"description":"Map of relative path to UTF-8 text content."}
  },
  "required":["files"]
}`)
	registry.Register(&domain.ToolDefinition{
		Name:        "artifact_create",
		Description: "Create a bounded, renderable multi-file text artifact (HTML/Markdown/etc) from a file map. Returns an artifact id and manifest; use for deliverables like a page, demo, or report the user can open.",
		JSONSchema:  schema,
		Handler: func(ctx context.Context, meta *domain.ToolCallMeta, raw json.RawMessage) (*domain.ToolResult, error) {
			var args artifactCreateArgs
			if err := json.Unmarshal(raw, &args); err != nil {
				return &domain.ToolResult{Content: "invalid artifact_create arguments: " + err.Error(), IsError: true}, nil
			}
			principal := ArtifactPrincipal{}
			if meta != nil {
				principal = ArtifactPrincipal{
					ActorID:        meta.ActorID,
					AgentID:        meta.AgentID,
					ConversationID: meta.ConversationID,
				}
			}
			out, err := svc.Create(ctx, principal, args)
			if err != nil {
				return &domain.ToolResult{Content: "artifact_create failed: " + err.Error(), IsError: true}, nil
			}
			payload, _ := json.Marshal(out)
			return &domain.ToolResult{Content: string(payload)}, nil
		},
	})
}
