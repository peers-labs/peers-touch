package service

import (
	"context"
	"encoding/json"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
)

func stubPlanDispatcher(t *testing.T, calls *int32) PlanStepDispatcher {
	t.Helper()
	return func(_ context.Context, _ *domain.ToolCallMeta, tool, args string) *domain.ToolResult {
		atomic.AddInt32(calls, 1)
		switch tool {
		case "web_search":
			return &domain.ToolResult{Content: `{"results":[{"url":"https://a","title":"A"},{"url":"https://b","title":"B"}]}`}
		case "web_fetch":
			var a struct {
				URL string `json:"url"`
			}
			_ = json.Unmarshal([]byte(args), &a)
			return &domain.ToolResult{Content: `{"url":"` + a.URL + `","content":"body for ` + a.URL + `"}`}
		case "fail_tool":
			return &domain.ToolResult{Content: "boom", IsError: true}
		default:
			return &domain.ToolResult{Content: `{"ok":true}`}
		}
	}
}

func TestToolPlanSequentialBindingAndFinal(t *testing.T) {
	var calls int32
	ex := NewToolPlanExecutorWithDispatcher(stubPlanDispatcher(t, &calls))
	plan := `{
		"steps":[
			{"id":"search","tool":"web_search","args":{"query":"news"}},
			{"id":"fetch","tool":"web_fetch","args":{"url":"${steps.search.results.0.url}"}},
			{"id":"summarize","tool":"summarize","args":{"text":"${steps.fetch.content}"}}
		],
		"final":{"first_url":"${steps.search.results.0.url}","body":"${steps.fetch.content}"}
	}`
	res, err := ex.Execute(context.Background(), nil, plan)
	if err != nil {
		t.Fatalf("execute: %v", err)
	}
	if !res.OK {
		t.Fatalf("plan should succeed: %s", res.Error)
	}
	if len(res.Steps) != 3 {
		t.Fatalf("want 3 step results, got %d", len(res.Steps))
	}
	final := res.Final.(map[string]any)
	if final["first_url"] != "https://a" {
		t.Fatalf("binding failed: %+v", final)
	}
	if !strings.Contains(final["body"].(string), "https://a") {
		t.Fatalf("nested binding failed: %+v", final["body"])
	}
	if atomic.LoadInt32(&calls) != 3 {
		t.Fatalf("want 3 dispatch calls, got %d", calls)
	}
}

func TestToolPlanConditionSkipsStep(t *testing.T) {
	var calls int32
	ex := NewToolPlanExecutorWithDispatcher(stubPlanDispatcher(t, &calls))
	plan := `{"steps":[
		{"id":"search","tool":"web_search"},
		{"id":"maybe","tool":"web_fetch","when":"steps.search.results.0.url == \"https://nope\"","args":{"url":"x"}},
		{"id":"always","tool":"noop","when":"steps.search.results.1.title == \"B\""}
	]}`
	res, err := ex.Execute(context.Background(), nil, plan)
	if err != nil {
		t.Fatal(err)
	}
	if len(res.Steps) != 3 {
		t.Fatalf("want 3 results incl skipped, got %d", len(res.Steps))
	}
	if res.Steps[1].Tool != "web_fetch" || res.Steps[1].OK != true {
		t.Fatalf("condition-false step should be marked skipped-ok: %+v", res.Steps[1])
	}
	// search + always = 2 real calls; the skipped fetch must not dispatch.
	if atomic.LoadInt32(&calls) != 2 {
		t.Fatalf("want 2 calls (skip one), got %d", calls)
	}
}

func TestToolPlanBoundedMap(t *testing.T) {
	var calls int32
	ex := NewToolPlanExecutorWithDispatcher(stubPlanDispatcher(t, &calls))
	plan := `{"steps":[
		{"id":"search","tool":"web_search"},
		{"id":"fetch_all","tool":"web_fetch","map_over":"steps.search.results","map_as":"item","max_items":2,"concurrency":2,
		 "args":{"url":"${item.url}"}}
	]}`
	res, err := ex.Execute(context.Background(), nil, plan)
	if err != nil {
		t.Fatal(err)
	}
	if !res.OK {
		t.Fatalf("map plan failed: %s", res.Error)
	}
	// 1 search + 2 mapped fetches.
	if atomic.LoadInt32(&calls) != 3 {
		t.Fatalf("want 3 calls, got %d", calls)
	}
	if len(res.Steps[1].Output.([]any)) != 2 {
		t.Fatalf("want 2 map outputs, got %+v", res.Steps[1].Output)
	}
}

func TestToolPlanFailureStopsByDefaultAndContinues(t *testing.T) {
	var calls int32
	ex := NewToolPlanExecutorWithDispatcher(stubPlanDispatcher(t, &calls))
	plan := `{"steps":[
		{"id":"bad","tool":"fail_tool"},
		{"id":"after","tool":"noop"}
	]}`
	res, err := ex.Execute(context.Background(), nil, plan)
	if err != nil {
		t.Fatal(err)
	}
	if res.OK {
		t.Fatal("default on_error=fail should mark plan not ok")
	}
	if len(res.Steps) != 1 {
		t.Fatalf("should stop after failure, got %d steps", len(res.Steps))
	}

	planContinue := `{"steps":[
		{"id":"bad","tool":"fail_tool","on_error":"continue"},
		{"id":"after","tool":"noop"}
	]}`
	res2, err := ex.Execute(context.Background(), nil, planContinue)
	if err != nil {
		t.Fatal(err)
	}
	if !res2.OK || len(res2.Steps) != 2 {
		t.Fatalf("continue should run all steps, ok=%v steps=%d", res2.OK, len(res2.Steps))
	}
}

func TestToolPlanRejectsTooManyStepsAndBadJSON(t *testing.T) {
	ex := NewToolPlanExecutorWithDispatcher(stubPlanDispatcher(t, new(int32)))
	if _, err := ex.Execute(context.Background(), nil, `{not json`); err == nil {
		t.Fatal("bad json must error")
	}
	steps := ""
	for i := 0; i < maxPlanSteps+1; i++ {
		steps += `{"id":"s","tool":"noop"},`
	}
	plan := `{"steps":[` + strings.TrimSuffix(steps, ",") + `]}`
	if _, err := ex.Execute(context.Background(), nil, plan); err == nil {
		t.Fatal("too many steps must error")
	}
}

func TestEvalPlanConditionLogic(t *testing.T) {
	scope := &planScope{steps: map[string]json.RawMessage{
		"x": json.RawMessage(`{"n":3,"ok":true}`),
	}, items: map[string]any{}}
	cases := map[string]bool{
		"steps.x.n == 3":                      true,
		"steps.x.n > 2 && steps.x.ok == true": true,
		"steps.x.n < 2 || steps.x.ok == true": true,
		"steps.x.n < 2 && steps.x.ok == true": false,
		"steps.x.missing == 1":                false,
	}
	for expr, want := range cases {
		got, err := evalPlanCondition(expr, scope)
		if err != nil {
			t.Fatalf("%s: %v", expr, err)
		}
		if got != want {
			t.Fatalf("%s = %v, want %v", expr, got, want)
		}
	}
}
