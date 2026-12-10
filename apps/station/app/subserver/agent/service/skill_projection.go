package service

import (
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/types/known/timestamppb"
)

// SkillManifestModel is the shared readback projection for HTTP and ToolCalls.
func SkillManifestModel(m *domain.SkillManifest) *model.SkillManifest {
	if m == nil {
		return nil
	}
	out := &model.SkillManifest{
		SkillId: m.SkillID, AgentId: m.AgentID, Name: m.Name, Description: m.Description,
		Category: m.Category, Platforms: append([]string(nil), m.Platforms...), Content: m.Content,
		Source: m.Source, TrustLevel: string(m.TrustLevel), ScanVerdict: string(m.ScanVerdict),
		Version: int32(m.Version), Enabled: m.Enabled, OwnerPtid: m.OwnerPtid,
		LibraryScope: model.SkillLibraryScope_SKILL_LIBRARY_SCOPE_AGENT_PRIVATE,
	}
	if m.LibraryScope == skillLibraryPersonal {
		out.LibraryScope = model.SkillLibraryScope_SKILL_LIBRARY_SCOPE_PERSONAL
	}
	if m.Conditions != nil {
		out.Conditions = &model.SkillConditions{
			FallbackForToolsets: append([]string(nil), m.Conditions.FallbackForToolsets...),
			RequiresTools:       append([]string(nil), m.Conditions.RequiresTools...),
		}
	}
	if !m.CreatedAt.IsZero() {
		out.CreatedAt = timestamppb.New(m.CreatedAt)
	}
	if !m.UpdatedAt.IsZero() {
		out.UpdatedAt = timestamppb.New(m.UpdatedAt)
	}
	return out
}

func SkillScanResultModel(s *domain.ScanResult) *model.SkillScanResult {
	if s == nil {
		return nil
	}
	out := &model.SkillScanResult{
		SkillName: s.SkillName, Source: s.Source, TrustLevel: string(s.TrustLevel),
		Verdict: string(s.Verdict), Summary: s.Summary,
	}
	if !s.ScannedAt.IsZero() {
		out.ScannedAt = timestamppb.New(s.ScannedAt)
	}
	for i := range s.Findings {
		f := &s.Findings[i]
		out.Findings = append(out.Findings, &model.SkillFinding{
			PatternId: f.PatternID, Severity: f.Severity, Category: f.Category,
			File: f.File, Line: int32(f.Line), Match: f.Match, Description: f.Description,
		})
	}
	return out
}
