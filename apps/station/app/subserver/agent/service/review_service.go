// Changelog:
// 2026-04-11 — Growth Metrics Integration: injected GrowthMetricsService dependency,
//   emit RecordEvent on review triggered, completed, and failed.
// 2026-04-11 — Initial implementation of ReviewService: background review agent
//   that runs asynchronously after turn completion. Checks nudge counters
//   (memory / skill), spawns a background goroutine, executes an LLM review
//   call with restricted tools (memory + skill_manage only), and persists
//   ReviewResult to agent_reviews table.

package service

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"slices"
	"sort"
	"time"

	"gorm.io/gorm"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/errcode"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	agentmodel "github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/frame/core/logger"
	"github.com/peers-labs/peers-touch/station/frame/core/store"
	"google.golang.org/protobuf/proto"
)

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const (
	// reviewMaxIterations is the upper bound on tool-call rounds the review
	// agent is allowed to execute. Keeps background cost bounded.
	reviewMaxIterations = 8

	// reviewTimeout is the hard deadline for the entire background review
	// goroutine, covering credential lease + LLM call + tool dispatch loops.
	reviewTimeout = 120 * time.Second
)

// ---------------------------------------------------------------------------
// Review prompts — extracted from hermes review agent spec
// ---------------------------------------------------------------------------

const memoryReviewPrompt = `Review the conversation above. Has the user revealed things about themselves ` +
	`— name, preferences, workflows, environment, facts about their life or work — that are worth ` +
	`remembering? Also consider: Has the assistant learned anything important that should be retained ` +
	`across sessions — approaches that worked, mistakes to avoid, project-specific context? ` +
	`Use the memory tool to save the important points.`

const skillReviewPrompt = `Review the conversation above. Was a non-trivial approach used that could be ` +
	`generalized into a reusable skill? Look for: multi-step procedures, specific tool configurations, ` +
	`workarounds, debugging techniques. If you find something worth saving as a skill, use ` +
	`skill_manage(action='create') to save it. If an existing skill was used but had issues, use ` +
	`skill_manage(action='patch') to fix it.`

const combinedReviewPrompt = memoryReviewPrompt + "\n\n" + skillReviewPrompt

// reviewIdentity is the system prompt identity injected for the review agent.
const reviewIdentity = "You are a review agent. Your only job is to analyze the conversation " +
	"and extract valuable information using the tools provided."

// reviewAllowedTools is the restricted set of tools the review agent may invoke.
var reviewAllowedTools = map[string]bool{
	"memory":       true,
	"skill_manage": true,
}

// ---------------------------------------------------------------------------
// ReviewService
// ---------------------------------------------------------------------------

// ReviewService handles background review after turn completion. It checks
// nudge counters, spawns a background goroutine, executes an LLM review call
// with restricted tools (memory + skill_manage only), and persists ReviewResult
// to the agent_reviews table.
type ReviewService struct {
	credentialPool  *CredentialPoolService
	errorClassifier *ErrorClassifierService
	providerService *ProviderService
	memoryService   *MemoryService
	skillService    *SkillService
	toolRegistry    *ToolRegistryService
	growthMetrics   *GrowthMetricsService
	externalRuntime *ExternalRuntimeService
	// reserveAuxiliary charges the shared per-turn budget before each HTTP
	// model dispatch or once before an entire native CLI Review task.
	// Wired after TurnService construction;
	// nil keeps review running in tests without a persistence layer.
	reserveAuxiliary func(ctx context.Context, turnID string) error
}

func (s *ReviewService) SetExternalRuntimeService(runtime *ExternalRuntimeService) {
	s.externalRuntime = runtime
}

// SetAuxiliaryDispatchReserver wires the per-turn auxiliary provider
// budget reservation used before each HTTP dispatch or native CLI Review task.
func (s *ReviewService) SetAuxiliaryDispatchReserver(
	reserver func(ctx context.Context, turnID string) error,
) {
	s.reserveAuxiliary = reserver
}

// NewReviewService creates a ReviewService with all required domain
// service dependencies injected.
func NewReviewService(
	credentialPool *CredentialPoolService,
	errorClassifier *ErrorClassifierService,
	providerService *ProviderService,
	memoryService *MemoryService,
	skillService *SkillService,
	toolRegistry *ToolRegistryService,
	growthMetrics *GrowthMetricsService,
) *ReviewService {
	return &ReviewService{
		credentialPool:  credentialPool,
		errorClassifier: errorClassifier,
		providerService: providerService,
		memoryService:   memoryService,
		skillService:    skillService,
		toolRegistry:    toolRegistry,
		growthMetrics:   growthMetrics,
	}
}

// ---------------------------------------------------------------------------
// CheckAndTriggerReview — public entry point (fire-and-forget)
// ---------------------------------------------------------------------------

// CheckAndTriggerReview inspects the nudge state and, if either counter has
// tripped its threshold, spawns a background goroutine to run the review
// agent. The method is fire-and-forget: all errors are logged internally and
// never surface to the caller.
//
// Parameters:
//   - ctx: caller context (used only for logging before the goroutine starts)
//   - nudgeState: current nudge counters
//   - turnID, conversationID, agentID: identifiers for tracing and persistence
//   - provider, model: LLM configuration for the review call
//   - messages: conversation history (deep-copied before entering goroutine)
//   - isDelegationChild: if true the review is skipped entirely because child
//     agents must not trigger independent reviews
func (s *ReviewService) CheckAndTriggerReview(
	ctx context.Context,
	nudgeState *domain.NudgeState,
	turnID, conversationID, agentID, actorPTID string,
	provider, model string,
	messages []domain.Message,
	isDelegationChild bool,
	selection ...*agentmodel.RuntimeSnapshot,
) {
	// Child agents never trigger review.
	if isDelegationChild {
		return
	}

	if nudgeState == nil {
		return
	}

	// Determine which reviews to trigger.
	triggerMemory := nudgeState.ShouldTriggerMemoryReview()
	triggerSkill := nudgeState.ShouldTriggerSkillReview()

	if !triggerMemory && !triggerSkill {
		return
	}

	// Resolve review type.
	reviewType := s.resolveReviewType(triggerMemory, triggerSkill)

	logger.Infof(ctx, "review triggered: turn_id=%s type=%s memory=%v skill=%v",
		turnID, reviewType, triggerMemory, triggerSkill)

	if s.growthMetrics != nil {
		s.growthMetrics.RecordEvent(ctx, agentID, EventReviewTriggered, CategoryReview, turnID, string(reviewType), "success")
	}

	// Deep copy messages before entering the goroutine to prevent data races
	// with the caller's slice.
	msgCopy := deepCopyMessages(messages)
	var pinned *agentmodel.RuntimeSnapshot
	if len(selection) > 0 && selection[0] != nil {
		pinned = proto.Clone(selection[0]).(*agentmodel.RuntimeSnapshot)
	}

	// Fire background goroutine — completely detached from the caller's ctx.
	go s.runReview(
		turnID, conversationID, agentID, actorPTID,
		provider, model,
		reviewType,
		msgCopy,
		nudgeState,
		triggerMemory, triggerSkill,
		pinned,
	)
}

// ---------------------------------------------------------------------------
// runReview — background goroutine body
// ---------------------------------------------------------------------------

// runReview executes the full review pipeline inside a detached goroutine:
//
//  1. Create a scoped context with timeout
//  2. Lease a credential
//  3. Build the review LLM request
//  4. Call the provider
//  5. Dispatch native tool calls (loop up to reviewMaxIterations)
//  6. Persist the ReviewResult record
//  7. Reset nudge counters
func (s *ReviewService) runReview(
	turnID, conversationID, agentID, actorPTID string,
	provider, model string,
	reviewType domain.ReviewType,
	messages []domain.Message,
	nudgeState *domain.NudgeState,
	resetMemory, resetSkill bool,
	selection ...*agentmodel.RuntimeSnapshot,
) {
	// Background context — not tied to any HTTP request.
	ctx, cancel := context.WithTimeout(context.Background(), reviewTimeout)
	defer cancel()

	triggeredAt := time.Now()
	reviewID := generateID("review")
	var actionsTaken []string
	var errorReason string
	var retryAttempted bool
	var usedCredentialID string

	logger.Infof(ctx, "review goroutine started: turn_id=%s type=%s", turnID, reviewType)

	var pinned *agentmodel.RuntimeSnapshot
	if len(selection) > 0 {
		pinned = selection[0]
	}
	// A frozen CLI choice cannot turn into a different model call after
	// configuration deletion or grant withdrawal. Legacy scheduled reviews
	// without an attempt snapshot must also refuse a CLI rather than guess.
	if pinned.GetProviderRuntimeKind() == providerRuntimeCLI {
		s.runCLIReview(ctx, reviewID, turnID, conversationID, agentID, actorPTID,
			reviewType, messages, pinned, nudgeState, resetMemory, resetSkill, triggeredAt)
		return
	}
	if s.providerService != nil && s.providerService.admissionResolver != nil {
		record, err := s.providerService.admissionResolver.providers.ResolveForActor(ctx, actorPTID, provider, model)
		if err == nil && record.RuntimeKind == providerRuntimeCLI {
			errorReason = "CLI review requires the original Turn frozen executor identity"
			s.persistReview(ctx, reviewID, turnID, conversationID, agentID, reviewType,
				nil, errorReason, false, "", triggeredAt)
			return
		}
	}

	// --- Step 1: Lease credential ----------------------------------------
	credential, leaseErr := s.credentialPool.Lease(ctx, actorPTID, provider, model, domain.RotationRoundRobin)
	if leaseErr != nil {
		errorReason = fmt.Sprintf("credential lease failed: %v", leaseErr)
		logger.Warnf(ctx, "review aborted (credential): turn_id=%s err=%v", turnID, leaseErr)
		s.persistReview(ctx, reviewID, turnID, conversationID, agentID, reviewType,
			actionsTaken, errorReason, retryAttempted, usedCredentialID, triggeredAt)
		return
	}
	usedCredentialID = credential.CredentialID

	// --- Step 2: Build review request ------------------------------------
	reviewPrompt := s.selectPrompt(reviewType)

	// The review request comprises:
	//   system = reviewIdentity
	//   messages = conversation history + a final user message containing the review prompt
	reviewMessages := append(messages, domain.Message{
		MessageID:      generateID("review_prompt"),
		ConversationID: conversationID,
		TurnID:         turnID,
		Role:           domain.MessageRoleUser,
		Content:        reviewPrompt,
		CreatedAt:      time.Now(),
		UpdatedAt:      time.Now(),
	})

	// --- Step 3: Provider call with single retry on retryable errors -----
	assistantResponse, callErr := s.callProvider(ctx, actorPTID, turnID, credential.CredentialID, model, provider, reviewMessages)
	if callErr != nil {
		classified := s.errorClassifier.Classify(callErr, provider, model, 0, 0)
		if classified.Reason == domain.FailoverReasonRateLimit {
			// A background review cannot invalidate a valid credential for
			// endpoint/account throttling or immediately spend another request.
			// The foreground Turn owner retains its typed retry-after policy.
			errorReason = fmt.Sprintf("review LLM rate limited: %v", callErr)
			logger.Warnf(ctx, "review deferred by provider rate limit: turn_id=%s", turnID)
			_ = s.credentialPool.Release(ctx, credential.CredentialID)
			s.persistReview(ctx, reviewID, turnID, conversationID, agentID, reviewType,
				actionsTaken, errorReason, false, usedCredentialID, triggeredAt)
			return
		}

		if classified.Retryable || classified.ShouldRotateCredential {
			retryAttempted = true
			logger.Warnf(ctx, "review LLM call failed (retrying): turn_id=%s reason=%s",
				turnID, classified.Reason.String())

			// Rotate credential if advised.
			if classified.ShouldRotateCredential {
				if classified.Reason == domain.FailoverReasonAuth || classified.Reason == domain.FailoverReasonBilling {
					_ = s.credentialPool.MarkExhausted(ctx, credential.CredentialID, classified.HTTPStatus)
				} else {
					_ = s.credentialPool.MarkError(ctx, credential.CredentialID)
				}

				retryCred, retryLeaseErr := s.credentialPool.Lease(ctx, actorPTID, provider, model, domain.RotationRoundRobin)
				if retryLeaseErr != nil {
					errorReason = fmt.Sprintf("retry credential lease failed: %v", retryLeaseErr)
					logger.Warnf(ctx, "review retry aborted (credential): turn_id=%s err=%v", turnID, retryLeaseErr)
					s.persistReview(ctx, reviewID, turnID, conversationID, agentID, reviewType,
						actionsTaken, errorReason, retryAttempted, usedCredentialID, triggeredAt)
					return
				}
				usedCredentialID = retryCred.CredentialID
				credential = retryCred
			}

			// Retry the LLM call once.
			assistantResponse, callErr = s.callProvider(ctx, actorPTID, turnID, credential.CredentialID, model, provider, reviewMessages)
		}

		if callErr != nil {
			errorReason = fmt.Sprintf("review LLM call failed: %v", callErr)
			logger.Warnf(ctx, "review LLM call exhausted: turn_id=%s err=%v", turnID, callErr)
			_ = s.credentialPool.Release(ctx, credential.CredentialID)
			s.persistReview(ctx, reviewID, turnID, conversationID, agentID, reviewType,
				actionsTaken, errorReason, retryAttempted, usedCredentialID, triggeredAt)
			return
		}
	}

	_ = s.credentialPool.Release(ctx, credential.CredentialID)

	// --- Step 4: Tool call iteration loop --------------------------------
	meta := &domain.ToolCallMeta{
		ActorID:        actorPTID,
		AgentID:        agentID,
		ConversationID: conversationID,
		TurnID:         turnID,
	}
	seenCalls := make(map[string]bool)

	for iteration := 0; iteration < reviewMaxIterations; iteration++ {
		toolCalls := assistantResponse.ToolCalls
		if len(toolCalls) == 0 {
			break
		}

		// Validate the complete native batch before any side effect. Repeated
		// provider IDs cannot execute again or create ambiguous result links.
		entries := make([]toolCallEntry, 0, len(toolCalls))
		for _, call := range toolCalls {
			if !reviewAllowedTools[call.Name] {
				errorReason = fmt.Sprintf("review attempted disallowed tool %q", call.Name)
				break
			}
			if seenCalls[call.ID] {
				errorReason = fmt.Sprintf("review returned duplicate tool call %q", call.ID)
				break
			}
			seenCalls[call.ID] = true
			entries = append(entries, toolCallEntry{
				ProviderCallID: call.ID,
				ToolName:       call.Name,
				Arguments:      call.Arguments,
			})
		}
		if errorReason != "" {
			break
		}
		toolCallsJSON, err := marshalProviderToolCalls(entries)
		if err != nil {
			errorReason = fmt.Sprintf("invalid review tool calls: %v", err)
			break
		}
		reviewMessages = append(reviewMessages, domain.Message{
			MessageID:      generateID("review_assistant"),
			ConversationID: conversationID,
			TurnID:         turnID,
			Role:           domain.MessageRoleAssistant,
			Content:        assistantResponse.Content,
			ToolCallsJSON:  toolCallsJSON,
			CreatedAt:      time.Now(),
			UpdatedAt:      time.Now(),
		})

		logger.Infof(ctx, "review tool iteration %d: turn_id=%s tool_count=%d",
			iteration+1, turnID, len(toolCalls))

		for _, tc := range toolCalls {
			result := s.toolRegistry.Dispatch(ctx, meta, tc.Name, tc.Arguments)

			action := fmt.Sprintf("%s(%s)", tc.Name, truncateArgs(tc.Arguments, 120))
			if result.IsError {
				action += " [error]"
				logger.Warnf(ctx, "review tool call failed: turn_id=%s tool=%s result=%s",
					turnID, tc.Name, result.Content)
			}
			actionsTaken = append(actionsTaken, action)

			// Append tool result to messages for the next LLM round.
			metadataJSON, _ := json.Marshal(map[string]string{"tool_call_id": tc.ID})
			reviewMessages = append(reviewMessages, domain.Message{
				MessageID:      generateID("review_tool"),
				ConversationID: conversationID,
				TurnID:         turnID,
				Role:           domain.MessageRoleTool,
				Content:        fmt.Sprintf("[%s] %s", tc.Name, result.Content),
				MetadataJSON:   metadataJSON,
				CreatedAt:      time.Now(),
				UpdatedAt:      time.Now(),
			})
		}

		// Re-invoke the provider to let the review agent continue or stop.
		nextResponse, nextErr := s.callProvider(ctx, actorPTID, turnID, credential.CredentialID, model, provider, reviewMessages)
		if nextErr != nil {
			logger.Warnf(ctx, "review re-call failed at iteration %d: turn_id=%s err=%v",
				iteration+1, turnID, nextErr)
			errorReason = fmt.Sprintf("review re-call failed at iteration %d: %v", iteration+1, nextErr)
			break
		}

		assistantResponse = nextResponse
		if iteration+1 == reviewMaxIterations && len(nextResponse.ToolCalls) > 0 {
			errorReason = "review tool iteration limit exhausted"
		}
	}

	s.finishReview(ctx, reviewID, turnID, conversationID, agentID, reviewType,
		actionsTaken, errorReason, retryAttempted, usedCredentialID, triggeredAt,
		nudgeState, resetMemory, resetSkill)
}

func (s *ReviewService) finishReview(
	ctx context.Context,
	reviewID, turnID, conversationID, agentID string,
	reviewType domain.ReviewType,
	actionsTaken []string,
	errorReason string,
	retryAttempted bool,
	usedCredentialID string,
	triggeredAt time.Time,
	nudgeState *domain.NudgeState,
	resetMemory, resetSkill bool,
) {
	// Persistence must survive an expired execution deadline.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()
	// Mark memories created during this review with source="review" and lower trust.
	if len(actionsTaken) > 0 {
		s.markReviewCreatedMemories(ctx, agentID, turnID, reviewID, triggeredAt)
	}

	// Track review effectiveness: a review that produced actions is potentially effective.
	effective := len(actionsTaken) > 0 && errorReason == ""
	nudgeState.RecordReviewOutcome(effective)

	if s.growthMetrics != nil {
		eventType := EventReviewCompleted
		outcome := "success"
		if errorReason != "" {
			eventType = EventReviewFailed
			outcome = "failure"
		}
		s.growthMetrics.RecordEvent(ctx, agentID, eventType, CategoryReview, turnID, fmt.Sprintf("actions=%d", len(actionsTaken)), outcome)
	}

	// --- Step 5: Persist review result -----------------------------------
	s.persistReview(ctx, reviewID, turnID, conversationID, agentID, reviewType,
		actionsTaken, errorReason, retryAttempted, usedCredentialID, triggeredAt)

	// --- Step 6: Reset nudge counters ------------------------------------
	if resetMemory {
		nudgeState.ResetMemoryCounter()
	}
	if resetSkill {
		nudgeState.ResetSkillCounter()
	}

	logger.Infof(ctx, "review goroutine completed: turn_id=%s type=%s actions=%d error=%q",
		turnID, reviewType, len(actionsTaken), errorReason)
}

// ---------------------------------------------------------------------------
// callProvider — thin wrapper around ProviderService.Call
// ---------------------------------------------------------------------------

func (s *ReviewService) callProvider(
	ctx context.Context,
	actorPTID, turnID, credentialID, model, providerType string,
	messages []domain.Message,
) (*ProviderCallResponse, error) {

	if s.reserveAuxiliary != nil {
		if err := s.reserveAuxiliary(ctx, turnID); err != nil {
			return nil, err
		}
	}
	var tools []*domain.ToolDefinition
	if s.toolRegistry != nil {
		names := make([]string, 0, len(reviewAllowedTools))
		for name := range reviewAllowedTools {
			names = append(names, name)
		}
		sort.Strings(names)
		tools = s.toolRegistry.Definitions(names)
	}
	resp, err := s.providerService.Call(ctx, &ProviderCallRequest{
		UserID:       actorPTID,
		ProviderID:   credentialID,
		Model:        model,
		SystemPrompt: reviewIdentity,
		Messages:     messages,
		Tools:        tools,
		ProviderType: providerType,
	})

	if err != nil {
		return nil, err
	}

	if resp == nil || (resp.Content == "" && len(resp.ToolCalls) == 0) {
		return nil, errcode.New(errcode.AgentProviderFailed, http.StatusBadGateway,
			"empty review LLM response", nil)
	}
	if len(resp.ToolCalls) > 0 && s.toolRegistry == nil {
		return nil, errcode.New(errcode.AgentProviderFailed, http.StatusBadGateway,
			"review tool registry is unavailable", nil)
	}

	return resp, nil
}

// ---------------------------------------------------------------------------
// persistReview — write the ReviewResult to agent_reviews table
// ---------------------------------------------------------------------------

func (s *ReviewService) persistReview(
	ctx context.Context,
	reviewID string,
	turnID, conversationID, agentID string,
	reviewType domain.ReviewType,
	actionsTaken []string,
	errorReason string,
	retryAttempted bool,
	credentialID string,
	triggeredAt time.Time,
) {
	db, dbErr := s.getDB(ctx)
	if dbErr != nil {
		logger.Warnf(ctx, "review persist skipped (db unavailable): turn_id=%s err=%v", turnID, dbErr)
		return
	}

	actionsJSON, _ := json.Marshal(actionsTaken)

	now := time.Now()
	record := &persistence.Review{
		ID:             reviewID,
		TurnID:         turnID,
		ConversationID: conversationID,
		AgentID:        agentID,
		ReviewType:     string(reviewType),
		ActionsTaken:   actionsJSON,
		RetryAttempted: retryAttempted,
		TriggeredAt:    triggeredAt,
		CompletedAt:    &now,
	}

	if errorReason != "" {
		record.ErrorReason = &errorReason
	}

	if credentialID != "" {
		record.CredentialID = &credentialID
	}

	if err := db.WithContext(ctx).Create(record).Error; err != nil {
		logger.Warnf(ctx, "review persist failed: turn_id=%s err=%v", turnID, err)
	} else {
		logger.Infof(ctx, "review persisted: id=%s turn_id=%s type=%s actions=%d",
			record.ID, turnID, reviewType, len(actionsTaken))
	}
}

// markReviewCreatedMemories updates memories created after triggeredAt for
// the given agent/turn to set source="review", source_review_id, and lower
// initial trust score. This ensures review-created memories are traceable
// and start with a more conservative trust threshold.
func (s *ReviewService) markReviewCreatedMemories(
	ctx context.Context,
	agentID, turnID, reviewID string,
	triggeredAt time.Time,
) {
	db, dbErr := s.getDB(ctx)
	if dbErr != nil {
		return
	}

	db.WithContext(ctx).
		Model(&persistence.Memory{}).
		Where("agent_id = ? AND source_turn_id = ? AND created_at >= ?", agentID, turnID, triggeredAt).
		Updates(map[string]interface{}{
			"source":           "review",
			"source_review_id": reviewID,
			"trust_score":      0.4,
		})
}

// ---------------------------------------------------------------------------
// resolveReviewType — determine the review type from counter state
// ---------------------------------------------------------------------------

func (s *ReviewService) resolveReviewType(triggerMemory, triggerSkill bool) domain.ReviewType {
	if triggerMemory && triggerSkill {
		return domain.ReviewTypeCombined
	}
	if triggerMemory {
		return domain.ReviewTypeMemory
	}
	return domain.ReviewTypeSkill
}

// ---------------------------------------------------------------------------
// selectPrompt — pick the review prompt for the determined review type
// ---------------------------------------------------------------------------

func (s *ReviewService) selectPrompt(reviewType domain.ReviewType) string {
	switch reviewType {
	case domain.ReviewTypeMemory:
		return memoryReviewPrompt
	case domain.ReviewTypeSkill:
		return skillReviewPrompt
	default:
		return combinedReviewPrompt
	}
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

// deepCopyMessages creates an independent copy of the message slice so the
// background goroutine does not race with the caller.
func deepCopyMessages(src []domain.Message) []domain.Message {
	dst := make([]domain.Message, len(src))
	copy(dst, src)
	for i := range dst {
		dst[i].ReasoningJSON = slices.Clone(src[i].ReasoningJSON)
		dst[i].ToolCallsJSON = slices.Clone(src[i].ToolCallsJSON)
		dst[i].MetadataJSON = slices.Clone(src[i].MetadataJSON)
		dst[i].ErrorJSON = slices.Clone(src[i].ErrorJSON)
		dst[i].AttachmentsJSON = slices.Clone(src[i].AttachmentsJSON)
		if src[i].TombstonedAt != nil {
			value := *src[i].TombstonedAt
			dst[i].TombstonedAt = &value
		}
	}
	return dst
}

// truncateArgs shortens a JSON argument string for action logging.
func truncateArgs(s string, maxLen int) string {
	if len(s) <= maxLen {
		return s
	}
	return s[:maxLen] + "..."
}

// getDB returns the GORM handle for the agent database.
func (s *ReviewService) getDB(ctx context.Context) (*gorm.DB, error) {
	db, err := store.GetRDS(ctx, store.WithRDSDBName("agent"))
	if err != nil {
		return nil, errcode.New(errcode.AgentInternal, http.StatusInternalServerError,
			"failed to open agent db", err)
	}
	return db, nil
}
