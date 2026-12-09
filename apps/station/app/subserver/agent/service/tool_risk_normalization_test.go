package service

import "testing"

func TestNormalizeToolCallRisk(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name string
		raw  string
		want ToolRiskLevel
	}{
		{name: "low", raw: "low", want: ToolRiskLow},
		{name: "medium", raw: "medium", want: ToolRiskMedium},
		{name: "high", raw: "high", want: ToolRiskHigh},
		{name: "scheduled persistent write label", raw: "persistent-schedule-write", want: ToolRiskHigh},
		{name: "external write label", raw: "external-write", want: ToolRiskHigh},
		{name: "external read label", raw: "external-read", want: ToolRiskHigh},
		{name: "unknown label fails closed", raw: "future-domain-risk", want: ToolRiskHigh},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			got := normalizeToolCallRisk(tt.raw)
			if got != tt.want {
				t.Fatalf("normalizeToolCallRisk(%q) = %q, want %q", tt.raw, got, tt.want)
			}
			if len(got) > 20 {
				t.Fatalf("normalized risk %q exceeds agent_tool_calls.risk_class varchar(20)", got)
			}
		})
	}
}
