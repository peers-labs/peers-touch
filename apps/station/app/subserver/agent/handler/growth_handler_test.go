package handler

import (
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/frame/core/server"
)

func TestSkillVersionHistoryGETQuery(t *testing.T) {
	// TypedHandler encodes GET parameters as JSON strings before invoking the
	// endpoint. Use that original decoder, including its strict contract.
	decoder := &server.ProtoJSONSerializer{RejectUnknown: true}
	for _, test := range []struct {
		name  string
		query string
		scope model.SkillLibraryScope
	}{
		{"personal", `{"agent_id":"","library_scope":"SKILL_LIBRARY_SCOPE_PERSONAL","skill_id":"skill-owned","limit":"20","offset":"3"}`, model.SkillLibraryScope_SKILL_LIBRARY_SCOPE_PERSONAL},
		{"private", `{"agent_id":"agent-owned","library_scope":"SKILL_LIBRARY_SCOPE_AGENT_PRIVATE","skill_id":"skill-owned","limit":"20","offset":"3"}`, model.SkillLibraryScope_SKILL_LIBRARY_SCOPE_AGENT_PRIVATE},
	} {
		t.Run(test.name, func(t *testing.T) {
			var request model.ListSkillVersionsRequest
			if err := decoder.Unmarshal([]byte(test.query), &request); err != nil {
				t.Fatal(err)
			}
			if request.GetLibraryScope() != test.scope || request.GetSkillId() != "skill-owned" ||
				request.GetLimit() != 20 || request.GetOffset() != 3 {
				t.Fatalf("version-history query lost its scope or pagination: %v", &request)
			}
		})
	}
	var request model.ListSkillVersionsRequest
	if err := decoder.Unmarshal([]byte(`{"library_scope":"UNKNOWN_SCOPE"}`), &request); err == nil {
		t.Fatal("unknown library scope was accepted")
	}
}
