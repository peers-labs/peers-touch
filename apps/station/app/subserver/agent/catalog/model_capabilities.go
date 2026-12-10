package catalog

import (
	"strings"
)

// Model capability identifiers use the same vocabulary as the runtime
// capability authority (see service.normalizeRuntimeCapabilityID). Keeping the
// canonical strings here lets the bundled snapshot be the single replacement
// for the stale per-model `capabilities:` lists embedded in providers.default.yaml.
const (
	CapTextInput      = "text-input"
	CapImageInput     = "image-input"
	CapFileInput      = "file-input"
	CapAudioInput     = "audio-input"
	CapTextOutput     = "text-output"
	CapImageOutput    = "image-output"
	CapStructuredOut  = "structured-output"
	CapStreaming      = "streaming"
	CapReasoning      = "reasoning"
	CapPromptCache    = "prompt-cache"
	CapExternalResume = "external-resume"
	CapNativeTools    = "native-tools"
	CapParallelTools  = "parallel-tools"
)

// modelCapabilityRule is one normalized entry in the bundled capability
// snapshot. Matching is against the lower-cased concatenation of model id and
// display name so Ark endpoint ids such as `ep-20260623145021-n4xdm` still
// resolve through their human-readable family name ("Doubao Seed 2.1 Pro").
type modelCapabilityRule struct {
	// provider matches CatalogProvider.ID exactly when non-empty.
	provider string
	// any match token (substring, case-insensitive) selects the rule. An empty
	// match list denotes the provider default.
	match []string
	// caps is the authoritative canonical capability set for the match.
	caps []string
}

var (
	textChatCaps = []string{
		CapTextInput, CapTextOutput, CapStreaming, CapStructuredOut, CapNativeTools,
	}
	multimodalChatCaps = []string{
		CapTextInput, CapImageInput, CapFileInput, CapTextOutput,
		CapStreaming, CapStructuredOut, CapNativeTools, CapParallelTools,
	}
	reasoningCaps = []string{CapReasoning}
)

// bundledModelCapabilities is the Phase-1 bundled snapshot. It is intentionally
// small and explicit: known model families get verified modalities, while
// unknown models fall back to the optimistic policy in the service layer
// (real provider API is the final arbiter). The future signed remote catalog
// (models.dev-derived / x-config distribution) replaces this table without
// changing the resolver contract.
var bundledModelCapabilities = []modelCapabilityRule{
	// ByteDance Ark / Volcengine Doubao.
	{provider: "ark", match: []string{"seed 2.1", "seed-2.1", "doubao-seed-2-1", "seed 2.0", "seed-2-0", "doubao-seed-2"}, caps: append(append([]string{}, multimodalChatCaps...), CapReasoning, CapParallelTools)},
	{provider: "ark", match: []string{"doubao-seed-translation", "translation"}, caps: []string{CapTextInput, CapTextOutput, CapStreaming}},
	{provider: "ark", match: []string{"doubao-pro"}, caps: append(append([]string{}, textChatCaps...), CapParallelTools)},
	{provider: "ark", match: nil, caps: append(append([]string{}, textChatCaps...), CapReasoning, CapParallelTools)},

	// OpenAI.
	{provider: "openai", match: []string{"gpt-4o", "gpt-5", "o1", "o3", "o4"}, caps: append(append([]string{}, multimodalChatCaps...), CapReasoning, CapPromptCache)},
	{provider: "openai", match: nil, caps: append(append([]string{}, textChatCaps...), CapPromptCache)},

	// Anthropic Claude (all current chat families accept images).
	{provider: "anthropic", match: nil, caps: append(append([]string{}, multimodalChatCaps...), CapReasoning, CapPromptCache)},

	// Google Gemini.
	{provider: "google", match: []string{"gemini"}, caps: append(append([]string{}, multimodalChatCaps...), CapReasoning)},

	// DeepSeek chat models are text-only (vision ships in separate VL models).
	{provider: "deepseek", match: nil, caps: append(append([]string{}, textChatCaps...), CapReasoning)},

	// OpenRouter routed models inherit the concrete model family; the built-in
	// entry here is GPT-4o-mini.
	{provider: "openrouter", match: []string{"gpt-4o"}, caps: append(append([]string{}, multimodalChatCaps...), CapPromptCache)},
	{provider: "openrouter", match: nil, caps: append(append([]string{}, textChatCaps...), CapParallelTools)},

	// Text-only third-party chat families in the default catalog.
	{provider: "mistral", match: nil, caps: append(append([]string{}, textChatCaps...), CapParallelTools)},
	{provider: "groq", match: nil, caps: append(append([]string{}, textChatCaps...), CapParallelTools)},
	{provider: "together", match: nil, caps: append(append([]string{}, textChatCaps...), CapParallelTools)},
	{provider: "cohere", match: nil, caps: []string{CapTextInput, CapTextOutput, CapStreaming, CapNativeTools}},

	// Station-managed external CLI runtimes.
	{provider: "external-agent", match: nil, caps: []string{CapTextInput, CapTextOutput, CapStreaming, CapExternalResume}},
	{provider: "codex-cli", match: nil, caps: []string{CapTextInput, CapTextOutput, CapStreaming, CapNativeTools, CapExternalResume}},
}

// NormalizeModelIdentity lower-cases and collapses separators so matching is
// robust to `Doubao Seed 2.1 Pro`, `doubao-seed-2-1-pro`, and endpoint ids.
func NormalizeModelIdentity(id, displayName string) string {
	s := strings.ToLower(strings.TrimSpace(id + " " + displayName))
	replacer := strings.NewReplacer("_", "-", " ", "-", ".", "-")
	return replacer.Replace(s)
}

// ResolveBundledCapabilities returns the canonical capability set for a known
// built-in model, or nil when the model is not present in the snapshot. The
// caller applies the optimistic default for nil.
func ResolveBundledCapabilities(providerID, modelID, displayName string) []string {
	identity := NormalizeModelIdentity(modelID, displayName)
	providerID = strings.ToLower(strings.TrimSpace(providerID))

	var providerDefault []string
	var specific []string
	specificScore := 0

	for _, rule := range bundledModelCapabilities {
		if rule.provider != providerID {
			continue
		}
		if len(rule.match) == 0 {
			providerDefault = append([]string(nil), rule.caps...)
			continue
		}
		matched := false
		score := 0
		for _, token := range rule.match {
			t := strings.ToLower(strings.TrimSpace(token))
			if t == "" {
				continue
			}
			if strings.Contains(identity, strings.ReplaceAll(t, " ", "-")) ||
				strings.Contains(identity, t) {
				matched = true
				score += len(t)
			}
		}
		// Prefer the longest/most specific match within a provider.
		if matched && score > specificScore {
			specific = append([]string(nil), rule.caps...)
			specificScore = score
		}
	}
	if specific != nil {
		return specific
	}
	return providerDefault
}
