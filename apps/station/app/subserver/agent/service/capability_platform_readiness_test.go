package service

import (
	"context"
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
)

func TestPeerMobileOnlyCapabilityOnDesktopSessionIsNonBlocking(t *testing.T) {
	authority := newCapabilityAuthorityTestService(t, "peer-platform-admission")
	ctx := context.Background()
	seedCapabilityAuthorityAgent(t, authority.db, "agent-1", "ptid:person:owner", 2)

	manifest := capabilityAuthorityTestManifest()
	manifest.CapabilityId = "message.send"
	manifest.Version = "1"
	manifest.SourceInstanceId = "local_message_send"
	manifest.SourceKind = model.CapabilitySourceKind_CAPABILITY_SOURCE_KIND_CLIENT_NATIVE
	manifest.ExecutionOwner = model.ToolExecutionOwner_TOOL_EXECUTION_OWNER_CLIENT_CAPABILITY
	if _, err := authority.RegisterManifest(ctx, manifest); err != nil {
		t.Fatalf("register message.send manifest: %v", err)
	}
	if _, err := authority.UpsertBinding(
		ctx, "ptid:person:owner",
		capabilityReadinessBindingRequest(manifest, 2, "peer-message-binding"),
	); err != nil {
		t.Fatalf("bind message.send: %v", err)
	}

	runtime := &model.RuntimeCapabilitySnapshot{}

	// Desktop session that advertises device capabilities but not the
	// mobile-only Direct message capability.
	desktop := &model.ClientCapabilitySession{
		SessionId:     "desktop-session",
		ConnectionId:  "desktop-conn",
		LeaseRevision: 1,
		PlatformKind:  model.ClientPlatform_CLIENT_PLATFORM_DESKTOP,
	}
	snapshot, err := authority.ResolveReadiness(
		ctx, "ptid:person:owner", "agent-1", 2,
		"runtime-1", runtime, desktop, authority.now(),
	)
	if err != nil {
		t.Fatalf("resolve desktop readiness: %v", err)
	}
	assertCapabilityReadiness(t, snapshot, "message.send",
		model.CapabilityReadinessState_CAPABILITY_READINESS_STATE_UNAVAILABLE,
		capabilityUnavailableOnPlatformReasonCode)
	if err := capabilityReadinessAdmissionError(snapshot); err != nil {
		t.Fatalf("desktop Peer turn must be admitted despite mobile-only capability: %v", err)
	}

	// A mobile session that genuinely lacks the lease must still fail closed.
	mobile := &model.ClientCapabilitySession{
		SessionId:     "mobile-session",
		ConnectionId:  "mobile-conn",
		LeaseRevision: 1,
		PlatformKind:  model.ClientPlatform_CLIENT_PLATFORM_MOBILE,
	}
	mobileSnapshot, err := authority.ResolveReadiness(
		ctx, "ptid:person:owner", "agent-1", 2,
		"runtime-1", runtime, mobile, authority.now().Add(time.Second),
	)
	if err != nil {
		t.Fatalf("resolve mobile readiness: %v", err)
	}
	assertCapabilityReadiness(t, mobileSnapshot, "message.send",
		model.CapabilityReadinessState_CAPABILITY_READINESS_STATE_UNAVAILABLE,
		"client_capability_unavailable")
	if err := capabilityReadinessAdmissionError(mobileSnapshot); err == nil {
		t.Fatal("mobile Peer turn with missing message lease must remain rejected")
	}
}

func TestBuiltinCapabilitySupportsClientPlatformMatrix(t *testing.T) {
	tests := []struct {
		name         string
		capabilityID string
		version      string
		platform     model.ClientPlatform
		want         bool
	}{
		{
			name:         "mobile-only message send absent on desktop",
			capabilityID: "message.send",
			version:      "1",
			platform:     model.ClientPlatform_CLIENT_PLATFORM_DESKTOP,
			want:         false,
		},
		{
			name:         "mobile-only message send present on mobile",
			capabilityID: "message.send",
			version:      "1",
			platform:     model.ClientPlatform_CLIENT_PLATFORM_MOBILE,
			want:         true,
		},
		{
			name:         "mobile-only social publish absent on desktop",
			capabilityID: "social.public.publish",
			version:      "1",
			platform:     model.ClientPlatform_CLIENT_PLATFORM_DESKTOP,
			want:         false,
		},
		{
			name:         "platform-agnostic filesystem read present on desktop",
			capabilityID: "filesystem.read",
			version:      "2",
			platform:     model.ClientPlatform_CLIENT_PLATFORM_DESKTOP,
			want:         true,
		},
		{
			name:         "platform-agnostic shell present on mobile",
			capabilityID: "shell.execute",
			version:      "2",
			platform:     model.ClientPlatform_CLIENT_PLATFORM_MOBILE,
			want:         true,
		},
		{
			name:         "unspecified platform keeps strict path",
			capabilityID: "message.send",
			version:      "1",
			platform:     model.ClientPlatform_CLIENT_PLATFORM_UNSPECIFIED,
			want:         true,
		},
		{
			name:         "unknown capability (mcp/plugin) keeps strict path",
			capabilityID: "mcp.example.tool",
			version:      "1",
			platform:     model.ClientPlatform_CLIENT_PLATFORM_DESKTOP,
			want:         true,
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			if got := builtinCapabilitySupportsClientPlatform(
				test.capabilityID, test.version, test.platform,
			); got != test.want {
				t.Fatalf(
					"builtinCapabilitySupportsClientPlatform(%q,%q,%v)=%v, want %v",
					test.capabilityID, test.version, test.platform, got, test.want,
				)
			}
		})
	}
}

func TestCapabilityReadinessAdmissionAllowsPlatformInapplicableOnly(t *testing.T) {
	// A mobile-only capability on Desktop is non-blocking.
	platformSnapshot := &model.CapabilityReadinessSnapshot{
		Capabilities: []*model.CapabilityReadiness{{
			CapabilityId: "message.send",
			State:        model.CapabilityReadinessState_CAPABILITY_READINESS_STATE_UNAVAILABLE,
			ReasonCode:   capabilityUnavailableOnPlatformReasonCode,
		}},
	}
	if err := capabilityReadinessAdmissionError(platformSnapshot); err != nil {
		t.Fatalf("platform-inapplicable capability must be admitted, got %v", err)
	}

	// The ordinary missing-lease reason must still fail closed.
	missingLeaseSnapshot := &model.CapabilityReadinessSnapshot{
		Capabilities: []*model.CapabilityReadiness{{
			CapabilityId: "filesystem.read",
			State:        model.CapabilityReadinessState_CAPABILITY_READINESS_STATE_UNAVAILABLE,
			ReasonCode:   "client_capability_unavailable",
		}},
	}
	if err := capabilityReadinessAdmissionError(missingLeaseSnapshot); err == nil {
		t.Fatal("missing lease for a platform-supported capability must still reject")
	}
}
