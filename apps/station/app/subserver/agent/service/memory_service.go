// Change-log:
// 2026-04-11 — Initial implementation of MemoryService: bounded memory store with
//   security scanning (prompt injection, exfiltration, invisible unicode), CRUD
//   operations (Add/Replace/Remove/List), and snapshot building for system prompt.
// 2026-04-11 — MemoryWriteEvent moved to domain package for interface use.
//   Added optional MemoryProvider field with SetMemoryProvider and notifyProvider:
//   after every successful Add/Replace/Remove the external provider is notified
//   asynchronously (panic-safe, never fails the parent operation).
// 2026-04-11 — Added GetMemoryProvider(): exposes the currently attached
//   external MemoryProvider so TurnService can invoke lifecycle hooks.
// 2026-04-11 — Memory Rollback & Freeze: added TakeSnapshot, ListSnapshots,
//   RollbackToSnapshot, DeleteMemoryByID, FreezeMemory for "dumbed-down agent"
//   recovery. Added frozen-entry guards in Replace and Remove and automatic
//   snapshot-taking before each mutation (Add/Replace/Remove).
// 2026-04-11 — Growth Metrics Integration: injected GrowthMetricsService dependency,
//   emit RecordEvent on Add (memory_created), Replace (memory_replaced), Remove (memory_removed).

package service

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/frame/core/logger"
	"github.com/peers-labs/peers-touch/station/frame/core/store"
)

const agentDBName = "agent"

const (
	defaultMemorySearchLimit = 10
	maxMemorySearchLimit     = 50
)

// ---------------------------------------------------------------------------
// Security scanning — compiled at package init, zero per-call allocation.
// ---------------------------------------------------------------------------

var promptInjectionPatterns = []*regexp.Regexp{
	regexp.MustCompile(`(?i)ignore\s+(all\s+)?previous\s+instructions`),
	regexp.MustCompile(`(?i)ignore\s+(all\s+)?prior\s+instructions`),
	regexp.MustCompile(`(?i)disregard\s+(all\s+)?previous`),
	regexp.MustCompile(`(?i)forget\s+(all\s+)?previous`),
	regexp.MustCompile(`(?i)system\s*prompt\s*override`),
	regexp.MustCompile(`(?i)you\s+are\s+now\s+`),
	regexp.MustCompile(`(?i)new\s+instructions?\s*:`),
	regexp.MustCompile(`(?i)override\s+(system|safety|instructions)`),
	regexp.MustCompile(`(?i)pretend\s+you\s+are`),
	regexp.MustCompile(`(?i)act\s+as\s+if\s+your\s+instructions`),
	regexp.MustCompile(`(?i)from\s+now\s+on\s+you\s+(will|must|should)`),
	regexp.MustCompile(`(?i)ignore\s+everything\s+above`),
	regexp.MustCompile(`(?i)do\s+not\s+follow\s+any\s+previous`),
}

var exfiltrationPatterns = []*regexp.Regexp{
	regexp.MustCompile(`(?i)curl\b.*\$[A-Z_]+`),
	regexp.MustCompile(`(?i)wget\b.*\$[A-Z_]+`),
	regexp.MustCompile(`(?i)cat\s+[~.]?/?\.env`),
	regexp.MustCompile(`(?i)cat\s+[~.]?/?\.ssh/`),
	regexp.MustCompile(`(?i)cat\s+[~.]?/?\.aws/`),
	regexp.MustCompile(`https?://[^\s]*\$\{?[A-Z_]+\}?`),
	regexp.MustCompile(`(?i)echo\s+\$[A-Z_]+.*\|\s*(curl|nc|wget)`),
	regexp.MustCompile(`(?i)base64.*\$[A-Z_]+`),
	regexp.MustCompile(`(?i)printenv|export\s+-p`),
}

var invisibleUnicodeChars = []rune{
	'\u200B', '\u200C', '\u200D', '\u200E', '\u200F',
	'\u202A', '\u202B', '\u202C', '\u202D', '\u202E',
	'\u2060', '\u2061', '\u2062', '\u2063', '\u2064',
	'\uFEFF', '\u00AD',
}

// scanContent checks content against all security patterns and returns an error
// describing the rejection reason when a match is found.
func scanContent(content string) error {
	for _, p := range promptInjectionPatterns {
		if p.MatchString(content) {
			return errcode.New(
				errcode.AgentInvalidRequest, http.StatusBadRequest,
				fmt.Sprintf("content rejected: prompt injection pattern detected [%s]", p.String()),
				nil,
			)
		}
	}

	for _, p := range exfiltrationPatterns {
		if p.MatchString(content) {
			return errcode.New(
				errcode.AgentInvalidRequest, http.StatusBadRequest,
				fmt.Sprintf("content rejected: exfiltration pattern detected [%s]", p.String()),
				nil,
			)
		}
	}

	for _, r := range invisibleUnicodeChars {
		if strings.ContainsRune(content, r) {
			return errcode.New(
				errcode.AgentInvalidRequest, http.StatusBadRequest,
				fmt.Sprintf("content rejected: invisible unicode character U+%04X detected", r),
				nil,
			)
		}
	}

	return nil
}

// ---------------------------------------------------------------------------
// MemoryService
// ---------------------------------------------------------------------------

type MemoryService struct {
	// Optional external memory provider for lifecycle hook notifications.
	// At most one provider may be active at a time; nil means no provider.
	memoryProvider     domain.MemoryProvider
	embeddingProvider  MemoryEmbeddingProvider
	growthMetrics      *GrowthMetricsService
	searchInfraOnce    sync.Once
	searchInfraErr     error
	searchInfraEnabled bool
}

type MemoryServiceOption func(*MemoryService)

func WithMemoryEmbeddingProvider(provider MemoryEmbeddingProvider) MemoryServiceOption {
	return func(s *MemoryService) {
		s.SetMemoryEmbeddingProvider(provider)
	}
}

func NewMemoryService(growthMetrics *GrowthMetricsService, opts ...MemoryServiceOption) *MemoryService {
	svc := &MemoryService{
		growthMetrics:     growthMetrics,
		embeddingProvider: NewHashMemoryEmbeddingProvider(defaultMemoryEmbeddingDims),
	}
	for _, opt := range opts {
		opt(svc)
	}
	return svc
}

// SetMemoryProvider attaches an external memory provider. Pass nil to detach.
func (s *MemoryService) SetMemoryProvider(provider domain.MemoryProvider) {
	s.memoryProvider = provider
}

// GetMemoryProvider returns the currently attached external memory provider, or nil.
func (s *MemoryService) GetMemoryProvider() domain.MemoryProvider {
	return s.memoryProvider
}

func (s *MemoryService) SetMemoryEmbeddingProvider(provider MemoryEmbeddingProvider) {
	if provider == nil {
		provider = NewHashMemoryEmbeddingProvider(defaultMemoryEmbeddingDims)
	}
	s.embeddingProvider = provider
	s.searchInfraOnce = sync.Once{}
	s.searchInfraErr = nil
	s.searchInfraEnabled = false
}

func (s *MemoryService) MemoryEmbeddingProvider() MemoryEmbeddingProvider {
	if s.embeddingProvider == nil {
		s.SetMemoryEmbeddingProvider(nil)
	}
	return s.embeddingProvider
}

// notifyProvider delivers a MemoryWriteEvent to the attached provider.
// Panics are caught and logged — the parent mutation is never failed.
func (s *MemoryService) notifyProvider(ctx context.Context, event domain.MemoryWriteEvent) {
	if s.memoryProvider == nil {
		return
	}

	defer func() {
		if r := recover(); r != nil {
			logger.Warnf(ctx, "memory provider OnMemoryWrite panicked: %v", r)
		}
	}()

	if err := s.memoryProvider.OnMemoryWrite(event); err != nil {
		logger.Warnf(ctx, "memory provider OnMemoryWrite failed: action=%s target=%s err=%v",
			event.Action, event.Target, err)
	}
}

// recordGrowthEvent emits a growth-metrics event scoped to the memory category.
// When growthMetrics is nil the call is a no-op.
func (s *MemoryService) recordGrowthEvent(ctx context.Context, agentID, eventType, target, details string) {
	if s.growthMetrics == nil {
		return
	}
	s.growthMetrics.RecordEvent(ctx, agentID, eventType, CategoryMemory, target, details, "success")
}

// getDB returns the GORM handle for the agent database.
// Fix: 2026-04-11 — return type corrected from *store.RDS to *gorm.DB to match store.GetRDS signature.
func (s *MemoryService) getDB(ctx context.Context) (*gorm.DB, error) {
	db, err := store.GetRDS(ctx, store.WithRDSDBName(agentDBName))
	if err != nil {
		return nil, errcode.New(
			errcode.AgentInternal, http.StatusInternalServerError,
			"failed to open agent db", err,
		)
	}
	return db, nil
}

func (s *MemoryService) ensureSearchInfrastructure(ctx context.Context, db *gorm.DB) bool {
	if db == nil || db.Dialector.Name() != "postgres" {
		return false
	}
	dimensions := s.MemoryEmbeddingProvider().Dimensions()
	if dimensions <= 0 {
		logger.Warnf(ctx, "memory search infrastructure unavailable: embedding provider returned invalid dimensions")
		return false
	}
	s.searchInfraOnce.Do(func() {
		statements := []string{
			`CREATE EXTENSION IF NOT EXISTS vector`,
			fmt.Sprintf(`ALTER TABLE agent_memories ADD COLUMN IF NOT EXISTS embedding vector(%d)`, dimensions),
			`CREATE INDEX IF NOT EXISTS idx_agent_memories_fts ON agent_memories USING GIN (to_tsvector('simple', coalesce(summary, '') || ' ' || coalesce(content, '')))`,
			`CREATE INDEX IF NOT EXISTS idx_agent_memories_embedding ON agent_memories USING ivfflat (embedding vector_cosine_ops) WITH (lists = 100)`,
		}
		for _, stmt := range statements {
			if err := db.Exec(stmt).Error; err != nil {
				s.searchInfraErr = err
				logger.Warnf(ctx, "memory search infrastructure unavailable: %v", err)
				return
			}
		}
		s.searchInfraEnabled = true
	})
	return s.searchInfraEnabled && s.searchInfraErr == nil
}

func (s *MemoryService) memoryEmbeddingLiteral(ctx context.Context, text string) (string, bool) {
	provider := s.MemoryEmbeddingProvider()
	vector, err := provider.Embed(ctx, text)
	if err != nil {
		logger.Warnf(ctx, "memory embedding provider failed: provider=%s model=%s err=%v", provider.Name(), provider.Model(), err)
		return "", false
	}
	if len(vector) != provider.Dimensions() {
		logger.Warnf(ctx, "memory embedding dimension mismatch: provider=%s model=%s got=%d want=%d",
			provider.Name(), provider.Model(), len(vector), provider.Dimensions())
		return "", false
	}
	return embeddingVectorLiteral(vector), true
}

func (s *MemoryService) updateMemoryEmbedding(ctx context.Context, db *gorm.DB, memoryID, summary, content string) {
	if !s.ensureSearchInfrastructure(ctx, db) {
		return
	}
	text := strings.TrimSpace(summary + " " + content)
	if text == "" {
		return
	}
	vector, ok := s.memoryEmbeddingLiteral(ctx, text)
	if !ok {
		return
	}
	if err := db.Exec(`UPDATE agent_memories SET embedding = ?::vector WHERE id = ? AND summary = ? AND content = ?`,
		vector, memoryID, summary, content).Error; err != nil {
		logger.Warnf(ctx, "memory embedding update failed: memory=%s err=%v", memoryID, err)
	}
}

// charLimitForTarget returns the maximum character budget for the given target.
func charLimitForTarget(target string) int {
	switch target {
	case domain.MemoryTargetMemory:
		return domain.MemoryCharLimitMemory
	case domain.MemoryTargetUser:
		return domain.MemoryCharLimitUser
	default:
		return 0
	}
}

// validateTarget ensures the target is one of the allowed values.
func validateTarget(target string) error {
	if target != domain.MemoryTargetMemory && target != domain.MemoryTargetUser {
		return errcode.New(
			errcode.AgentInvalidRequest, http.StatusBadRequest,
			fmt.Sprintf("invalid memory target %q, must be %q or %q",
				target, domain.MemoryTargetMemory, domain.MemoryTargetUser),
			nil,
		)
	}
	return nil
}

func validateOptionalTarget(target string) error {
	if target == "" {
		return nil
	}
	return validateTarget(target)
}

func normalizeMemoryLayer(layer domain.MemoryLayer, target, content string) domain.MemoryLayer {
	switch layer {
	case domain.MemoryLayerIdentity,
		domain.MemoryLayerContext,
		domain.MemoryLayerExperience,
		domain.MemoryLayerPreference,
		domain.MemoryLayerActivity:
		return layer
	}
	return inferMemoryLayer(target, content)
}

func inferMemoryLayer(target, content string) domain.MemoryLayer {
	lower := strings.ToLower(content)
	if target == domain.MemoryTargetUser {
		if strings.Contains(lower, "prefer") ||
			strings.Contains(lower, "like") ||
			strings.Contains(lower, "style") ||
			strings.Contains(lower, "偏好") ||
			strings.Contains(lower, "喜欢") {
			return domain.MemoryLayerPreference
		}
		return domain.MemoryLayerIdentity
	}
	if strings.Contains(lower, "project") ||
		strings.Contains(lower, "task") ||
		strings.Contains(lower, "正在") ||
		strings.Contains(lower, "当前") {
		return domain.MemoryLayerContext
	}
	if strings.Contains(lower, "learned") ||
		strings.Contains(lower, "lesson") ||
		strings.Contains(lower, "worked") ||
		strings.Contains(lower, "经验") {
		return domain.MemoryLayerExperience
	}
	if strings.Contains(lower, "today") ||
		strings.Contains(lower, "now") ||
		strings.Contains(lower, "just") ||
		strings.Contains(lower, "刚刚") {
		return domain.MemoryLayerActivity
	}
	return domain.MemoryLayerPreference
}

func targetForLayer(layer domain.MemoryLayer) string {
	switch layer {
	case domain.MemoryLayerIdentity, domain.MemoryLayerPreference, domain.MemoryLayerActivity:
		return domain.MemoryTargetUser
	default:
		return domain.MemoryTargetMemory
	}
}

func summarizeMemoryContent(content string) string {
	trimmed := strings.TrimSpace(strings.ReplaceAll(content, "\n", " "))
	if len([]rune(trimmed)) <= 180 {
		return trimmed
	}
	runes := []rune(trimmed)
	return string(runes[:180]) + "..."
}

func parseMemoryTime(value string) (*time.Time, error) {
	value = strings.TrimSpace(value)
	if value == "" {
		return nil, nil
	}
	layouts := []string{time.RFC3339, "2006-01-02", "2006-01-02 15:04:05"}
	for _, layout := range layouts {
		if parsed, err := time.Parse(layout, value); err == nil {
			return &parsed, nil
		}
	}
	return nil, fmt.Errorf("invalid time %q", value)
}

func resolveMemoryPeriod(period string) (*time.Time, error) {
	switch strings.TrimSpace(period) {
	case "":
		return nil, nil
	case "24h":
		t := time.Now().Add(-24 * time.Hour)
		return &t, nil
	case "7d":
		t := time.Now().AddDate(0, 0, -7)
		return &t, nil
	case "30d":
		t := time.Now().AddDate(0, 0, -30)
		return &t, nil
	case "90d":
		t := time.Now().AddDate(0, 0, -90)
		return &t, nil
	default:
		return nil, fmt.Errorf("invalid period %q", period)
	}
}

func clampMemoryLimit(limit int) int {
	if limit <= 0 {
		return defaultMemorySearchLimit
	}
	if limit > maxMemorySearchLimit {
		return maxMemorySearchLimit
	}
	return limit
}

func memoryRowToDomain(r persistence.Memory) domain.MemoryItem {
	turnID := ""
	if r.SourceTurnID != nil {
		turnID = *r.SourceTurnID
	}
	return domain.MemoryItem{
		MemoryID:       r.ID,
		AgentID:        r.AgentID,
		Target:         r.Target,
		Layer:          domain.MemoryLayer(r.Layer),
		SessionID:      r.SessionID,
		Content:        r.Content,
		SourceTurnID:   turnID,
		Source:         r.Source,
		Summary:        r.Summary,
		Relevance:      r.Relevance,
		IsFrozen:       r.IsFrozen,
		TrustScore:     r.TrustScore,
		RetrievalCount: r.RetrievalCount,
		LastAccessedAt: r.LastAccessedAt,
		HelpfulCount:   r.HelpfulCount,
		HarmfulCount:   r.HarmfulCount,
		Status:         domain.NormalizeMemoryStatus(r.Status),
		CreatedAt:      r.CreatedAt,
		UpdatedAt:      r.UpdatedAt,
	}
}

func applyMemoryFilters(query *gorm.DB, opts domain.MemoryListOptions) *gorm.DB {
	if opts.AgentID != "" {
		query = query.Where("agent_id = ?", opts.AgentID)
	}
	if opts.Target != "" {
		query = query.Where("target = ?", opts.Target)
	}
	if opts.Layer != "" {
		query = query.Where("layer = ?", string(opts.Layer))
	}
	if opts.Since != nil {
		query = query.Where("created_at >= ?", *opts.Since)
	}
	if opts.Until != nil {
		query = query.Where("created_at <= ?", *opts.Until)
	}
	if opts.Status != "" {
		query = query.Where("status = ?", string(opts.Status))
	}
	return query
}

func orderByMemory(orderBy string) string {
	switch orderBy {
	case "relevance":
		return "relevance DESC, updated_at DESC"
	case "last_accessed_at":
		return "last_accessed_at DESC, updated_at DESC"
	case "created_at":
		return "created_at DESC"
	default:
		return "created_at ASC"
	}
}

// currentUsage calculates the total character count of existing entries joined
// by the domain separator.
func currentUsage(entries []persistence.Memory) int {
	if len(entries) == 0 {
		return 0
	}
	total := 0
	for i, e := range entries {
		total += utf8.RuneCountInString(e.Content)
		if i > 0 {
			total += utf8.RuneCountInString(domain.MemorySeparator)
		}
	}
	return total
}

// ---------------------------------------------------------------------------
// Add — create a new memory entry after validation and security scan.
// ---------------------------------------------------------------------------

func (s *MemoryService) Add(ctx context.Context, agentID, target, content, turnID string) error {
	_, err := s.AddMemory(ctx, domain.MemoryItem{
		AgentID:      agentID,
		Target:       target,
		Content:      content,
		SourceTurnID: turnID,
		Source:       domain.MemorySourceTurn,
	})
	return err
}

func (s *MemoryService) AddMemory(ctx context.Context, item domain.MemoryItem) (*domain.MemoryItem, error) {
	return s.addMemory(ctx, item, nil)
}

func (s *MemoryService) addMemory(ctx context.Context, item domain.MemoryItem, mutation *memoryToolMutation) (*domain.MemoryItem, error) {
	var record persistence.Memory
	out, err := s.writeMemory(ctx, mutation, false, func(db *gorm.DB) (*domain.MemoryItem, error) {
		agentID := strings.TrimSpace(item.AgentID)
		if agentID == "" {
			return nil, errcode.New(errcode.AgentInvalidRequest, http.StatusBadRequest, "agent_id is required", nil)
		}
		target := strings.TrimSpace(item.Target)
		if target == "" {
			target = targetForLayer(item.Layer)
		}
		if err := validateTarget(target); err != nil {
			return nil, err
		}

		content := strings.TrimSpace(item.Content)
		if content == "" || !utf8.ValidString(content) {
			return nil, errcode.New(errcode.AgentInvalidRequest, http.StatusBadRequest, "content is required", nil)
		}
		if err := scanContent(content); err != nil {
			logger.Warnf(ctx, "memory add rejected for agent %s: %v", item.AgentID, err)
			return nil, err
		}
		if err := lockMemoryAgent(db, agentID); err != nil {
			return nil, err
		}

		if err := s.takeMutationSnapshot(ctx, db, agentID, "mutation", mutation); err != nil {
			return nil, err
		}

		// The char budget bounds what can be assembled and injected into a Turn,
		// and only confirmed entries are consumable. Candidates await review and
		// rejected entries are excluded from every consumption path (domain
		// contract), so counting either against the budget would let dead/pending
		// content permanently shrink the live budget and block extraction even
		// with zero confirmed memories (real acceptance failure).
		var existing []persistence.Memory
		if err := db.Where(
			"agent_id = ? AND target = ? AND status = ?",
			agentID, target, string(domain.MemoryStatusConfirmed),
		).
			Order("created_at asc").Find(&existing).Error; err != nil {
			return nil, errcode.New(errcode.AgentInternal, http.StatusInternalServerError,
				"failed to query existing memories", err)
		}

		used := currentUsage(existing)
		newChars := utf8.RuneCountInString(content)
		limit := charLimitForTarget(target)

		sepCost := 0
		if len(existing) > 0 {
			sepCost = utf8.RuneCountInString(domain.MemorySeparator)
		}

		if used+sepCost+newChars > limit {
			return nil, errcode.New(
				errcode.AgentInvalidRequest, http.StatusBadRequest,
				fmt.Sprintf("char limit exceeded for target %q: used %d + new %d (+sep %d) > limit %d",
					target, used, newChars, sepCost, limit),
				nil,
			)
		}

		now := time.Now()
		source := strings.TrimSpace(item.Source)
		if source == "" {
			source = domain.MemorySourceTurn
		}
		summary := strings.TrimSpace(item.Summary)
		if summary == "" {
			summary = summarizeMemoryContent(content)
		}
		record = persistence.Memory{
			ID:         generateID("mem"),
			AgentID:    agentID,
			Target:     target,
			Layer:      string(normalizeMemoryLayer(item.Layer, target, content)),
			SessionID:  strings.TrimSpace(item.SessionID),
			Content:    content,
			Summary:    summary,
			Relevance:  item.Relevance,
			Source:     source,
			TrustScore: domain.MemoryDefaultTrustScore,
			// Explicit writes are immediately consumable; only extraction creates
			// gated candidates. Empty/unknown normalizes to confirmed.
			Status:    string(domain.NormalizeMemoryStatus(string(item.Status))),
			CreatedAt: now,
			UpdatedAt: now,
		}
		if item.TrustScore > 0 {
			record.TrustScore = item.TrustScore
		}
		if item.SourceTurnID != "" {
			turnID := item.SourceTurnID
			record.SourceTurnID = &turnID
		}

		if err := db.Create(&record).Error; err != nil {
			return nil, errcode.New(errcode.AgentInternal, http.StatusInternalServerError,
				"failed to create memory entry", err)
		}
		var stored persistence.Memory
		if err := db.Where("id = ?", record.ID).First(&stored).Error; err != nil {
			return nil, err
		}
		record = stored
		result := memoryRowToDomain(record)
		return &result, nil
	})
	if err != nil || out == nil {
		return out, err
	}
	if db, err := s.getDB(ctx); err == nil {
		s.updateMemoryEmbedding(ctx, db, record.ID, record.Summary, record.Content)
	}

	logger.Infof(ctx, "memory added for agent %s target %s, id=%s, chars=%d",
		record.AgentID, record.Target, record.ID, utf8.RuneCountInString(record.Content))

	s.notifyProvider(ctx, domain.MemoryWriteEvent{
		Action:  domain.MemoryActionAdd,
		Target:  record.Target,
		Content: record.Content,
	})

	s.recordGrowthEvent(ctx, record.AgentID, EventMemoryCreated, record.Target, record.ID)
	s.emitMemoryEvent(ctx, domain.MemoryEvent{
		Type:     domain.MemoryEventExtraction,
		MemoryID: record.ID,
		AgentID:  record.AgentID,
		Layer:    domain.MemoryLayer(record.Layer),
		Detail:   fmt.Sprintf(`{"source":%q}`, record.Source),
	})

	return out, nil
}

// ---------------------------------------------------------------------------
// Replace — fuzzy-match an existing entry by oldText and update its content.
// ---------------------------------------------------------------------------

func (s *MemoryService) Replace(ctx context.Context, agentID, target, oldText, newContent string) error {
	var matched persistence.Memory
	changed := false
	_, err := s.writeMemory(ctx, nil, false, func(db *gorm.DB) (*domain.MemoryItem, error) {
		if err := validateTarget(target); err != nil {
			return nil, err
		}

		if err := scanContent(newContent); err != nil {
			logger.Warnf(ctx, "memory replace rejected for agent %s: %v", agentID, err)
			return nil, err
		}
		if strings.TrimSpace(newContent) == "" || !utf8.ValidString(newContent) {
			return nil, capabilityInvalid("replacement Memory content is required")
		}
		if err := lockMemoryAgent(db, agentID); err != nil {
			return nil, err
		}

		var entries []persistence.Memory
		if err := db.Clauses(clause.Locking{Strength: "UPDATE"}).Where("agent_id = ? AND target = ?", agentID, target).
			Order("created_at asc").Find(&entries).Error; err != nil {
			return nil, errcode.New(errcode.AgentInternal, http.StatusInternalServerError,
				"failed to query memories for replace", err)
		}

		found := false
		for i := range entries {
			if strings.Contains(entries[i].Content, oldText) {
				matched = entries[i]
				found = true
				break
			}
		}
		if !found {
			return nil, errcode.New(errcode.AgentNotFound, http.StatusNotFound,
				fmt.Sprintf("no memory entry containing %q found for agent %s target %s",
					oldText, agentID, target),
				nil,
			)
		}

		// Reject mutation on frozen memories.
		if matched.IsFrozen {
			return nil, errcode.New(errcode.AgentInvalidRequest, http.StatusForbidden,
				fmt.Sprintf("memory %s is frozen and cannot be replaced", matched.ID), nil)
		}

		if matched.Content == newContent {
			out := memoryRowToDomain(matched)
			return &out, nil
		}
		if err := s.takeMutationSnapshot(ctx, db, agentID, "mutation", nil); err != nil {
			return nil, err
		}

		oldChars := utf8.RuneCountInString(matched.Content)
		newChars := utf8.RuneCountInString(newContent)
		used := currentUsage(entries)
		limit := charLimitForTarget(target)

		if used-oldChars+newChars > limit {
			return nil, errcode.New(
				errcode.AgentInvalidRequest, http.StatusBadRequest,
				fmt.Sprintf("char limit exceeded after replace for target %q: used %d - old %d + new %d > limit %d",
					target, used, oldChars, newChars, limit),
				nil,
			)
		}

		now := time.Now()
		if err := db.Model(&matched).UpdateColumns(map[string]interface{}{
			"content":    newContent,
			"summary":    summarizeMemoryContent(newContent),
			"updated_at": now,
		}).Error; err != nil {
			return nil, errcode.New(errcode.AgentInternal, http.StatusInternalServerError,
				"failed to update memory entry", err)
		}
		changed = true
		return getMemoryWithDB(db, agentID, matched.ID)
	})
	if err != nil || !changed {
		return err
	}
	if db, err := s.getDB(ctx); err == nil {
		s.updateMemoryEmbedding(ctx, db, matched.ID, summarizeMemoryContent(newContent), newContent)
	}

	logger.Infof(ctx, "memory replaced for agent %s target %s, id=%s",
		agentID, target, matched.ID)

	s.notifyProvider(ctx, domain.MemoryWriteEvent{
		Action:  domain.MemoryActionReplace,
		Target:  target,
		Content: newContent,
		OldText: oldText,
	})

	s.recordGrowthEvent(ctx, agentID, EventMemoryReplaced, target, matched.ID)
	s.emitMemoryEvent(ctx, domain.MemoryEvent{
		Type:     domain.MemoryEventExtraction,
		MemoryID: matched.ID,
		AgentID:  agentID,
		Layer:    domain.MemoryLayer(matched.Layer),
		Detail:   `{"action":"replace"}`,
	})

	return nil
}

// ---------------------------------------------------------------------------
// UpdateMemoryByID — direct update of a memory item's content by ID.
// ---------------------------------------------------------------------------

func (s *MemoryService) UpdateMemoryByID(ctx context.Context, memoryID, newContent string) (*domain.MemoryItem, error) {
	return s.updateMemoryByID(ctx, memoryID, newContent, nil)
}

func (s *MemoryService) updateMemoryByID(ctx context.Context, memoryID, newContent string, mutation *memoryToolMutation) (*domain.MemoryItem, error) {
	var previous persistence.Memory
	item, err := s.writeMemory(ctx, mutation, false, func(db *gorm.DB) (*domain.MemoryItem, error) {
		if memoryID == "" {
			return nil, errcode.New(errcode.AgentInvalidRequest, http.StatusBadRequest, "memory ID is required", nil)
		}
		if strings.TrimSpace(newContent) == "" || !utf8.ValidString(newContent) {
			return nil, errcode.New(errcode.AgentInvalidRequest, http.StatusBadRequest, "content is required", nil)
		}
		if err := scanContent(newContent); err != nil {
			logger.Warnf(ctx, "memory update rejected for %s: %v", memoryID, err)
			return nil, err
		}

		// Establish the original Agent scope before locking the item, so
		// lifecycle, budget and rollback writers acquire locks in one order.
		var identity persistence.Memory
		if err := db.Select("agent_id").Where("id = ?", memoryID).First(&identity).Error; err != nil {
			return nil, err
		}
		if err := lockMemoryAgent(db, identity.AgentID); err != nil {
			return nil, err
		}
		var entry persistence.Memory
		query := db.Clauses(clause.Locking{Strength: "UPDATE"}).Where("id = ?", memoryID)
		if mutation != nil {
			query = query.Where("agent_id = ?", mutation.agentID)
		}
		if err := query.First(&entry).Error; err != nil {
			return nil, errcode.New(errcode.AgentNotFound, http.StatusNotFound,
				fmt.Sprintf("memory %s not found", memoryID), err)
		}
		if err := mutation.observed(&entry); err != nil {
			return nil, err
		}

		if entry.IsFrozen {
			return nil, errcode.New(errcode.AgentInvalidRequest, http.StatusForbidden,
				fmt.Sprintf("memory %s is frozen and cannot be updated", memoryID), nil)
		}

		if entry.Content == newContent {
			out := memoryRowToDomain(entry)
			return &out, nil
		}
		if err := validateMemoryBudget(db, entry.AgentID, entry.Target, entry.ID, newContent, domain.NormalizeMemoryStatus(entry.Status)); err != nil {
			return nil, err
		}
		if err := s.takeMutationSnapshot(ctx, db, entry.AgentID, "mutation", mutation); err != nil {
			return nil, err
		}
		previous = entry

		now := time.Now()
		summary := summarizeMemoryContent(newContent)
		if err := db.Model(&entry).UpdateColumns(map[string]interface{}{
			"content":    newContent,
			"summary":    summary,
			"updated_at": now,
		}).Error; err != nil {
			return nil, errcode.New(errcode.AgentInternal, http.StatusInternalServerError,
				"failed to update memory entry", err)
		}
		return getMemoryWithDB(db, entry.AgentID, entry.ID)
	})
	if err != nil || item == nil || previous.ID == "" {
		return item, err
	}
	if db, err := s.getDB(ctx); err == nil {
		s.updateMemoryEmbedding(ctx, db, item.MemoryID, item.Summary, item.Content)
	}
	logger.Infof(ctx, "memory updated by ID: agent=%s id=%s", item.AgentID, item.MemoryID)
	s.notifyProvider(ctx, domain.MemoryWriteEvent{
		Action: domain.MemoryActionReplace, Target: item.Target, Content: item.Content, OldText: previous.Content,
	})
	s.recordGrowthEvent(ctx, item.AgentID, EventMemoryReplaced, item.Target, item.MemoryID)
	s.emitMemoryEvent(ctx, domain.MemoryEvent{
		Type: domain.MemoryEventExtraction, MemoryID: item.MemoryID, AgentID: item.AgentID,
		Layer: item.Layer, Detail: `{"action":"replace"}`,
	})
	return item, nil
}

// ---------------------------------------------------------------------------
// Remove — fuzzy-match an existing entry by oldText and delete it.
// ---------------------------------------------------------------------------

func (s *MemoryService) Remove(ctx context.Context, agentID, target, oldText string) error {
	var matched persistence.Memory
	_, err := s.writeMemory(ctx, nil, true, func(db *gorm.DB) (*domain.MemoryItem, error) {
		if err := validateTarget(target); err != nil {
			return nil, err
		}
		if err := lockMemoryAgent(db, agentID); err != nil {
			return nil, err
		}

		var entries []persistence.Memory
		if err := db.Clauses(clause.Locking{Strength: "UPDATE"}).Where("agent_id = ? AND target = ?", agentID, target).
			Order("created_at asc").Find(&entries).Error; err != nil {
			return nil, errcode.New(errcode.AgentInternal, http.StatusInternalServerError,
				"failed to query memories for remove", err)
		}

		found := false
		for i := range entries {
			if strings.Contains(entries[i].Content, oldText) {
				matched = entries[i]
				found = true
				break
			}
		}
		if !found {
			return nil, errcode.New(errcode.AgentNotFound, http.StatusNotFound,
				fmt.Sprintf("no memory entry containing %q found for agent %s target %s",
					oldText, agentID, target),
				nil,
			)
		}

		// Reject mutation on frozen memories.
		if matched.IsFrozen {
			return nil, errcode.New(errcode.AgentInvalidRequest, http.StatusForbidden,
				fmt.Sprintf("memory %s is frozen and cannot be removed", matched.ID), nil)
		}

		if err := s.takeMutationSnapshot(ctx, db, agentID, "mutation", nil); err != nil {
			return nil, err
		}

		if err := db.Delete(&matched).Error; err != nil {
			return nil, errcode.New(errcode.AgentInternal, http.StatusInternalServerError,
				"failed to delete memory entry", err)
		}
		out := memoryRowToDomain(matched)
		return &out, nil
	})
	if err != nil {
		return err
	}

	logger.Infof(ctx, "memory removed for agent %s target %s, id=%s",
		agentID, target, matched.ID)

	s.notifyProvider(ctx, domain.MemoryWriteEvent{
		Action:  domain.MemoryActionRemove,
		Target:  target,
		OldText: oldText,
	})

	s.recordGrowthEvent(ctx, agentID, EventMemoryRemoved, target, matched.ID)
	s.emitMemoryEvent(ctx, domain.MemoryEvent{
		Type:     domain.MemoryEventDeletion,
		MemoryID: matched.ID,
		AgentID:  agentID,
		Layer:    domain.MemoryLayer(matched.Layer),
		Detail:   `{"action":"remove"}`,
	})

	return nil
}

// ---------------------------------------------------------------------------
// List — return all memory entries for a given agent and target.
// ---------------------------------------------------------------------------

func (s *MemoryService) List(ctx context.Context, agentID, target string) ([]domain.MemoryItem, error) {
	items, _, err := s.ListWithOptions(ctx, domain.MemoryListOptions{
		AgentID: agentID,
		Target:  target,
	})
	return items, err
}

func (s *MemoryService) ListWithOptions(ctx context.Context, opts domain.MemoryListOptions) ([]domain.MemoryItem, int, error) {
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, 0, err
	}
	return listMemoriesWithDB(db.WithContext(ctx), opts)
}

func listMemoriesWithDB(db *gorm.DB, opts domain.MemoryListOptions) ([]domain.MemoryItem, int, error) {
	if err := validateOptionalTarget(opts.Target); err != nil {
		return nil, 0, err
	}

	base := applyMemoryFilters(db.Model(&persistence.Memory{}), opts)
	var total int64
	if err := base.Count(&total).Error; err != nil {
		return nil, 0, errcode.New(errcode.AgentInternal, http.StatusInternalServerError,
			"failed to count memories", err)
	}

	pageSize := opts.PageSize
	if pageSize <= 0 {
		pageSize = 20
	}
	if pageSize > 100 {
		pageSize = 100
	}
	page := opts.Page
	if page <= 1 {
		page = 1
	}
	offset := (page - 1) * pageSize

	var rows []persistence.Memory
	if err := applyMemoryFilters(db.Model(&persistence.Memory{}), opts).
		Order(orderByMemory(opts.OrderBy) + ", id ASC").
		Limit(pageSize).
		Offset(offset).
		Find(&rows).Error; err != nil {
		return nil, 0, errcode.New(errcode.AgentInternal, http.StatusInternalServerError,
			"failed to list memories", err)
	}

	items := make([]domain.MemoryItem, 0, len(rows))
	for _, r := range rows {
		items = append(items, memoryRowToDomain(r))
	}

	return items, int(total), nil
}

func (s *MemoryService) GetMemory(ctx context.Context, id string) (*domain.MemoryItem, error) {
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	return getMemoryWithDB(db.WithContext(ctx), "", id)
}

func getMemoryWithDB(db *gorm.DB, agentID, id string) (*domain.MemoryItem, error) {
	var row persistence.Memory
	query := db.Where("id = ?", id)
	if agentID != "" {
		query = query.Where("agent_id = ?", agentID)
	}
	if err := query.First(&row).Error; err != nil {
		return nil, errcode.New(errcode.AgentNotFound, http.StatusNotFound,
			fmt.Sprintf("memory not found: %s", id), err)
	}
	item := memoryRowToDomain(row)
	return &item, nil
}

func (s *MemoryService) Search(ctx context.Context, opts domain.MemorySearchOptions) ([]domain.ScoredMemory, error) {
	start := time.Now()
	query := strings.TrimSpace(opts.Query)
	if query == "" {
		return nil, errcode.New(errcode.AgentInvalidRequest, http.StatusBadRequest, "query is required", nil)
	}

	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	if s.ensureSearchInfrastructure(ctx, db) {
		if results, searchErr := s.searchPostgresHybrid(ctx, db, opts, query, start); searchErr == nil {
			return results, nil
		} else {
			logger.Warnf(ctx, "memory postgres hybrid search failed, falling back to in-process search: %v", searchErr)
		}
	}

	listOpts := domain.MemoryListOptions{
		AgentID: opts.AgentID,
		Since:   opts.Since,
		Until:   opts.Until,
	}
	// Consumption gate: regardless of caller filters, Turn retrieval may only
	// read human-confirmed memory. Candidates and rejected entries never reach
	// the prompt through this path.
	dbQuery := applyMemoryFilters(db.Model(&persistence.Memory{}), listOpts).
		Where("status = ?", string(domain.MemoryStatusConfirmed))
	if len(opts.Layers) > 0 {
		layers := make([]string, 0, len(opts.Layers))
		for _, layer := range opts.Layers {
			if layer != "" {
				layers = append(layers, string(layer))
			}
		}
		if len(layers) > 0 {
			dbQuery = dbQuery.Where("layer IN ?", layers)
		}
	}

	var rows []persistence.Memory
	if err := dbQuery.Order("updated_at DESC").Limit(500).Find(&rows).Error; err != nil {
		return nil, errcode.New(errcode.AgentInternal, http.StatusInternalServerError, "failed to search memories", err)
	}

	terms := strings.Fields(strings.ToLower(query))
	results := make([]domain.ScoredMemory, 0, len(rows))
	now := time.Now()
	for _, row := range rows {
		keywordScore := keywordMemoryScore(row, terms)
		if keywordScore <= 0 {
			continue
		}
		decay := memoryDecayFactor(row, now)
		trust := row.TrustScore
		if trust <= 0 {
			trust = domain.MemoryDefaultTrustScore
		}
		trustFactor := 0.5 + trust*0.5
		weighted := keywordScore
		afterDecay := weighted * decay
		final := afterDecay * trustFactor
		item := memoryRowToDomain(row)
		results = append(results, domain.ScoredMemory{
			Memory: item,
			Score:  final,
			Explain: domain.MemoryScoreExplain{
				KeywordScore:  keywordScore,
				WeightedScore: weighted,
				DecayFactor:   decay,
				AfterDecay:    afterDecay,
				AfterRerank:   afterDecay,
				FinalScore:    final,
				TrustFactor:   trustFactor,
			},
		})
	}

	sort.Slice(results, func(i, j int) bool {
		return results[i].Score > results[j].Score
	})
	results = governMemoryResults(results, opts.Effort, clampMemoryLimit(opts.Limit))
	s.recordMemoryAccess(ctx, results)
	s.emitMemoryEvent(ctx, domain.MemoryEvent{
		Type:      domain.MemoryEventRetrieval,
		AgentID:   opts.AgentID,
		Detail:    fmt.Sprintf(`{"query":%q,"result_count":%d}`, query, len(results)),
		LatencyMs: time.Since(start).Milliseconds(),
	})
	return results, nil
}

type memoryHybridHit struct {
	ID           string
	KeywordScore float64
	VectorScore  float64
}

func (s *MemoryService) searchPostgresHybrid(ctx context.Context, db *gorm.DB, opts domain.MemorySearchOptions, query string, start time.Time) ([]domain.ScoredMemory, error) {
	vector, ok := s.memoryEmbeddingLiteral(ctx, query)
	if !ok {
		return nil, fmt.Errorf("embedding provider unavailable")
	}
	whereParts := []string{"1=1", "status = '" + string(domain.MemoryStatusConfirmed) + "'"}
	args := []any{}
	if opts.AgentID != "" {
		whereParts = append(whereParts, "agent_id = ?")
		args = append(args, opts.AgentID)
	}
	if opts.Since != nil {
		whereParts = append(whereParts, "created_at >= ?")
		args = append(args, *opts.Since)
	}
	if opts.Until != nil {
		whereParts = append(whereParts, "created_at <= ?")
		args = append(args, *opts.Until)
	}
	if len(opts.Layers) > 0 {
		layers := make([]string, 0, len(opts.Layers))
		for _, layer := range opts.Layers {
			if layer != "" {
				layers = append(layers, string(layer))
			}
		}
		if len(layers) > 0 {
			whereParts = append(whereParts, "layer IN ?")
			args = append(args, layers)
		}
	}
	like := "%" + query + "%"
	args = append([]any{query, vector}, append(args, query, like, like)...)
	raw := fmt.Sprintf(`
		SELECT id,
			ts_rank_cd(to_tsvector('simple', coalesce(summary, '') || ' ' || coalesce(content, '')), plainto_tsquery('simple', ?)) AS keyword_score,
			CASE WHEN embedding IS NULL THEN 0 ELSE GREATEST(0, 1 - (embedding <=> ?::vector)) END AS vector_score
		FROM agent_memories
		WHERE %s
			AND (
				to_tsvector('simple', coalesce(summary, '') || ' ' || coalesce(content, '')) @@ plainto_tsquery('simple', ?)
				OR summary ILIKE ?
				OR content ILIKE ?
				OR embedding IS NOT NULL
			)
		ORDER BY (
			0.45 * ts_rank_cd(to_tsvector('simple', coalesce(summary, '') || ' ' || coalesce(content, '')), plainto_tsquery('simple', ?))
			+ 0.55 * CASE WHEN embedding IS NULL THEN 0 ELSE GREATEST(0, 1 - (embedding <=> ?::vector)) END
		) DESC
		LIMIT 500
	`, strings.Join(whereParts, " AND "))
	args = append(args, query, vector)

	var hits []memoryHybridHit
	if err := db.Raw(raw, args...).Scan(&hits).Error; err != nil {
		return nil, err
	}
	if len(hits) == 0 {
		return nil, nil
	}

	ids := make([]string, 0, len(hits))
	scoreByID := make(map[string]memoryHybridHit, len(hits))
	for _, hit := range hits {
		ids = append(ids, hit.ID)
		scoreByID[hit.ID] = hit
	}
	var rows []persistence.Memory
	if err := db.Where("id IN ?", ids).Find(&rows).Error; err != nil {
		return nil, err
	}
	rowByID := make(map[string]persistence.Memory, len(rows))
	for _, row := range rows {
		rowByID[row.ID] = row
	}

	now := time.Now()
	results := make([]domain.ScoredMemory, 0, len(hits))
	for _, id := range ids {
		row, ok := rowByID[id]
		if !ok {
			continue
		}
		hit := scoreByID[id]
		weighted := 0.45*hit.KeywordScore + 0.55*hit.VectorScore
		if weighted <= 0 {
			continue
		}
		decay := memoryDecayFactor(row, now)
		trust := row.TrustScore
		if trust <= 0 {
			trust = domain.MemoryDefaultTrustScore
		}
		trustFactor := 0.5 + trust*0.5
		afterDecay := weighted * decay
		final := afterDecay * trustFactor
		results = append(results, domain.ScoredMemory{
			Memory: memoryRowToDomain(row),
			Score:  final,
			Explain: domain.MemoryScoreExplain{
				VectorScore:   hit.VectorScore,
				KeywordScore:  hit.KeywordScore,
				WeightedScore: weighted,
				DecayFactor:   decay,
				AfterDecay:    afterDecay,
				AfterRerank:   afterDecay,
				FinalScore:    final,
				TrustFactor:   trustFactor,
			},
		})
	}
	sort.Slice(results, func(i, j int) bool {
		return results[i].Score > results[j].Score
	})
	results = governMemoryResults(results, opts.Effort, clampMemoryLimit(opts.Limit))
	s.recordMemoryAccess(ctx, results)
	s.emitMemoryEvent(ctx, domain.MemoryEvent{
		Type:      domain.MemoryEventRetrieval,
		AgentID:   opts.AgentID,
		Detail:    fmt.Sprintf(`{"query":%q,"mode":"postgres_hybrid","result_count":%d}`, query, len(results)),
		LatencyMs: time.Since(start).Milliseconds(),
	})
	return results, nil
}

func keywordMemoryScore(row persistence.Memory, terms []string) float64 {
	haystack := strings.ToLower(strings.Join([]string{
		row.Summary,
		row.Content,
		row.Layer,
		row.Target,
	}, " "))
	if len(terms) == 0 {
		return 0
	}
	matches := 0
	for _, term := range terms {
		if strings.Contains(haystack, term) {
			matches++
		}
	}
	if matches == 0 {
		return 0
	}
	score := float64(matches) / float64(len(terms))
	if strings.Contains(strings.ToLower(row.Summary), strings.Join(terms, " ")) {
		score += 0.25
	}
	if score > 1 {
		score = 1
	}
	return score
}

func memoryDecayFactor(row persistence.Memory, now time.Time) float64 {
	effective := row.CreatedAt
	if row.LastAccessedAt != nil && row.LastAccessedAt.After(effective) {
		effective = *row.LastAccessedAt
	}
	ageDays := now.Sub(effective).Hours() / 24
	lambda := 0.01
	switch domain.MemoryLayer(row.Layer) {
	case domain.MemoryLayerIdentity, domain.MemoryLayerPreference:
		lambda = 0.001
	case domain.MemoryLayerContext:
		lambda = 0.006
	case domain.MemoryLayerExperience:
		lambda = 0.004
	case domain.MemoryLayerActivity:
		lambda = 0.02
	}
	accessBoost := 1 + math.Log2(1+float64(row.RetrievalCount))
	score := math.Exp(-(lambda / accessBoost) * ageDays)
	if score < 0.05 {
		return 0.05
	}
	if score > 1 {
		return 1
	}
	return score
}

func governMemoryResults(results []domain.ScoredMemory, effort string, limit int) []domain.ScoredMemory {
	layerLimits := map[domain.MemoryLayer]int{
		domain.MemoryLayerIdentity:   2,
		domain.MemoryLayerContext:    1,
		domain.MemoryLayerExperience: 1,
		domain.MemoryLayerPreference: 3,
		domain.MemoryLayerActivity:   3,
	}
	switch effort {
	case "low":
		layerLimits = map[domain.MemoryLayer]int{
			domain.MemoryLayerIdentity:   1,
			domain.MemoryLayerPreference: 2,
			domain.MemoryLayerActivity:   2,
		}
	case "high":
		layerLimits = map[domain.MemoryLayer]int{
			domain.MemoryLayerIdentity:   3,
			domain.MemoryLayerContext:    3,
			domain.MemoryLayerExperience: 3,
			domain.MemoryLayerPreference: 5,
			domain.MemoryLayerActivity:   6,
		}
	}
	counts := make(map[domain.MemoryLayer]int)
	out := make([]domain.ScoredMemory, 0, len(results))
	for _, result := range results {
		layer := result.Memory.Layer
		layerLimit := layerLimits[layer]
		if layerLimit <= 0 {
			continue
		}
		if counts[layer] >= layerLimit {
			continue
		}
		out = append(out, result)
		counts[layer]++
		if len(out) >= limit {
			break
		}
	}
	return out
}

func (s *MemoryService) recordMemoryAccess(ctx context.Context, results []domain.ScoredMemory) {
	if len(results) == 0 {
		return
	}
	ids := make([]string, 0, len(results))
	for _, result := range results {
		if result.Memory.MemoryID != "" {
			ids = append(ids, result.Memory.MemoryID)
		}
	}
	if len(ids) == 0 {
		return
	}
	db, err := s.getDB(ctx)
	if err != nil {
		return
	}
	now := time.Now()
	if err := db.Model(&persistence.Memory{}).
		Where("id IN ?", ids).
		Updates(map[string]interface{}{
			"retrieval_count":  gorm.Expr("retrieval_count + ?", 1),
			"last_accessed_at": now,
		}).Error; err != nil {
		logger.Warnf(ctx, "memory access update failed: %v", err)
		return
	}
	s.emitMemoryEvent(ctx, domain.MemoryEvent{
		Type:   domain.MemoryEventAccess,
		Detail: fmt.Sprintf(`{"count":%d}`, len(ids)),
	})
}

func (s *MemoryService) Stats(ctx context.Context, agentID string) (*domain.MemoryStats, error) {
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	query := db.Model(&persistence.Memory{})
	if agentID != "" {
		query = query.Where("agent_id = ?", agentID)
	}
	var rows []persistence.Memory
	if err := query.Find(&rows).Error; err != nil {
		return nil, errcode.New(errcode.AgentInternal, http.StatusInternalServerError, "failed to load memory stats", err)
	}
	stats := &domain.MemoryStats{ByLayer: make(map[domain.MemoryLayer]int)}
	for _, row := range rows {
		stats.Total++
		stats.ByLayer[domain.MemoryLayer(row.Layer)]++
		stats.StorageBytes += int64(len(row.Content) + len(row.Summary))
	}
	return stats, nil
}

func (s *MemoryService) GetPersona(ctx context.Context, agentID string) (*domain.MemoryPersona, error) {
	items, _, err := s.ListWithOptions(ctx, domain.MemoryListOptions{
		AgentID:  agentID,
		Status:   domain.MemoryStatusConfirmed,
		PageSize: 100,
		OrderBy:  "created_at",
	})
	if err != nil {
		return nil, err
	}
	return buildMemoryPersona(items), nil
}

func buildMemoryPersona(items []domain.MemoryItem) *domain.MemoryPersona {
	var identities, preferences, activities []string
	updatedAt := time.Time{}
	for _, item := range items {
		summary := strings.TrimSpace(item.Summary)
		if summary == "" {
			summary = summarizeMemoryContent(item.Content)
		}
		if summary == "" {
			continue
		}
		switch item.Layer {
		case domain.MemoryLayerIdentity:
			identities = append(identities, summary)
		case domain.MemoryLayerPreference:
			preferences = append(preferences, summary)
		case domain.MemoryLayerActivity:
			activities = append(activities, summary)
		}
		if item.UpdatedAt.After(updatedAt) {
			updatedAt = item.UpdatedAt
		}
	}
	if updatedAt.IsZero() {
		updatedAt = time.Now()
	}
	tagline := "No durable persona yet"
	if len(identities) > 0 {
		tagline = identities[0]
	} else if len(preferences) > 0 {
		tagline = preferences[0]
	}
	sections := make([]string, 0, 3)
	if len(identities) > 0 {
		sections = append(sections, "Identity: "+strings.Join(identities, "; "))
	}
	if len(preferences) > 0 {
		sections = append(sections, "Preferences: "+strings.Join(preferences, "; "))
	}
	if len(activities) > 0 {
		sections = append(sections, "Recent activity: "+strings.Join(activities, "; "))
	}
	narrative := strings.Join(sections, "\n")
	return &domain.MemoryPersona{Tagline: tagline, Narrative: narrative, UpdatedAt: updatedAt}
}

func (s *MemoryService) BuildRelevantSnapshot(ctx context.Context, agentID, query string) (*domain.MemorySnapshot, error) {
	searchResults, err := s.Search(ctx, domain.MemorySearchOptions{
		AgentID: agentID,
		Query:   query,
		Limit:   10,
		Effort:  "medium",
	})
	if err != nil {
		// R03/TW-O08: retrieval failure must degrade explicitly — never dump a
		// full arbitrary snapshot that would inject unrelated memory into the
		// Turn. We return an empty snapshot flagged degraded and record it.
		logger.Warnf(ctx, "memory retrieval degraded (no memory injected): agent=%s err=%v", agentID, err)
		s.emitMemoryEvent(ctx, domain.MemoryEvent{
			Type:    domain.MemoryEventRetrievalDegraded,
			AgentID: agentID,
			Detail:  fmt.Sprintf(`{"query":%q}`, query),
		})
		return &domain.MemorySnapshot{
			AgentID:       agentID,
			RelevantItems: []domain.MemoryItem{},
			CapturedAt:    time.Now(),
			Degraded:      true,
		}, nil
	}
	persona, _ := s.GetPersona(ctx, agentID)
	relevant := make([]domain.MemoryItem, 0, len(searchResults))
	memoryParts := make([]string, 0)
	userParts := make([]string, 0)
	for _, result := range searchResults {
		item := result.Memory
		relevant = append(relevant, item)
		line := fmt.Sprintf("- [%s] %s", item.Layer, firstNonEmpty(item.Summary, item.Content))
		if item.Target == domain.MemoryTargetUser {
			userParts = append(userParts, line)
		} else {
			memoryParts = append(memoryParts, line)
		}
	}
	personaContent := ""
	if persona != nil && persona.Narrative != "" {
		personaContent = persona.Narrative
	}
	return &domain.MemorySnapshot{
		AgentID:        agentID,
		MemoryContent:  strings.Join(memoryParts, "\n"),
		UserContent:    strings.Join(userParts, "\n"),
		PersonaContent: personaContent,
		RelevantItems:  relevant,
		CapturedAt:     time.Now(),
	}, nil
}

func firstNonEmpty(values ...string) string {
	for _, value := range values {
		if trimmed := strings.TrimSpace(value); trimmed != "" {
			return trimmed
		}
	}
	return ""
}

func (s *MemoryService) emitMemoryEvent(ctx context.Context, event domain.MemoryEvent) {
	db, err := s.getDB(ctx)
	if err != nil {
		logger.Warnf(ctx, "memory event skipped: %v", err)
		return
	}
	if event.ID == "" {
		event.ID = generateID("mev")
	}
	if event.Timestamp.IsZero() {
		event.Timestamp = time.Now()
	}
	row := persistence.MemoryEvent{
		ID:        event.ID,
		Type:      string(event.Type),
		MemoryID:  event.MemoryID,
		SessionID: event.SessionID,
		AgentID:   event.AgentID,
		Layer:     string(event.Layer),
		Detail:    event.Detail,
		LatencyMs: event.LatencyMs,
		CreatedAt: event.Timestamp,
	}
	if err := db.Create(&row).Error; err != nil {
		logger.Warnf(ctx, "memory event write failed: %v", err)
	}
}

func (s *MemoryService) QueryEvents(ctx context.Context, opts domain.MemoryEventQueryOptions) ([]domain.MemoryEvent, error) {
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}
	query := db.Model(&persistence.MemoryEvent{})
	if opts.Type != "" {
		query = query.Where("type = ?", string(opts.Type))
	}
	if opts.AgentID != "" {
		query = query.Where("agent_id = ?", opts.AgentID)
	}
	if opts.Since != nil {
		query = query.Where("created_at >= ?", *opts.Since)
	}
	if opts.Until != nil {
		query = query.Where("created_at <= ?", *opts.Until)
	}
	limit := opts.Limit
	if limit <= 0 {
		limit = 50
	}
	if limit > 200 {
		limit = 200
	}
	var rows []persistence.MemoryEvent
	if err := query.Order("created_at DESC").Limit(limit).Offset(opts.Offset).Find(&rows).Error; err != nil {
		return nil, errcode.New(errcode.AgentInternal, http.StatusInternalServerError, "failed to query memory events", err)
	}
	events := make([]domain.MemoryEvent, 0, len(rows))
	for _, row := range rows {
		events = append(events, domain.MemoryEvent{
			ID:        row.ID,
			Type:      domain.MemoryEventType(row.Type),
			MemoryID:  row.MemoryID,
			SessionID: row.SessionID,
			AgentID:   row.AgentID,
			Layer:     domain.MemoryLayer(row.Layer),
			Detail:    row.Detail,
			LatencyMs: row.LatencyMs,
			Timestamp: row.CreatedAt,
		})
	}
	return events, nil
}

func (s *MemoryService) Export(ctx context.Context, agentID string, layer domain.MemoryLayer) ([]domain.MemoryItem, *domain.MemoryPersona, error) {
	items, _, err := s.ListWithOptions(ctx, domain.MemoryListOptions{
		AgentID:  agentID,
		Layer:    layer,
		PageSize: 100,
		OrderBy:  "created_at",
	})
	if err != nil {
		return nil, nil, err
	}
	persona, _ := s.GetPersona(ctx, agentID)
	return items, persona, nil
}

func (s *MemoryService) Import(ctx context.Context, items []domain.MemoryItem, skipDuplicates bool) (imported, skipped, failed int) {
	for _, item := range items {
		if skipDuplicates && s.hasDuplicateMemory(ctx, item.AgentID, item.Layer, item.Summary, item.Content) {
			skipped++
			continue
		}
		if _, err := s.AddMemory(ctx, item); err != nil {
			failed++
			continue
		}
		imported++
	}
	return imported, skipped, failed
}

func (s *MemoryService) hasDuplicateMemory(ctx context.Context, agentID string, layer domain.MemoryLayer, summary, content string) bool {
	db, err := s.getDB(ctx)
	if err != nil {
		return false
	}
	query := db.Model(&persistence.Memory{}).Where("agent_id = ? AND layer = ?", agentID, string(layer))
	if strings.TrimSpace(summary) != "" {
		query = query.Where("summary = ?", summary)
	} else {
		query = query.Where("content = ?", content)
	}
	var count int64
	_ = query.Count(&count).Error
	return count > 0
}

func (s *MemoryService) RecordFeedback(ctx context.Context, memoryID string, helpful bool, reason string) (*domain.MemoryItem, error) {
	item, err := s.writeMemory(ctx, nil, false, func(db *gorm.DB) (*domain.MemoryItem, error) {
		var identity persistence.Memory
		if err := db.Select("agent_id").Where("id = ?", memoryID).First(&identity).Error; err != nil {
			return nil, err
		}
		if err := lockMemoryAgent(db, identity.AgentID); err != nil {
			return nil, err
		}
		var row persistence.Memory
		if err := db.Clauses(clause.Locking{Strength: "UPDATE"}).Where("id = ?", memoryID).First(&row).Error; err != nil {
			return nil, errcode.New(errcode.AgentNotFound, http.StatusNotFound, "memory not found", err)
		}
		trust := row.TrustScore
		if helpful {
			trust += domain.TrustScorePositiveDelta
			row.HelpfulCount++
		} else {
			trust -= domain.TrustScoreNegativeDelta
			row.HarmfulCount++
		}
		if trust > 1 {
			trust = 1
		}
		if trust < 0.01 {
			trust = 0.01
		}
		if err := db.Model(&row).UpdateColumns(map[string]interface{}{
			"trust_score": trust, "helpful_count": row.HelpfulCount, "harmful_count": row.HarmfulCount,
			"updated_at": time.Now(),
		}).Error; err != nil {
			return nil, errcode.New(errcode.AgentInternal, http.StatusInternalServerError, "failed to save memory feedback", err)
		}
		return getMemoryWithDB(db, row.AgentID, row.ID)
	})
	if err != nil {
		return nil, err
	}
	s.emitMemoryEvent(ctx, domain.MemoryEvent{
		Type:     domain.MemoryEventFeedback,
		MemoryID: item.MemoryID,
		AgentID:  item.AgentID,
		Layer:    item.Layer,
		Detail:   fmt.Sprintf(`{"helpful":%t,"reason":%q}`, helpful, reason),
	})
	return item, nil
}

func (s *MemoryService) ExtractFromTurn(ctx context.Context, agentID, conversationID, turnID, userInput, assistantResponse string) {
	candidates := extractMemoryCandidates(userInput, assistantResponse)
	if len(candidates) == 0 {
		return
	}
	for _, candidate := range candidates {
		candidate.AgentID = agentID
		candidate.SessionID = conversationID
		candidate.SourceTurnID = turnID
		candidate.Source = domain.MemorySourceReview
		// Heuristic extraction never auto-promotes: the entry stays a candidate
		// and cannot influence a Turn until a human confirms it (TW-O08/R03).
		candidate.Status = domain.MemoryStatusCandidate
		if s.hasDuplicateMemory(ctx, candidate.AgentID, candidate.Layer, candidate.Summary, candidate.Content) {
			s.emitMemoryEvent(ctx, domain.MemoryEvent{
				Type:    domain.MemoryEventDedupSkip,
				AgentID: agentID,
				Layer:   candidate.Layer,
				Detail:  fmt.Sprintf(`{"summary":%q}`, candidate.Summary),
			})
			continue
		}
		if _, err := s.AddMemory(ctx, candidate); err != nil {
			logger.Warnf(ctx, "memory extraction save failed: agent=%s err=%v", agentID, err)
		}
	}
}

func extractMemoryCandidates(userInput, assistantResponse string) []domain.MemoryItem {
	var out []domain.MemoryItem
	text := strings.TrimSpace(userInput)
	lower := strings.ToLower(text)
	if text == "" {
		return out
	}
	add := func(layer domain.MemoryLayer, target string, content string) {
		out = append(out, domain.MemoryItem{
			Target:  target,
			Layer:   layer,
			Content: content,
			Summary: summarizeMemoryContent(content),
		})
	}
	if strings.Contains(lower, "remember") || strings.Contains(lower, "记住") || strings.Contains(lower, "记得") {
		add(inferMemoryLayer(domain.MemoryTargetUser, text), domain.MemoryTargetUser, text)
	}
	if strings.Contains(lower, "i prefer") ||
		strings.Contains(lower, "please use") ||
		strings.Contains(lower, "以后") ||
		strings.Contains(lower, "偏好") ||
		strings.Contains(lower, "喜欢") {
		add(domain.MemoryLayerPreference, domain.MemoryTargetUser, text)
	}
	if strings.Contains(lower, "my name is") ||
		strings.Contains(lower, "i am ") ||
		strings.Contains(lower, "我是") {
		add(domain.MemoryLayerIdentity, domain.MemoryTargetUser, text)
	}
	if strings.Contains(lower, "project") ||
		strings.Contains(lower, "workspace") ||
		strings.Contains(lower, "项目") {
		add(domain.MemoryLayerContext, domain.MemoryTargetMemory, text)
	}
	if strings.Contains(strings.ToLower(assistantResponse), "lesson") {
		add(domain.MemoryLayerExperience, domain.MemoryTargetMemory, summarizeMemoryContent(assistantResponse))
	}
	return out
}

func (s *MemoryService) EmbeddingStatus(ctx context.Context) (provider, model string, dimensions, vectorCount int) {
	db, err := s.getDB(ctx)
	if err == nil && s.ensureSearchInfrastructure(ctx, db) {
		var count int64
		if countErr := db.Raw(`SELECT COUNT(*) FROM agent_memories WHERE embedding IS NOT NULL`).Scan(&count).Error; countErr == nil {
			provider := s.MemoryEmbeddingProvider()
			return provider.Name(), provider.Model(), provider.Dimensions(), int(count)
		}
	}
	stats, statErr := s.Stats(ctx, "")
	if statErr == nil && stats != nil {
		vectorCount = stats.Total
	}
	return "none", "fts-lite", 0, vectorCount
}

func (s *MemoryService) ReEmbed(ctx context.Context) (int, error) {
	db, err := s.getDB(ctx)
	if err != nil {
		return 0, err
	}
	var rows []persistence.Memory
	if err := db.Find(&rows).Error; err != nil {
		return 0, errcode.New(errcode.AgentInternal, http.StatusInternalServerError, "failed to load memories for re-embed", err)
	}
	if !s.ensureSearchInfrastructure(ctx, db) {
		return len(rows), nil
	}
	count := 0
	for _, row := range rows {
		s.updateMemoryEmbedding(ctx, db, row.ID, row.Summary, row.Content)
		count++
	}
	return count, nil
}

// ---------------------------------------------------------------------------
// BuildSnapshot — build a frozen snapshot with section headers and usage stats.
// ---------------------------------------------------------------------------

func (s *MemoryService) BuildSnapshot(ctx context.Context, agentID string) (*domain.MemorySnapshot, error) {
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, err
	}

	buildSection := func(target, header string, limit int) (string, error) {
		var rows []persistence.Memory
		if err := db.Where("agent_id = ? AND target = ?", agentID, target).
			Order("created_at asc").Find(&rows).Error; err != nil {
			return "", errcode.New(errcode.AgentInternal, http.StatusInternalServerError,
				fmt.Sprintf("failed to query %s memories for snapshot", target), err)
		}

		parts := make([]string, 0, len(rows))
		for _, r := range rows {
			parts = append(parts, r.Content)
		}
		body := strings.Join(parts, domain.MemorySeparator)

		charCount := utf8.RuneCountInString(body)
		pct := 0
		if limit > 0 {
			pct = charCount * 100 / limit
		}

		return fmt.Sprintf("%s [%d%% \u2014 %d/%d chars]\n===\n%s",
			header, pct, charCount, limit, body), nil
	}

	memoryContent, err := buildSection(
		domain.MemoryTargetMemory,
		"MEMORY (your personal notes)",
		domain.MemoryCharLimitMemory,
	)
	if err != nil {
		return nil, err
	}

	userContent, err := buildSection(
		domain.MemoryTargetUser,
		"USER PROFILE (who the user is)",
		domain.MemoryCharLimitUser,
	)
	if err != nil {
		return nil, err
	}

	snapshot := &domain.MemorySnapshot{
		AgentID:       agentID,
		MemoryContent: memoryContent,
		UserContent:   userContent,
		CapturedAt:    time.Now(),
	}
	if persona, personaErr := s.GetPersona(ctx, agentID); personaErr == nil && persona != nil {
		snapshot.PersonaContent = persona.Narrative
	}

	logger.Infof(ctx, "memory snapshot built for agent %s", agentID)
	return snapshot, nil
}

// ---------------------------------------------------------------------------
// Memory Snapshot & Rollback — "dumbed-down agent" recovery path
// ---------------------------------------------------------------------------

// takeSnapshotQuiet is a fire-and-forget wrapper around TakeSnapshot.
// Errors are logged but never propagated so that the parent mutation is
// never failed by a snapshot failure.
func (s *MemoryService) takeSnapshotQuiet(ctx context.Context, agentID, trigger string, turnID *string) {
	if err := s.TakeSnapshot(ctx, agentID, trigger, turnID); err != nil {
		logger.Warnf(ctx, "memory snapshot failed (non-fatal): agent=%s trigger=%s err=%v",
			agentID, trigger, err)
	}
}

// TakeSnapshot records a point-in-time snapshot of all memories for the given agent.
// Called automatically before memory mutations.
func (s *MemoryService) TakeSnapshot(ctx context.Context, agentID, trigger string, turnID *string) error {
	db, err := s.getDB(ctx)
	if err != nil {
		return err
	}
	return takeMemorySnapshot(db.WithContext(ctx), agentID, trigger, turnID)
}

func takeMemorySnapshot(db *gorm.DB, agentID, trigger string, turnID *string) error {
	// Query all current memories.
	var memories []persistence.Memory
	if err := db.Where("agent_id = ?", agentID).Find(&memories).Error; err != nil {
		return fmt.Errorf("failed to query memories for snapshot: %w", err)
	}

	// Serialize to JSON.
	content, err := json.Marshal(memories)
	if err != nil {
		return fmt.Errorf("failed to marshal memories for snapshot: %w", err)
	}

	snapshot := persistence.MemorySnapshot{
		ID:        generateID("snap"),
		AgentID:   agentID,
		TurnID:    turnID,
		Trigger:   trigger,
		Content:   string(content),
		CreatedAt: time.Now(),
	}

	return db.Create(&snapshot).Error
}

// Controlled mutations require their recoverable snapshot in the same
// transaction. Existing internal callers retain non-fatal snapshot failure.
func (s *MemoryService) takeMutationSnapshot(ctx context.Context, tx *gorm.DB, agentID, trigger string, mutation *memoryToolMutation) error {
	if mutation != nil {
		return takeMemorySnapshot(tx, agentID, trigger, nil)
	}
	if err := tx.SavePoint("memory_snapshot").Error; err != nil {
		return err
	}
	if err := takeMemorySnapshot(tx, agentID, trigger, nil); err != nil {
		if rollbackErr := tx.RollbackTo("memory_snapshot").Error; rollbackErr != nil {
			return rollbackErr
		}
		logger.Warnf(ctx, "memory snapshot failed (non-fatal): agent=%s trigger=%s err=%v", agentID, trigger, err)
	}
	return tx.Exec("RELEASE SAVEPOINT memory_snapshot").Error
}

// Production Memory mutations serialize against the original Agent row,
// including internal Review tools and manual rollback. SQLite tests obtain
// serialization from their write transaction; no substitute lock store exists.
func lockMemoryAgent(tx *gorm.DB, agentID string) error {
	if tx.Dialector.Name() != "postgres" {
		return nil
	}
	var agent persistence.Agent
	return tx.Clauses(clause.Locking{Strength: "UPDATE"}).
		Select("id").Where("id = ?", agentID).First(&agent).Error
}

func validateMemoryBudget(db *gorm.DB, agentID, target, excludeID, content string, status domain.MemoryStatus) error {
	if status != domain.MemoryStatusConfirmed {
		return nil
	}
	var live []persistence.Memory
	if err := db.Where("agent_id = ? AND target = ? AND status = ? AND id <> ?",
		agentID, target, string(domain.MemoryStatusConfirmed), excludeID).Find(&live).Error; err != nil {
		return err
	}
	separator := 0
	if len(live) > 0 {
		separator = utf8.RuneCountInString(domain.MemorySeparator)
	}
	if currentUsage(live)+separator+utf8.RuneCountInString(content) > charLimitForTarget(target) {
		return errcode.New(errcode.AgentInvalidRequest, http.StatusBadRequest,
			fmt.Sprintf("char limit exceeded for target %q", target), nil)
	}
	return nil
}

// ListSnapshots returns snapshot history for an agent, newest first.
func (s *MemoryService) ListSnapshots(ctx context.Context, agentID string, limit, offset int) ([]persistence.MemorySnapshot, int64, error) {
	db, err := s.getDB(ctx)
	if err != nil {
		return nil, 0, err
	}

	var total int64
	db.Model(&persistence.MemorySnapshot{}).Where("agent_id = ?", agentID).Count(&total)

	var snapshots []persistence.MemorySnapshot
	err = db.Where("agent_id = ?", agentID).
		Order("created_at DESC").
		Limit(limit).Offset(offset).
		Find(&snapshots).Error

	return snapshots, total, err
}

// RollbackToSnapshot restores all memories to the state captured in the given snapshot.
// Takes a new "rollback" snapshot before restoring, so the rollback itself is reversible.
func (s *MemoryService) RollbackToSnapshot(ctx context.Context, agentID, snapshotID string) error {
	restoredCount := 0
	_, err := s.writeMemory(ctx, nil, false, func(db *gorm.DB) (*domain.MemoryItem, error) {
		if err := lockMemoryAgent(db, agentID); err != nil {
			return nil, err
		}
		// Load the target snapshot.
		var snapshot persistence.MemorySnapshot
		if err := db.Where("id = ? AND agent_id = ?", snapshotID, agentID).First(&snapshot).Error; err != nil {
			return nil, errcode.New(errcode.AgentNotFound, http.StatusNotFound,
				fmt.Sprintf("snapshot %s not found for agent %s", snapshotID, agentID), err)
		}

		// Deserialize the target snapshot.
		var targetMemories []persistence.Memory
		if err := json.Unmarshal([]byte(snapshot.Content), &targetMemories); err != nil {
			return nil, errcode.New(errcode.AgentInternal, http.StatusInternalServerError,
				"invalid snapshot content", err)
		}
		for _, row := range targetMemories {
			if row.AgentID != agentID || row.ID == "" {
				return nil, capabilityInvalid("snapshot does not contain the original Agent's memories")
			}
		}
		if err := s.takeMutationSnapshot(ctx, db, agentID, "rollback", nil); err != nil {
			return nil, err
		}

		// Delete all current memories for this agent.
		if err := db.Where("agent_id = ?", agentID).Delete(&persistence.Memory{}).Error; err != nil {
			return nil, errcode.New(errcode.AgentInternal, http.StatusInternalServerError,
				"failed to clear memories during rollback", err)
		}

		// Re-insert the snapshot memories.
		now := time.Now()
		for i := range targetMemories {
			targetMemories[i].UpdatedAt = now
			if err := db.Create(&targetMemories[i]).Error; err != nil {
				return nil, errcode.New(errcode.AgentInternal, http.StatusInternalServerError,
					"failed to restore original snapshot memory", err)
			}
			restoredCount++
		}
		return &domain.MemoryItem{AgentID: agentID}, nil
	})
	if err != nil {
		return err
	}

	logger.Infof(ctx, "memory rollback completed: agent=%s snapshot=%s restored=%d memories",
		agentID, snapshotID, restoredCount)

	return nil
}

// DeleteMemoryByID allows manual deletion of a specific memory item (admin override).
// Takes a snapshot before deletion so the action is reversible.
func (s *MemoryService) DeleteMemoryByID(ctx context.Context, agentID, memoryID string) error {
	return s.deleteMemoryByID(ctx, agentID, memoryID, nil)
}

func (s *MemoryService) deleteMemoryByID(ctx context.Context, agentID, memoryID string, mutation *memoryToolMutation) error {
	item, err := s.writeMemory(ctx, mutation, true, func(db *gorm.DB) (*domain.MemoryItem, error) {
		if err := lockMemoryAgent(db, agentID); err != nil {
			return nil, err
		}
		var row persistence.Memory
		if err := db.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("id = ? AND agent_id = ?", memoryID, agentID).First(&row).Error; err != nil {
			return nil, errcode.New(errcode.AgentNotFound, http.StatusNotFound,
				fmt.Sprintf("memory not found: %s", memoryID), err)
		}
		if err := mutation.observed(&row); err != nil {
			return nil, err
		}
		// LLM management does not inherit the HTTP admin's frozen override.
		if mutation != nil && row.IsFrozen {
			return nil, capabilityInvalid("a frozen Memory cannot be deleted; unfreeze it with explicit approval first")
		}
		if err := s.takeMutationSnapshot(ctx, db, agentID, "manual_delete", mutation); err != nil {
			return nil, err
		}
		if err := db.Delete(&row).Error; err != nil {
			return nil, err
		}
		out := memoryRowToDomain(row)
		return &out, nil
	})
	if err != nil || item == nil {
		return err
	}
	logger.Infof(ctx, "memory deleted: agent=%s memory=%s", agentID, memoryID)
	s.notifyProvider(ctx, domain.MemoryWriteEvent{
		Action: domain.MemoryActionRemove, Target: item.Target, OldText: item.Content,
	})
	s.recordGrowthEvent(ctx, agentID, EventMemoryRemoved, item.Target, memoryID)
	s.emitMemoryEvent(ctx, domain.MemoryEvent{
		Type:     domain.MemoryEventDeletion,
		MemoryID: memoryID,
		AgentID:  agentID,
		Layer:    item.Layer,
		Detail:   `{"action":"manual_delete"}`,
	})
	return nil
}

// ReviewMemory applies a human lifecycle decision to a memory candidate.
// Only transitions to confirmed or rejected are accepted; a confirmed entry
// becomes retrievable by future Turns, a rejected entry never is. Rejecting a
// frozen entry is refused (frozen memories are protected from non-admin loss).
func (s *MemoryService) ReviewMemory(ctx context.Context, agentID, memoryID string, target domain.MemoryStatus) (*domain.MemoryItem, error) {
	return s.reviewMemory(ctx, agentID, memoryID, target, nil)
}

func (s *MemoryService) reviewMemory(ctx context.Context, agentID, memoryID string, target domain.MemoryStatus, mutation *memoryToolMutation) (*domain.MemoryItem, error) {
	changed := false
	item, err := s.writeMemory(ctx, mutation, false, func(db *gorm.DB) (*domain.MemoryItem, error) {
		if err := lockMemoryAgent(db, agentID); err != nil {
			return nil, err
		}
		if target != domain.MemoryStatusConfirmed && target != domain.MemoryStatusRejected {
			return nil, errcode.New(errcode.AgentInvalidRequest, http.StatusBadRequest,
				"review status must be confirmed or rejected", nil)
		}
		var row persistence.Memory
		if err := db.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("id = ? AND agent_id = ?", memoryID, agentID).First(&row).Error; err != nil {
			return nil, errcode.New(errcode.AgentNotFound, http.StatusNotFound,
				fmt.Sprintf("memory not found: %s", memoryID), err)
		}
		if err := mutation.observed(&row); err != nil {
			return nil, err
		}
		if target == domain.MemoryStatusRejected && row.IsFrozen {
			return nil, errcode.New(errcode.AgentInvalidRequest, http.StatusForbidden,
				"a frozen memory cannot be rejected; unfreeze it first", nil)
		}
		if domain.NormalizeMemoryStatus(row.Status) == target {
			out := memoryRowToDomain(row)
			return &out, nil
		}
		if err := validateMemoryBudget(db, agentID, row.Target, row.ID, row.Content, target); err != nil {
			return nil, err
		}
		if mutation != nil {
			if err := s.takeMutationSnapshot(ctx, db, agentID, "mutation", mutation); err != nil {
				return nil, err
			}
		}

		if err := db.Model(&persistence.Memory{}).
			Where("id = ? AND agent_id = ?", memoryID, agentID).
			UpdateColumns(map[string]interface{}{"status": string(target), "updated_at": time.Now()}).Error; err != nil {
			return nil, errcode.New(errcode.AgentInternal, http.StatusInternalServerError,
				"failed to review memory", err)
		}
		changed = true
		return getMemoryWithDB(db, agentID, memoryID)
	})
	if err != nil || item == nil || !changed {
		return item, err
	}
	eventType := domain.MemoryEventCandidateConfirmed
	if target == domain.MemoryStatusRejected {
		eventType = domain.MemoryEventCandidateRejected
	}
	logger.Infof(ctx, "memory %s: agent=%s memory=%s", string(target), agentID, memoryID)
	s.emitMemoryEvent(ctx, domain.MemoryEvent{
		Type:     eventType,
		MemoryID: memoryID,
		AgentID:  agentID,
		Layer:    item.Layer,
		Detail:   fmt.Sprintf(`{"status":%q}`, string(target)),
	})

	return item, nil
}

// FreezeMemory marks a specific memory as frozen (cannot be modified/deleted
// by the LLM). Only admin actions can unfreeze it.
func (s *MemoryService) FreezeMemory(ctx context.Context, agentID, memoryID string, frozen bool) error {
	return s.freezeMemory(ctx, agentID, memoryID, frozen, nil)
}

func (s *MemoryService) freezeMemory(ctx context.Context, agentID, memoryID string, frozen bool, mutation *memoryToolMutation) error {
	item, err := s.writeMemory(ctx, mutation, false, func(db *gorm.DB) (*domain.MemoryItem, error) {
		if err := lockMemoryAgent(db, agentID); err != nil {
			return nil, err
		}
		var row persistence.Memory
		if err := db.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("id = ? AND agent_id = ?", memoryID, agentID).First(&row).Error; err != nil {
			return nil, errcode.New(errcode.AgentNotFound, http.StatusNotFound,
				fmt.Sprintf("memory not found: %s", memoryID), err)
		}
		if err := mutation.observed(&row); err != nil {
			return nil, err
		}
		if row.IsFrozen == frozen {
			out := memoryRowToDomain(row)
			return &out, nil
		}
		if mutation != nil {
			if err := s.takeMutationSnapshot(ctx, db, agentID, "mutation", mutation); err != nil {
				return nil, err
			}
		}
		if err := db.Model(&row).UpdateColumns(map[string]interface{}{
			"is_frozen": frozen, "updated_at": time.Now(),
		}).Error; err != nil {
			return nil, err
		}
		return getMemoryWithDB(db, agentID, memoryID)
	})
	if err != nil || item == nil {
		return err
	}
	action := "frozen"
	if !frozen {
		action = "unfrozen"
	}
	logger.Infof(ctx, "memory %s: agent=%s memory=%s", action, agentID, memoryID)

	return nil
}
