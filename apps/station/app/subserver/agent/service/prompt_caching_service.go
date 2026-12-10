// prompt_caching_service.go — Prompt caching service for Anthropic's system_and_3 strategy.
// Created: 2026-04-11 — Initial implementation of the system_and_3 caching strategy
// that inserts 4 cache_control breakpoints (system prompt + last 3 messages)
// into Anthropic API requests to maximize prompt cache hits.
package service

import (
	"context"
	"strings"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/frame/core/logger"
)

// ---------------------------------------------------------------------------
// Types — Anthropic cache-control wire format
// ---------------------------------------------------------------------------

// CacheControl represents the Anthropic cache marker applied at breakpoints.
type CacheControl struct {
	Type string `json:"type"`
}

// ContentBlock is the structured content format required by Anthropic when
// cache_control markers are present. Plain string content must be promoted
// to this block format.
type ContentBlock struct {
	Type         string        `json:"type"`
	Text         string        `json:"text"`
	CacheControl *CacheControl `json:"cache_control,omitempty"`
}

// PromptCachingResult holds the transformed system content and messages
// after breakpoint injection.
type PromptCachingResult struct {
	SystemContent   []ContentBlock
	Messages        []map[string]any
	BreakpointCount int
}

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

// PromptCachingService applies the system_and_3 caching strategy for
// Anthropic providers. Four ephemeral cache_control breakpoints are placed:
//
//	BP-1  system prompt (full text)
//	BP-2  3rd-to-last non-system message
//	BP-3  2nd-to-last non-system message
//	BP-4  last non-system message
type PromptCachingService struct{}

func NewPromptCachingService() *PromptCachingService {
	return &PromptCachingService{}
}

// Apply is the main entry point. It transforms the system prompt and message
// slice into Anthropic-compatible structures with cache_control breakpoints.
// Returns nil when the provider is not Anthropic (caching is a no-op).
func (s *PromptCachingService) Apply(
	ctx context.Context,
	systemPrompt string,
	messages []domain.Message,
	providerType string,
) (*PromptCachingResult, error) {

	if !s.isAnthropicProvider(providerType) {
		logger.Infof(ctx, "prompt caching: skipped, provider %q is not anthropic", providerType)
		return nil, nil
	}

	cachedMessages, err := toAnthropicMessages(messages)
	if err != nil {
		return nil, err
	}
	breakpoints := 0
	marker := &CacheControl{Type: "ephemeral"}

	// BP-1 — Cache the full system prompt.
	var systemBlocks []ContentBlock
	if strings.TrimSpace(systemPrompt) != "" {
		systemBlocks = []ContentBlock{{Type: "text", Text: systemPrompt, CacheControl: marker}}
		breakpoints++
	}
	// Annotate the canonical native blocks; never reconstruct tool history.
	start := len(cachedMessages) - 3
	if start < 0 {
		start = 0
	}
	for _, message := range cachedMessages[start:] {
		blocks := message["content"].([]any)
		blocks[len(blocks)-1].(map[string]any)["cache_control"] = marker
		breakpoints++
	}

	logger.Infof(ctx, "prompt caching: applied system_and_3 strategy, breakpoints=%d messages=%d non_system=%d",
		breakpoints, len(messages), len(cachedMessages))

	return &PromptCachingResult{
		SystemContent:   systemBlocks,
		Messages:        cachedMessages,
		BreakpointCount: breakpoints,
	}, nil
}

// isAnthropicProvider performs a case-insensitive check for the "anthropic" provider type.
func (s *PromptCachingService) isAnthropicProvider(providerType string) bool {
	return strings.EqualFold(providerType, "anthropic")
}
