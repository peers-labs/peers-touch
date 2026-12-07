package service

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	runtimev1 "github.com/peers-labs/peers-touch/packages/sdk/go/runtime/v1"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/externalruntime"
	ossmodel "github.com/peers-labs/peers-touch/station/app/subserver/oss/db/model"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"
	"gorm.io/gorm"
)

func TestNativeInstructionsAdmissionRetainsOriginalResourceFailure(t *testing.T) {
	request := ExternalRuntimeTurnRequest{ContextInputs: []*runtimev1.ContextInput{{
		Kind: "identity", SourceRefs: []string{"agent:original:version=7:identity"},
		Content: "original Profile rules", Sha256: sha256Hex("original Profile rules"),
	}}}
	native := &cli.NativeTaskRequest{Command: []string{"claude"}}
	err := (&ExternalRuntimeService{}).assignNativeInputs(&request, native, nil)
	if err == nil || !strings.Contains(err.Error(), "native Profile instruction priority") ||
		native.InputsPrepared || len(native.ContextInputs) != 0 {
		t.Fatal("unsupported native resources lost their original refusal or mutated the launch", err)
	}
}

func assertNativeInputDelivery(t *testing.T, db *gorm.DB, runtime *ExternalRuntimeService,
	request ExternalRuntimeTurnRequest, builtin bool,
) ExternalRuntimeTurnRequest {
	t.Helper()
	bindNativeTestLocation(t, db, request)
	if err := db.AutoMigrate(&persistence.Memory{}, &persistence.MemoryEvent{}, &persistence.MemorySnapshot{}); err != nil {
		t.Fatal(err)
	}
	memories := NewMemoryService(nil)
	ctx := context.Background()
	if _, err := memories.AddMemory(ctx, domain.MemoryItem{
		AgentID: request.AgentID, Target: domain.MemoryTargetUser, Layer: domain.MemoryLayerPreference,
		Content: "native marker confirmed original memory", Status: domain.MemoryStatusConfirmed,
	}); err != nil {
		t.Fatal(err)
	}
	config := &TurnConfig{ActorID: request.ActorPTID, AgentID: request.AgentID,
		ConversationID: request.ConversationID, AttemptID: request.AttemptID, TurnID: request.TurnID,
		RuntimeCapabilities: request.Snapshot.Capabilities, RuntimeBudget: request.Snapshot.Budget,
		reviewRuntimeSnapshot: request.Snapshot}
	config.AuthorizedCapabilities = &AuthorizedCapabilitySet{ActorID: request.ActorPTID, AgentID: request.AgentID}
	assembly, err := NewPromptAssemblyService(memories, nil).AssembleTurnContext(ctx,
		AgentPromptDefinition{AgentID: request.AgentID, Version: 1,
			IdentityPrompt: "original native profile rules", AgentConfigPrompt: "original config rules"},
		nil, "native marker", db, config.AuthorizedCapabilities, false,
		PromptAssemblyContext{TurnID: request.TurnID, ConversationID: request.ConversationID,
			Messages:           []domain.Message{{MessageID: "old-message", Role: domain.MessageRoleUser, Content: "must not replay old history"}},
			WorkspaceReference: "workspace:original-opaque-reference"})
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now().UTC()
	body := []byte("native marker captured original bytes\r\n")
	hash := sha256Hex(string(body))
	reader := &attachmentMetadataReaderStub{body: body, meta: &ossmodel.FileMeta{
		Key: "cas/original/input", Name: "captured.txt", Mime: "text/plain", Size: int64(len(body)), Sha256: hash,
		OwnerPTID: request.ActorPTID, Visibility: ossmodel.VisibilityPrivate}}
	admission := NewAttachmentAdmissionService(reader)
	ref := &model.AgentAttachmentRef{AttachmentId: "native-captured", ObjectRef: "oss:cas/original/input",
		MimeType: "text/plain", SizeBytes: uint64(len(body)), Checksum: "sha256:" + hash,
		ExpiresAt:          timestamppb.New(now.Add(time.Hour)),
		AuthorizationScope: "conversation:" + request.ConversationID}
	config.AdmittedAttachments, err = admission.Admit(ctx, request.ActorPTID, request.ConversationID,
		[]*model.AgentAttachmentRef{ref}, config.RuntimeCapabilities, config.RuntimeBudget)
	if err != nil {
		t.Fatal(err)
	}
	config.Attachments = attachmentRefs(config.AdmittedAttachments)
	assembly.Segments = append(assembly.Segments, attachmentContextSegments(config.AdmittedAttachments)...)
	turns := &TurnService{attachmentAdmission: admission, externalRuntime: runtime}
	if err := turns.prepareExternalRuntimeExecutorInstructions(ctx, config, assembly); err != nil {
		t.Fatal(err)
	}
	if err := turns.prepareExternalRuntimeInputs(config, assembly); err != nil {
		t.Fatal(err)
	}
	ledger, err := buildContextLedger(config, request.TurnID, assembly, 0)
	if err != nil {
		t.Fatal(err)
	}
	if err := turns.persistContextLedger(ctx, ledger); err != nil {
		t.Fatal(err)
	}
	request.ContextInputs, request.InputFiles = config.nativeContexts, config.nativeInputFiles
	request.BeforeLaunch = func(ctx context.Context) error { return turns.validateExternalRuntimeInputAuthority(ctx, config) }
	var receipts int
	result, err := runtime.ExecuteTurn(ctx, request, func(_ context.Context, delta externalruntime.Delta) error {
		if delta.Type == "external_resource" {
			receipts++
		}
		return nil
	})
	if err != nil || result == nil || receipts != len(config.nativeContexts)+len(config.nativeInputFiles) {
		t.Fatalf("native original resource delivery: %+v %v receipts=%d", result, err, receipts)
	}
	if builtin {
		binding := loadExternalRuntimeBinding(t, db, request.ConversationID)
		home := filepath.Join(runtime.cliExecutor.RuntimeBaseDir, "native-runtimes", binding.RuntimeHomeRef)
		input, err := os.ReadFile(filepath.Join(home, "input"))
		if err != nil || !strings.Contains(string(input), "confirmed original memory") ||
			strings.Contains(string(input), "original native profile rules") ||
			!strings.Contains(string(input), "captured original bytes") || strings.Contains(string(input), "must not replay") {
			t.Fatal("builtin native resume lost original context or replayed history", err)
		}
		arguments, err := os.ReadFile(filepath.Join(home, "native-arguments"))
		if err != nil || !strings.Contains(string(arguments), "original native profile rules") ||
			!strings.Contains(string(arguments), "original config rules") ||
			!strings.Contains(string(arguments), "developer_instructions=") {
			t.Fatal("builtin native instructions lost original Profile priority", err)
		}
	} else if !strings.Contains(result.Content, "confirmed original memory") ||
		!strings.Contains(result.Content, "original native profile rules") ||
		!strings.Contains(result.Content, string(body)) || strings.Contains(result.Content, "must not replay") {
		t.Fatal("independent plugin did not consume original context/file bytes")
	}
	// An unchanged body cannot be reassigned to a different source or omitted.
	request.ContextInputs = nil
	if _, err := runtime.ExecuteTurn(ctx, request, nil); err == nil {
		t.Fatal("original frozen native context was silently omitted")
	}
	request.ContextInputs = config.nativeContexts
	request.InputFiles = []*runtimev1.InputFile{proto.Clone(config.nativeInputFiles[0]).(*runtimev1.InputFile)}
	request.InputFiles[0].SourceRef = "oss:foreign"
	if _, err := runtime.ExecuteTurn(ctx, request, nil); err == nil {
		t.Fatal("foreign original file source bypassed the ledger")
	}
	request.InputFiles = config.nativeInputFiles
	reader.meta.OwnerPTID = "other-actor"
	if _, err := runtime.ExecuteTurn(ctx, request, nil); err == nil {
		t.Fatal("actual launch did not recheck original object authority")
	}
	reader.meta.OwnerPTID = request.ActorPTID
	return request
}

func TestNativeContextUsesOriginalKnowledgeAndProfileWithoutHistory(t *testing.T) {
	fixture := newKnowledgeAuthorityFixture(t)
	fixture.addStationKnowledge(t, "native-knowledge", "Native source",
		"native source marker original authorized knowledge", model.CapabilityReadinessState_CAPABILITY_READINESS_STATE_READY)
	authorized := fixture.loadAuthorized(t, time.Now().UTC().Add(time.Hour))
	assembly, err := NewPromptAssemblyService(nil, nil).AssembleTurnContext(context.Background(),
		AgentPromptDefinition{AgentID: fixture.agentID, Version: 7, IdentityPrompt: "original profile rules"},
		nil, "native source marker", fixture.db, authorized, true,
		PromptAssemblyContext{TurnID: fixture.turnID, ConversationID: fixture.conversation})
	if err != nil {
		t.Fatal(err)
	}
	config := &TurnConfig{ActorID: fixture.actorID, AgentID: fixture.agentID}
	if err := (&TurnService{}).prepareExternalRuntimeInputs(config, assembly); err != nil {
		t.Fatal(err)
	}
	var knowledge, profile bool
	for _, input := range config.nativeContexts {
		knowledge = knowledge || input.Kind == "knowledge" && strings.Contains(input.Content, "original authorized knowledge") &&
			strings.Contains(strings.Join(input.SourceRefs, ","), "knowledge:native-knowledge:version=")
		profile = profile || input.Kind == "identity" && input.SourceRefs[0] == "agent:"+fixture.agentID+":version=7:identity"
	}
	if !knowledge || !profile {
		t.Fatal("native context lost original Knowledge/Profile sources")
	}
}
