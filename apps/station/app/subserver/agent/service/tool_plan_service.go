package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
)

// ToolPlan is the Phase-0 Code Mode orchestration contract. The model emits a
// structured plan (data, never executable code); the Station executor runs each
// step through the SAME tool dispatch/admission path as a normal turn. This
// keeps approval, risk classification, audit and idempotency authoritative.
//
// The wire/proto promotion (model/domain/agent) and Desktop timeline rendering
// follow in the integration phase; this type is the internal execution model.
const (
	maxPlanSteps       = 32
	maxPlanToolCalls   = 64
	maxPlanMapItems    = 10
	maxPlanConcurrency = 4
	defaultPlanTimeout = 60 * time.Second
	maxPlanArgBytes    = 64 * 1024
)

// ToolPlanStep is one tool invocation or a bounded parallel map.
type ToolPlanStep struct {
	ID        string          `json:"id"`
	Tool      string          `json:"tool"`
	Args      json.RawMessage `json:"args,omitempty"`
	When      string          `json:"when,omitempty"`
	OnError   string          `json:"on_error,omitempty"` // fail (default) | continue
	Retries   int             `json:"retries,omitempty"`
	MapOver   string          `json:"map_over,omitempty"` // path to a JSON array in prior step output
	MapAs     string          `json:"map_as,omitempty"`   // item variable name, default "item"
	MaxItems  int             `json:"max_items,omitempty"`
	Concurren int             `json:"concurrency,omitempty"`
}

// ToolPlan is the model-authored orchestration document.
type ToolPlan struct {
	Steps   []ToolPlanStep  `json:"steps"`
	Timeout string          `json:"timeout,omitempty"`
	Final   json.RawMessage `json:"final,omitempty"`
}

// PlanStepResult records one executed step for audit/timeline.
type PlanStepResult struct {
	ID       string `json:"id"`
	Tool     string `json:"tool"`
	OK       bool   `json:"ok"`
	Attempts int    `json:"attempts"`
	Output   any    `json:"output,omitempty"`
	Error    string `json:"error,omitempty"`
}

// ToolPlanResult is the bounded plan outcome returned to the model.
type ToolPlanResult struct {
	OK        bool             `json:"ok"`
	Steps     []PlanStepResult `json:"steps"`
	Final     any              `json:"final,omitempty"`
	ToolCalls int              `json:"tool_calls"`
	Truncated bool             `json:"truncated,omitempty"`
	Error     string           `json:"error,omitempty"`
}

// PlanStepDispatcher invokes one tool call. Production wires this to the
// admission-enforcing ToolDispatchService; tests inject a stub or the registry.
type PlanStepDispatcher func(ctx context.Context, meta *domain.ToolCallMeta, toolName, argsJSON string) *domain.ToolResult

// ToolPlanExecutor runs validated plans.
type ToolPlanExecutor struct {
	dispatch PlanStepDispatcher
}

// NewToolPlanExecutor creates an executor backed by the registry dispatch. The
// registry handler path is used directly; the integrator should inject the
// admission-enforcing dispatcher so every nested call crosses approval.
func NewToolPlanExecutor(registry *ToolRegistryService) *ToolPlanExecutor {
	return &ToolPlanExecutor{
		dispatch: func(ctx context.Context, meta *domain.ToolCallMeta, toolName, argsJSON string) *domain.ToolResult {
			return registry.Dispatch(ctx, meta, toolName, argsJSON)
		},
	}
}

// NewToolPlanExecutorWithDispatcher injects a custom dispatcher.
func NewToolPlanExecutorWithDispatcher(d PlanStepDispatcher) *ToolPlanExecutor {
	return &ToolPlanExecutor{dispatch: d}
}

type planScope struct {
	steps map[string]json.RawMessage
	items map[string]any
}

// Execute validates and runs a plan JSON document.
func (e *ToolPlanExecutor) Execute(
	ctx context.Context,
	meta *domain.ToolCallMeta,
	planJSON string,
) (*ToolPlanResult, error) {
	var plan ToolPlan
	dec := json.NewDecoder(strings.NewReader(planJSON))
	if err := dec.Decode(&plan); err != nil {
		return nil, fmt.Errorf("invalid tool plan JSON: %w", err)
	}
	if len(plan.Steps) == 0 {
		return nil, errors.New("tool plan requires at least one step")
	}
	if len(plan.Steps) > maxPlanSteps {
		return nil, fmt.Errorf("tool plan exceeds %d steps", maxPlanSteps)
	}

	timeout := defaultPlanTimeout
	if strings.TrimSpace(plan.Timeout) != "" {
		if d, err := time.ParseDuration(plan.Timeout); err == nil && d > 0 {
			if d > 2*time.Minute {
				d = 2 * time.Minute
			}
			timeout = d
		}
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()

	scope := &planScope{steps: map[string]json.RawMessage{}, items: map[string]any{}}
	result := &ToolPlanResult{OK: true, Steps: []PlanStepResult{}}
	toolCalls := 0

	for _, step := range plan.Steps {
		if err := ctx.Err(); err != nil {
			result.OK = false
			result.Error = "plan cancelled or timed out"
			return result, nil
		}
		if strings.TrimSpace(step.ID) == "" || strings.TrimSpace(step.Tool) == "" {
			return nil, errors.New("every plan step requires id and tool")
		}
		if step.Tool == "run_tool_plan" {
			return nil, errors.New("tool plans cannot nest run_tool_plan")
		}
		if _, dup := scope.steps[step.ID]; dup {
			return nil, fmt.Errorf("duplicate plan step id %q", step.ID)
		}
		if toolCalls >= maxPlanToolCalls {
			result.OK = false
			result.Error = fmt.Sprintf("plan exceeds %d tool calls", maxPlanToolCalls)
			return result, nil
		}

		if strings.TrimSpace(step.When) != "" {
			ok, err := evalPlanCondition(step.When, scope)
			if err != nil {
				return nil, fmt.Errorf("step %q condition invalid: %w", step.ID, err)
			}
			if !ok {
				skipped := PlanStepResult{ID: step.ID, Tool: step.Tool, OK: true}
				result.Steps = append(result.Steps, skipped)
				continue
			}
		}

		if strings.TrimSpace(step.MapOver) != "" {
			calls, err := e.runMap(ctx, meta, &step, scope, &toolCalls)
			if err != nil {
				return nil, err
			}
			aggregated := aggregateMapResults(calls)
			raw, _ := json.Marshal(aggregated)
			scope.steps[step.ID] = raw
			result.Steps = append(result.Steps, PlanStepResult{
				ID: step.ID, Tool: step.Tool, OK: allMapOK(calls), Output: aggregated,
			})
			continue
		}

		stepResult, rawOut, err := e.runSingle(ctx, meta, &step, scope)
		toolCalls++
		if err != nil {
			return nil, err
		}
		scope.steps[step.ID] = rawOut
		result.Steps = append(result.Steps, stepResult)
		if !stepResult.OK && step.OnError != "continue" {
			result.OK = false
			result.Error = fmt.Sprintf("step %q failed: %s", step.ID, stepResult.Error)
			return result, nil
		}
	}

	result.ToolCalls = toolCalls
	if len(plan.Final) > 0 {
		finalValue, err := bindPlanValue(plan.Final, scope)
		if err == nil {
			result.Final = finalValue
		}
	}
	return result, nil
}

func (e *ToolPlanExecutor) runSingle(
	ctx context.Context,
	meta *domain.ToolCallMeta,
	step *ToolPlanStep,
	scope *planScope,
) (PlanStepResult, json.RawMessage, error) {
	argsJSON := "{}"
	if len(step.Args) > 0 {
		bound, err := bindPlanValue(step.Args, scope)
		if err != nil {
			return PlanStepResult{ID: step.ID, Tool: step.Tool, OK: false, Error: err.Error()}, nil, nil
		}
		raw, err := json.Marshal(bound)
		if err != nil {
			return PlanStepResult{}, nil, fmt.Errorf("encode step args: %w", err)
		}
		if len(raw) > maxPlanArgBytes {
			return PlanStepResult{ID: step.ID, Tool: step.Tool, OK: false, Error: "arguments exceed bound"}, nil, nil
		}
		argsJSON = string(raw)
	}

	retries := step.Retries
	if retries < 0 || retries > 3 {
		retries = 0
	}
	var last *domain.ToolResult
	attempts := 0
	for attempt := 0; attempt <= retries; attempt++ {
		attempts++
		if err := ctx.Err(); err != nil {
			return PlanStepResult{ID: step.ID, Tool: step.Tool, Attempts: attempts, OK: false, Error: err.Error()}, nil, nil
		}
		last = e.dispatch(ctx, nestedPlanMeta(meta, step.ID, attempt), step.Tool, argsJSON)
		if last != nil && !last.IsError {
			break
		}
	}
	out := json.RawMessage(`null`)
	ok := last != nil && !last.IsError
	errMsg := ""
	if last != nil {
		out = json.RawMessage(last.Content)
		if !json.Valid(out) {
			if raw, mErr := json.Marshal(map[string]string{"text": last.Content}); mErr == nil {
				out = raw
			}
		}
		if last.IsError {
			errMsg = last.Content
		}
	} else {
		errMsg = "dispatcher returned no result"
	}
	return PlanStepResult{ID: step.ID, Tool: step.Tool, OK: ok, Attempts: attempts, Error: errMsg}, out, nil
}

type mapCall struct {
	OK     bool
	Output any
	Error  string
}

func (e *ToolPlanExecutor) runMap(
	ctx context.Context,
	meta *domain.ToolCallMeta,
	step *ToolPlanStep,
	scope *planScope,
	toolCalls *int,
) ([]mapCall, error) {
	rawList, err := bindPath(step.MapOver, scope)
	if err != nil {
		return nil, fmt.Errorf("map_over %q: %w", step.MapOver, err)
	}
	items, ok := rawList.([]any)
	if !ok {
		return nil, fmt.Errorf("map_over %q must resolve to an array", step.MapOver)
	}
	maxItems := step.MaxItems
	if maxItems <= 0 {
		maxItems = maxPlanMapItems
	}
	if maxItems > maxPlanMapItems {
		maxItems = maxPlanMapItems
	}
	if len(items) > maxItems {
		items = items[:maxItems]
	}
	concurrency := step.Concurren
	if concurrency <= 0 {
		concurrency = 2
	}
	if concurrency > maxPlanConcurrency {
		concurrency = maxPlanConcurrency
	}
	as := strings.TrimSpace(step.MapAs)
	if as == "" {
		as = "item"
	}

	sem := make(chan struct{}, concurrency)
	calls := make([]mapCall, len(items))
	var wg sync.WaitGroup
	var mu sync.Mutex
	for i, item := range items {
		if *toolCalls >= maxPlanToolCalls {
			break
		}
		wg.Add(1)
		go func(i int, item any) {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()
			itemScope := &planScope{steps: scope.steps, items: map[string]any{as: item}}
			synthetic := *step
			synthetic.MapOver = ""
			res, rawOut, _ := e.runSingle(ctx, meta, &synthetic, itemScope)
			mu.Lock()
			*toolCalls++
			calls[i] = mapCall{OK: res.OK, Error: res.Error}
			if json.Valid(rawOut) {
				var v any
				_ = json.Unmarshal(rawOut, &v)
				calls[i].Output = v
			}
			mu.Unlock()
		}(i, item)
	}
	wg.Wait()
	return calls, nil
}

func aggregateMapResults(calls []mapCall) []any {
	out := make([]any, 0, len(calls))
	for _, c := range calls {
		out = append(out, map[string]any{"ok": c.OK, "output": c.Output, "error": c.Error})
	}
	return out
}

func allMapOK(calls []mapCall) bool {
	for _, c := range calls {
		if !c.OK {
			return false
		}
	}
	return true
}

// bindPlanValue resolves ${...} references inside a JSON value. Strings that
// are exactly one reference return the raw referenced value; references
// embedded in larger strings are interpolated.
func bindPlanValue(v json.RawMessage, scope *planScope) (any, error) {
	var decoded any
	if err := json.Unmarshal(v, &decoded); err != nil {
		return nil, err
	}
	return bindValue(decoded, scope)
}

func bindValue(v any, scope *planScope) (any, error) {
	switch t := v.(type) {
	case map[string]any:
		for k, val := range t {
			bound, err := bindValue(val, scope)
			if err != nil {
				return nil, err
			}
			t[k] = bound
		}
		return t, nil
	case []any:
		for i, val := range t {
			bound, err := bindValue(val, scope)
			if err != nil {
				return nil, err
			}
			t[i] = bound
		}
		return t, nil
	case string:
		return bindString(t, scope)
	default:
		return v, nil
	}
}

func bindString(s string, scope *planScope) (any, error) {
	trimmed := strings.TrimSpace(s)
	if strings.HasPrefix(trimmed, "${") && strings.HasSuffix(trimmed, "}") && strings.Count(trimmed, "${") == 1 {
		path := strings.TrimSpace(trimmed[2 : len(trimmed)-1])
		return bindPath(path, scope)
	}
	if !strings.Contains(s, "${") {
		return s, nil
	}
	var b strings.Builder
	for {
		start := strings.Index(s, "${")
		if start < 0 {
			b.WriteString(s)
			break
		}
		b.WriteString(s[:start])
		end := strings.Index(s[start+2:], "}")
		if end < 0 {
			b.WriteString(s[start:])
			break
		}
		path := strings.TrimSpace(s[start+2 : start+2+end])
		val, err := bindPath(path, scope)
		if err != nil {
			return nil, err
		}
		b.WriteString(stringifyBound(val))
		s = s[start+2+end+1:]
	}
	return b.String(), nil
}

func stringifyBound(v any) string {
	switch t := v.(type) {
	case string:
		return t
	case nil:
		return ""
	default:
		b, _ := json.Marshal(t)
		return string(b)
	}
}

// bindPath resolves a dotted path such as steps.search.results.0.url or item.url.
func bindPath(path string, scope *planScope) (any, error) {
	path = strings.TrimSpace(path)
	if path == "" {
		return nil, errors.New("empty binding path")
	}
	parts := strings.Split(path, ".")
	var current any
	first := parts[0]
	if first == "steps" && len(parts) > 1 {
		stepID := parts[1]
		raw, ok := scope.steps[stepID]
		if !ok {
			return nil, fmt.Errorf("unknown step %q", stepID)
		}
		var v any
		if err := json.Unmarshal(raw, &v); err != nil {
			return nil, err
		}
		current = v
		parts = parts[2:]
	} else if first == "item" {
		v, ok := scope.items["item"]
		if !ok {
			return nil, errors.New("map item unavailable")
		}
		current = v
		parts = parts[1:]
	} else {
		// Allow direct item alias.
		if v, ok := scope.items[first]; ok {
			current = v
			parts = parts[1:]
		} else {
			return nil, fmt.Errorf("unknown binding root %q", first)
		}
	}
	for _, p := range parts {
		switch c := current.(type) {
		case map[string]any:
			var ok bool
			current, ok = c[p]
			if !ok {
				return nil, fmt.Errorf("path %q missing key %q", path, p)
			}
		case []any:
			idx, err := parseIndex(p)
			if err != nil || idx < 0 || idx >= len(c) {
				return nil, fmt.Errorf("path %q bad index %q", path, p)
			}
			current = c[idx]
		default:
			return nil, fmt.Errorf("path %q cannot traverse %T at %q", path, current, p)
		}
	}
	return current, nil
}

func parseIndex(p string) (int, error) {
	var n int
	_, err := fmt.Sscanf(p, "%d", &n)
	return n, err
}

// evalPlanCondition evaluates a tiny safe condition grammar: path comparisons
// with ==, !=, >, >=, <, <= and && / ||. No code execution.
func evalPlanCondition(expr string, scope *planScope) (bool, error) {
	expr = strings.TrimSpace(expr)
	if expr == "" {
		return true, nil
	}
	// Split on || then && (no parentheses in v1).
	for _, orPart := range strings.Split(expr, "||") {
		allAndTrue := true
		for _, andPart := range strings.Split(orPart, "&&") {
			ok, err := evalComparison(strings.TrimSpace(andPart), scope)
			if err != nil {
				return false, err
			}
			if !ok {
				allAndTrue = false
				break
			}
		}
		if allAndTrue {
			return true, nil
		}
	}
	return false, nil
}

func evalComparison(clause string, scope *planScope) (bool, error) {
	operators := []string{"==", "!=", ">=", "<=", ">", "<"}
	for _, op := range operators {
		if idx := strings.Index(clause, op); idx >= 0 {
			left := strings.TrimSpace(clause[:idx])
			right := strings.TrimSpace(clause[idx+len(op):])
			lv, err := bindPath(left, scope)
			if err != nil {
				// A missing path in a condition is falsy for equality checks,
				// but surface real syntax errors.
				return false, nil
			}
			rv, err := coerceLiteral(right)
			if err != nil {
				return false, err
			}
			return compareValues(op, lv, rv), nil
		}
	}
	// Bare path: truthy when bound and non-empty/false.
	v, err := bindPath(clause, scope)
	if err != nil {
		return false, nil
	}
	return truthy(v), nil
}

func coerceLiteral(s string) (any, error) {
	s = strings.TrimSpace(s)
	if (strings.HasPrefix(s, `"`) && strings.HasSuffix(s, `"`)) ||
		(strings.HasPrefix(s, "'") && strings.HasSuffix(s, "'")) {
		return s[1 : len(s)-1], nil
	}
	switch s {
	case "true":
		return true, nil
	case "false":
		return false, nil
	case "null", "nil":
		return nil, nil
	}
	var n float64
	if _, err := fmt.Sscanf(s, "%f", &n); err == nil {
		return n, nil
	}
	return s, nil
}

func compareValues(op string, left, right any) bool {
	ln, lok := toFloat(left)
	rn, rok := toFloat(right)
	if lok && rok {
		switch op {
		case "==":
			return ln == rn
		case "!=":
			return ln != rn
		case ">":
			return ln > rn
		case ">=":
			return ln >= rn
		case "<":
			return ln < rn
		case "<=":
			return ln <= rn
		}
	}
	ls := fmt.Sprintf("%v", left)
	rs := fmt.Sprintf("%v", right)
	switch op {
	case "==":
		return ls == rs
	case "!=":
		return ls != rs
	}
	return false
}

func toFloat(v any) (float64, bool) {
	switch n := v.(type) {
	case float64:
		return n, true
	case float32:
		return float64(n), true
	case int:
		return float64(n), true
	case int64:
		return float64(n), true
	case json.Number:
		f, err := n.Float64()
		return f, err == nil
	}
	return 0, false
}

func truthy(v any) bool {
	switch t := v.(type) {
	case nil:
		return false
	case bool:
		return t
	case string:
		return t != ""
	case float64:
		return t != 0
	case []any:
		return len(t) > 0
	case map[string]any:
		return len(t) > 0
	default:
		return true
	}
}

type toolPlanArgs struct {
	Plan json.RawMessage `json:"plan"`
}

// RegisterToolPlanTool exposes the orchestration executor as a single
// `run_tool_plan` tool. The model supplies a structured plan; the executor
// runs each step through the dispatcher.
func (e *ToolPlanExecutor) RegisterToolPlanTool(registry *ToolRegistryService) {
	schema := json.RawMessage(`{
  "type": "object",
  "properties": {
    "plan": {
      "type": "object",
      "description": "Structured plan with steps; each step has id, tool, args, optional when/on_error/retries/map_over.",
      "required": ["steps"]
    }
  },
  "required": ["plan"]
}`)
	registry.Register(&domain.ToolDefinition{
		Name:        "run_tool_plan",
		Description: "Execute a structured multi-step tool plan in one call. Use for deterministic sequences such as search then fetch several results then summarize. Steps can bind prior outputs via ${steps.<id>.<path>}, branch with when, and fan out with map_over. Every step is still authorized and audited.",
		JSONSchema:  schema,
		Handler: func(ctx context.Context, meta *domain.ToolCallMeta, raw json.RawMessage) (*domain.ToolResult, error) {
			var args toolPlanArgs
			if err := json.Unmarshal(raw, &args); err != nil {
				return &domain.ToolResult{Content: "invalid run_tool_plan arguments: " + err.Error(), IsError: true}, nil
			}
			planJSON := string(args.Plan)
			var asString string
			if err := json.Unmarshal(args.Plan, &asString); err == nil {
				planJSON = asString
			}
			result, err := e.Execute(ctx, meta, planJSON)
			if err != nil {
				return &domain.ToolResult{Content: "tool plan rejected: " + err.Error(), IsError: true}, nil
			}
			payload, marshalErr := json.Marshal(result)
			if marshalErr != nil {
				return &domain.ToolResult{Content: "tool plan encode failed: " + marshalErr.Error(), IsError: true}, nil
			}
			return &domain.ToolResult{Content: string(payload), IsError: !result.OK}, nil
		},
	})
}
