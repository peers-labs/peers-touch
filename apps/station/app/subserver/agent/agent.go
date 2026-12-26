// Changelog:
// 2026-04-11 — Phase 3 integration: wired all service dependencies into
//   TurnHandlers via Handlers() factory. Services instantiated:
//   MemoryService, SkillService, SkillsGuardService, ErrorClassifierService,
//   PromptAssemblyService, CompressionService, PromptCachingService,
//   ProviderService, CredentialPoolService, ContextReferenceService,
//   DelegationService, TurnService.
// 2026-04-11 — Phase 4: added ToolRegistryService with memory/skill tool
//   handlers wired into TurnService for central tool dispatch.
// 2026-04-11 — Phase 5: wired MemoryHandlers(memorySvc) and SkillHandlers(skillSvc)
//   to replace 501 stubs with real service-backed handler implementations.
// 2026-04-11 — Phase 6: added ReviewService for background review. Wired into
//   TurnService constructor so Step 9 nudge evaluation delegates to ReviewService.
// 2026-04-11 — Phase 7: added GrowthMetricsService and GrowthHandlers exposing
//   11 REST endpoints for the Growth Supervision Dashboard (snapshot, audit log,
//   feedback, feedback history, memory rollback/snapshots/delete/freeze,
//   skill rollback/versions/toggle). GrowthMetricsService now injected into
//   MemoryService, SkillService, ReviewService, and TurnService for event recording.

package agent

import (
	"context"
	"errors"
	"fmt"
	"os"
	"strings"
	"sync"
	"time"

	notestation "github.com/peers-labs/peers-touch/apps/applets/note/service/stationadapter"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/handler"
	agentevent "github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/event"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service"
	providercli "github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli"
	managedcli "github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli/managed"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/externalruntime"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/providerplugin"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/sandbox"
	"github.com/peers-labs/peers-touch/station/app/subserver/notification"
	ossservice "github.com/peers-labs/peers-touch/station/app/subserver/oss/service"
	coreauth "github.com/peers-labs/peers-touch/station/frame/core/auth"
	hertzadapter "github.com/peers-labs/peers-touch/station/frame/core/auth/adapter/hertz"
	httpadapter "github.com/peers-labs/peers-touch/station/frame/core/auth/adapter/http"
	"github.com/peers-labs/peers-touch/station/frame/core/logger"
	"github.com/peers-labs/peers-touch/station/frame/core/option"
	serverwrapper "github.com/peers-labs/peers-touch/station/frame/core/plugin/native/server/wrapper"
	"github.com/peers-labs/peers-touch/station/frame/core/server"
	"github.com/peers-labs/peers-touch/station/frame/core/store"
	touchactor "github.com/peers-labs/peers-touch/station/frame/touch/actor"
	"gorm.io/gorm"
)

var _ server.Subserver = (*agentSubServer)(nil)

type ossFileServiceProvider interface {
	FileService() ossservice.FileService
}

type noteServiceProvider interface {
	NoteBundle() *notestation.Bundle
}

func resolveNoteOwner() service.NoteOwner {
	opts := server.GetOptions()
	if opts == nil {
		return nil
	}
	if provider, ok := opts.SubserverInstances["official_applet_note"].(noteServiceProvider); ok {
		if bundle := provider.NoteBundle(); bundle != nil {
			return bundle.Service
		}
	}
	return nil
}

func resolveOSSAttachmentReader() ossservice.AttachmentReader {
	opts := server.GetOptions()
	if opts == nil {
		return nil
	}
	if provider, ok := opts.SubserverInstances["oss"].(ossFileServiceProvider); ok {
		return provider.FileService()
	}
	return nil
}

func resolvePlatformFileReader() service.PlatformFileReader {
	opts := server.GetOptions()
	if opts == nil {
		return nil
	}
	if provider, ok := opts.SubserverInstances["oss"].(ossFileServiceProvider); ok {
		return provider.FileService()
	}
	return nil
}

type agentSubServer struct {
	lifecycleMu            sync.RWMutex
	opts                   *Options
	addrs                  []string
	status                 server.Status
	jwtWrapper             server.Wrapper
	turnService            *service.TurnService
	chatTaskService        *service.ChatTaskService
	operationService       *service.CapabilityOperationService
	evaluationService      *service.EvaluationService
	externalRuntimeService *service.ExternalRuntimeService
	scheduledJobService    *service.ScheduledJobService
	botTurnBridge          *service.BotTurnBridge
	agentService           *service.AgentService
	providerManagement     service.ProviderManagementPort
	managedCLI             *managedcli.Manager
	deviceKeys             *touchactor.DeviceStore
	agentDB                *gorm.DB
	nodeID                 string
	nodeIncarnation        string
	providerPluginManager  *providerplugin.Manager
}

func (s *agentSubServer) Init(ctx context.Context, opts ...option.Option) error {
	logger.Info(ctx, "begin to initiate new agent subserver")
	for _, opt := range opts {
		s.opts.Apply(opt)
	}

	logger.Infof(ctx, "initiated new agent db name: %s", s.opts.DBName)
	rds, err := store.GetRDS(ctx, store.WithRDSDBName(s.opts.DBName))
	if err != nil {
		return err
	}
	if err = persistence.MigrateActorIdentityColumns(rds); err != nil {
		return err
	}
	if err = persistence.MigrateAgentDefinitions(rds); err != nil {
		return err
	}
	if err = persistence.MigrateAgentMessages(rds); err != nil {
		return err
	}
	if err = persistence.MigrateTurnEvents(rds); err != nil {
		return err
	}
	if err = persistence.MigrateConversations(rds); err != nil {
		return err
	}
	if err = persistence.MigrateFencedClientExecution(rds); err != nil {
		return err
	}
	if err = persistence.MigrateEvaluationAggregate(rds); err != nil {
		return err
	}
	if err = persistence.MigrateToolGrantIdentityColumns(rds); err != nil {
		return err
	}
	if err = persistence.MigrateToolGrantWorkspaceRefColumns(rds); err != nil {
		return err
	}
	if err = persistence.MigrateExecutorLeaseFencing(rds); err != nil {
		return err
	}
	if err = rds.AutoMigrate(persistence.AllModels()...); err != nil {
		return err
	}
	if err = persistence.MigrateProviderOwnerIndexes(rds); err != nil {
		return fmt.Errorf("migrate provider owner indexes: %w", err)
	}
	if err = persistence.MigrateProviderPluginIndexes(rds); err != nil {
		return fmt.Errorf("migrate provider plugin indexes: %w", err)
	}
	if err = persistence.MigrateProviderPluginEnrollmentIndexes(rds); err != nil {
		return fmt.Errorf("migrate provider plugin enrollment indexes: %w", err)
	}
	pluginInstallRepo := persistence.NewProviderPluginInstallationRepository(rds)
	pluginTokenRepo := persistence.NewProviderPluginEnrollmentTokenRepository(rds)
	pluginTokenService := providerplugin.NewTokenService(
		pluginTokenRepo, pluginInstallRepo, service.NewEnrollmentCipher())
	s.providerPluginManager = providerplugin.NewManager(
		pluginInstallRepo,
		providerplugin.NewPackageStore(providerPluginDataDir()),
		providerplugin.NewJobRegistry(0),
		service.NewPluginActivator(pluginTokenService),
		providerplugin.TopologyGate{ClusterMode: os.Getenv("PEERS_STATION_CLUSTER_MODE")},
	)
	s.providerPluginManager.SetTokenService(pluginTokenService)
	s.providerPluginManager.Logger = func(format string, args ...any) {
		logger.Infof(context.Background(), "[provider-plugin] "+format, args...)
	}
	if err = service.MigrateCLIAdapterIdentities(rds); err != nil {
		return fmt.Errorf("migrate CLI adapter identities: %w", err)
	}
	if err = service.NewCredentialConfigService().MigrateSecrets(ctx); err != nil {
		return err
	}
	if err = persistence.MigrateExecutorLeaseFencing(rds); err != nil {
		return err
	}
	if err = service.MigrateRuntimeSnapshotThinkingModes(rds); err != nil {
		return err
	}
	if err = service.MigrateNativeRuntimeBindings(rds); err != nil {
		return fmt.Errorf("migrate native runtime bindings: %w", err)
	}
	if err = persistence.MigrateTurnEvidence(rds); err != nil {
		return err
	}
	s.agentDB = rds
	capabilityBackfillRegistry := service.NewToolRegistryService(nil, nil)
	service.RegisterChannelRequesterTools(capabilityBackfillRegistry, nil)
	service.RegisterSessionSearchTool(
		capabilityBackfillRegistry,
		service.NewSessionSearchService(),
	)
	// Station-owned builtins must seed manifests on every boot so they can be
	// bound and admitted like the runtime registry advertises them.
	service.RegisterWebFetchTool(capabilityBackfillRegistry, service.NewWebFetchService())
	service.RegisterWebSearchTool(capabilityBackfillRegistry, service.NewWebSearchService())
	service.RegisterArtifactTool(capabilityBackfillRegistry, service.NewArtifactService(nil))
	service.RegisterMCPResourcesTools(capabilityBackfillRegistry, service.NewMCPResourcesService(nil))
	service.NewGuardedToolPlanExecutor(capabilityBackfillRegistry).RegisterToolPlanTool(capabilityBackfillRegistry)
	service.RegisterTodoTools(capabilityBackfillRegistry, service.NewTodoService())
	if _, err = service.NewCapabilityBackfillService(
		rds,
		capabilityBackfillRegistry,
	).Run(ctx); err != nil {
		return err
	}
	if err = persistence.PurgeLegacySkillEnablement(rds); err != nil {
		return err
	}
	if err = persistence.PurgeRetiredExtensionEndpointTable(rds); err != nil {
		return err
	}
	identityRDS, err := store.GetRDS(ctx)
	if err != nil {
		return err
	}
	s.deviceKeys = touchactor.NewDeviceStore(identityRDS)
	serverOptions := server.GetOptions()
	s.nodeID = strings.TrimSpace(serverOptions.Metadata["node_peer_id"])
	if s.nodeID == "" {
		return fmt.Errorf("initialize Agent executor fencing: Station Node identity is unavailable")
	}
	s.nodeIncarnation = strings.TrimSpace(
		serverOptions.Metadata["node_incarnation"],
	)
	if s.nodeIncarnation == "" {
		s.nodeIncarnation = service.NewChatTaskExecutorIdentity(
			s.nodeID,
		).Incarnation
	}

	provider := coreauth.NewJWTProvider(coreauth.Get().Secret, coreauth.Get().AccessTTL)
	s.jwtWrapper = server.HTTPWrapperAdapter(httpadapter.RequireJWT(provider))
	s.status = server.StatusStarting

	logger.Info(ctx, "end to initiate new agent subserver")
	return nil
}

func (s *agentSubServer) Start(ctx context.Context, opts ...option.Option) (startErr error) {
	s.lifecycleMu.Lock()
	defer s.lifecycleMu.Unlock()
	defer func() {
		if startErr != nil {
			s.closeProviderPlugins()
		}
	}()
	if s.providerPluginManager != nil {
		if err := s.providerPluginManager.Reconcile(ctx); err != nil {
			if errors.Is(err, providerplugin.ErrTopologyUnsupported) {
				logger.Warnf(ctx, "provider plugin lifecycle skipped in non-single-replica mode: %v", err)
			} else {
				return fmt.Errorf("reconcile Provider plugins: %w", err)
			}
		}
	}
	if s.managedCLI != nil {
		if err := s.managedCLI.Resume(); err != nil {
			return err
		}
	}
	workerCtx := ctx
	if s.turnService != nil {
		recoveryBefore := time.Now().UTC()
		workerCtx = s.turnService.SetExecutionLifecycle(ctx)
		if _, err := s.turnService.ReconcileInterruptedAgentSessionHooks(workerCtx, recoveryBefore); err != nil {
			_ = s.turnService.StopExecutionLifecycle(context.WithoutCancel(ctx))
			return fmt.Errorf("recover interrupted session Hooks: %w", err)
		}
	}
	if s.externalRuntimeService != nil {
		if err := s.externalRuntimeService.RecoverPendingResets(workerCtx); err != nil {
			logger.Warnf(ctx, "external runtime reset recovery incomplete: %v", err)
		}
	}
	if s.chatTaskService != nil {
		if err := s.chatTaskService.RecoverRunningChatTasks(workerCtx); err != nil {
			if s.turnService != nil {
				_ = s.turnService.StopExecutionLifecycle(context.WithoutCancel(ctx))
			}
			return err
		}
	}
	if s.evaluationService != nil {
		if err := s.evaluationService.RecoverInterruptedTurns(workerCtx); err != nil {
			if s.turnService != nil {
				_ = s.turnService.StopExecutionLifecycle(context.WithoutCancel(ctx))
			}
			return err
		}
	}
	if s.scheduledJobService != nil && !s.scheduledJobService.StartScheduledJobWorker(workerCtx) {
		logger.Warnf(ctx, "scheduled job worker was already running in this process")
	}
	if s.botTurnBridge != nil && !s.botTurnBridge.StartProjectionWorker(workerCtx) {
		logger.Warnf(ctx, "bot turn projection worker was already running in this process")
	}
	if s.turnService != nil {
		if reader := resolveOSSAttachmentReader(); reader != nil {
			s.turnService.SetAttachmentAdmissionService(service.NewAttachmentAdmissionService(reader).WithTurnArtifactSources(s.turnService))
		}
		if !s.turnService.RunExecutionWorker(s.turnService.RunToolContinuationWorker) ||
			!s.turnService.RunExecutionWorker(s.turnService.RunTurnQueueWorker) ||
			(s.chatTaskService != nil &&
				!s.turnService.RunExecutionWorker(s.chatTaskService.RunRecoveryWorker)) ||
			(s.operationService != nil &&
				!s.turnService.RunExecutionWorker(s.operationService.RunDeadlineSweeper)) ||
			(s.evaluationService != nil &&
				!s.turnService.RunExecutionWorker(s.evaluationService.RunWorker)) {
			_ = s.turnService.StopExecutionLifecycle(context.WithoutCancel(ctx))
			return fmt.Errorf("start Agent execution workers: lifecycle is stopping")
		}
	}
	s.status = server.StatusRunning
	return nil
}

func (s *agentSubServer) Stop(ctx context.Context) error {
	s.lifecycleMu.Lock()
	defer s.lifecycleMu.Unlock()
	defer s.closeProviderPlugins()
	s.status = server.StatusStopping
	if s.managedCLI != nil {
		if err := s.managedCLI.Stop(ctx); err != nil {
			s.status = server.StatusError
			return err
		}
	}
	if s.turnService != nil {
		if err := s.turnService.StopExecutionLifecycle(ctx); err != nil {
			s.status = server.StatusError
			return err
		}
	}
	s.status = server.StatusStopped
	return nil
}

func (s *agentSubServer) closeProviderPlugins() {
	if s.providerPluginManager != nil {
		_ = s.providerPluginManager.Close()
	}
}

// ProviderPluginControl exposes the managed plugin lifecycle control port to
// the Dashboard subserver through sibling subserver interface assertion.
func (s *agentSubServer) ProviderPluginControl() providerplugin.ControlPort {
	return s.providerPluginManager
}

// providerPluginDataDir resolves the persistent data root for plugin packages.
func providerPluginDataDir() string {
	if dir := strings.TrimSpace(os.Getenv("PEERS_DATA_DIR")); dir != "" {
		return dir
	}
	return "data"
}

func (s *agentSubServer) Status() server.Status {
	s.lifecycleMu.RLock()
	defer s.lifecycleMu.RUnlock()
	return s.status
}

// ClusterReadiness verifies that Agent execution is using the shared
// PostgreSQL authority and a process-scoped fencing identity.
func (s *agentSubServer) ClusterReadiness(
	ctx context.Context,
) (string, error) {
	s.lifecycleMu.RLock()
	status := s.status
	agentDB := s.agentDB
	nodeID := s.nodeID
	nodeIncarnation := s.nodeIncarnation
	s.lifecycleMu.RUnlock()
	if status != server.StatusRunning ||
		agentDB == nil ||
		strings.TrimSpace(nodeID) == "" ||
		strings.TrimSpace(nodeIncarnation) == "" {
		return "", fmt.Errorf("agent: cluster runtime is not running")
	}
	if !agentDB.Migrator().HasTable(
		&persistence.ExecutorLease{},
	) {
		return "", fmt.Errorf("agent: executor lease schema is unavailable")
	}
	return store.PostgresClusterIdentity(ctx, agentDB)
}

func (s *agentSubServer) Name() string { return "agent" }

func (s *agentSubServer) Type() server.SubserverType { return server.SubserverTypeHTTP }

func (s *agentSubServer) Address() server.SubserverAddress {
	return server.SubserverAddress{Address: s.addrs}
}

func (s *agentSubServer) Handlers() []server.Handler {
	logIDWrapper := serverwrapper.LogID()
	deviceIDWrapper := serverwrapper.DeviceID()
	jwtWrapper := s.jwtWrapper
	provider := coreauth.NewJWTProvider(coreauth.Get().Secret, coreauth.Get().AccessTTL)
	hertzJWTWrapper := hertzadapter.RequireJWT(provider)
	eventBus := agentevent.NewMemoryEventBus()

	// Phase 7: Growth Metrics — must be created early since MemoryService,
	// SkillService, ReviewService, and TurnService depend on it for event recording.
	growthMetricsSvc := service.NewGrowthMetricsService()
	diagnosticSvc := service.NewGrowthDiagnosticService()
	growthMetricsSvc.SetDiagnosticService(diagnosticSvc)

	// Phase 2 services.
	agentSvc := service.NewAgentService()
	memorySvc := service.NewMemoryService(growthMetricsSvc, memoryServiceOptionsFromConfig()...)
	workspaceSvc := service.NewWorkspaceService()
	offlineQueueSvc := service.NewOfflineQueueService()
	eventStreamSvc := service.NewEventStreamService(eventBus)
	skillsGuardSvc := service.NewSkillsGuardService()
	skillSvc := service.NewSkillService(skillsGuardSvc, growthMetricsSvc)
	errorClassifierSvc := service.NewErrorClassifierService()
	promptAssemblySvc := service.NewPromptAssemblyService(memorySvc, skillSvc)
	compressionSvc := service.NewCompressionService()

	// Phase 3 services.
	promptCachingSvc := service.NewPromptCachingService()
	providerSvc := service.NewProviderService(promptCachingSvc)
	providerConfigSvc := service.NewProviderConfigService()
	modelConfigSvc := service.NewModelConfigService()
	credentialConfigSvc := service.NewCredentialConfigService()
	runtimeModelCatalog := service.NewRuntimeModelCatalog()
	providerModelDiscoverySvc := service.NewProviderModelDiscoveryService(
		runtimeModelCatalog,
	)
	// Station-wide binaries share the persistent workspace volume; each
	// execution supplies private actor configuration and caches.
	managedCLIManager := managedcli.NewManager(providercli.WorkspaceBaseDir())
	s.managedCLI = managedCLIManager
	nativeExecutor := providercli.NewExecutor()
	nativeExecutor.SetManagedRuntime(managedCLIManager)
	admissionResolver := service.NewRuntimeAdmissionResolver(providerConfigSvc, modelConfigSvc)
	admissionResolver.SetManagedBin(managedCLIManager.BinDir)
	admissionResolver.SetRuntimeModelCatalog(runtimeModelCatalog)
	providerSvc.SetAdmissionResolver(admissionResolver)
	runtimeEvidenceSvc := service.NewRuntimeEvidenceService()
	credentialPoolSvc := service.NewCredentialPoolService()
	delegationSvc := service.NewDelegationService()

	// Phase 4: Tool Registry — central dispatch for memory, skills, delegation.
	toolRegistrySvc := service.NewToolRegistryService(memorySvc, skillSvc)
	toolRegistrySvc.RegisterNotificationPreferencesTools(s.agentDB, notification.NewBridge())
	toolRegistrySvc.RegisterPersonalProfileTools(s.agentDB, touchactor.NewProfileOwner(nil))
	toolRegistrySvc.RegisterNoteTools(s.agentDB, resolveNoteOwner)
	toolRegistrySvc.RegisterPlatformFileTools(resolvePlatformFileReader)
	toolRegistrySvc.RegisterPlatformFileMutationTools(s.agentDB, resolvePlatformFileReader)

	// Conversation service — owns conversation CRUD, message listing, seq allocation, and event persistence.
	convSvc := service.NewConversationService()
	convSvc.SetEventBus(eventBus)
	var externalManager *externalruntime.Manager
	if externalruntime.EnvironmentConfigured() {
		var externalManagerErr error
		externalManager, externalManagerErr =
			externalruntime.NewManagerFromEnvironment()
		if externalManagerErr != nil {
			logger.Warnf(
				context.Background(),
				"external runtime adapter is not advertised: %v",
				externalManagerErr,
			)
			externalManager = nil
		}
	}
	externalRuntimeSvc := service.NewExternalRuntimeService(
		s.agentDB,
		externalManager,
		runtimeEvidenceSvc,
		convSvc,
	)
	externalRuntimeSvc.SetCLIExecutor(nativeExecutor, admissionResolver)
	providerModelDiscoverySvc.SetNativeRuntime(externalRuntimeSvc)
	agentSvc.SetConversationDeletion(convSvc, externalRuntimeSvc)
	toolRegistrySvc.RegisterAgentManagementTools(agentSvc)
	runtimeEvidenceSvc.SetExternalRuntimeAvailability(externalRuntimeSvc.Available)
	admissionResolver.SetExternalRuntimeAvailability(externalRuntimeSvc.LegacyAvailable)

	// Session Search — cross-session learning via keyword search.
	sessionSearchSvc := service.NewSessionSearchService()
	service.RegisterSessionSearchTool(toolRegistrySvc, sessionSearchSvc)
	service.RegisterWebFetchTool(toolRegistrySvc, service.NewWebFetchService())
	service.RegisterWebSearchTool(toolRegistrySvc, service.NewWebSearchService())
	service.RegisterArtifactTool(toolRegistrySvc, service.NewArtifactService(service.NewGORMArtifactStore(s.agentDB)))
	service.NewGuardedToolPlanExecutor(toolRegistrySvc).RegisterToolPlanTool(toolRegistrySvc)
	service.RegisterTodoTools(toolRegistrySvc, service.NewTodoService())

	// Phase 6: Background Review — self-review with LLM after turn completion.
	reviewSvc := service.NewReviewService(
		credentialPoolSvc,
		errorClassifierSvc,
		providerSvc,
		memorySvc,
		skillSvc,
		toolRegistrySvc,
		growthMetricsSvc,
	)
	reviewSvc.SetExternalRuntimeService(externalRuntimeSvc)

	turnSvc := service.NewTurnService(
		errorClassifierSvc,
		memorySvc,
		skillSvc,
		promptAssemblySvc,
		compressionSvc,
		providerSvc,
		credentialPoolSvc,
		delegationSvc,
		toolRegistrySvc,
		reviewSvc,
		growthMetricsSvc,
		convSvc,
	)
	turnSvc.SetEventBus(eventBus)
	service.RegisterTurnArtifactReadTool(toolRegistrySvc, turnSvc, resolveOSSAttachmentReader)
	turnSvc.SetNativeArtifactStorageResolver(func() service.NativeArtifactStorage {
		storage, _ := resolveOSSAttachmentReader().(service.NativeArtifactStorage)
		return storage
	})
	turnSvc.SetContextWindowsEnabled(s.opts.ContextWindowsEnabled)
	turnSvc.SetExternalRuntimeService(externalRuntimeSvc)
	reviewSvc.SetAuxiliaryDispatchReserver(turnSvc.ReserveAuxiliaryProviderDispatch)

	// Dogfood self-verification service.
	dogfoodSvc := service.NewDogfoodService(memorySvc, skillSvc, growthMetricsSvc)

	// Scheduler — autonomous learning: periodic SILENT reviews + dogfood runs.
	schedulerSvc := service.NewSchedulerService(reviewSvc, dogfoodSvc, memorySvc, growthMetricsSvc)
	orchestrationSvc := service.NewOrchestrationService(agentSvc, turnSvc, toolRegistrySvc)
	orchestrationSvc.SetExecutorNodeIdentity(s.nodeID, s.nodeIncarnation)
	schedulerSvc.SetOrchestrationService(orchestrationSvc)
	orchestrationSvc.SetEventBus(eventBus)
	orchestrationSvc.StartTaskRecovery(context.Background())

	// Chat root task: Station owns the Chat surface as a long-lived task so a
	// turn outlives the client connection. Reclaim interrupted steps on boot.
	chatTaskSvc := service.NewChatTaskService(eventBus, service.ChatTaskExecutorIdentity{
		NodeID:      s.nodeID,
		Incarnation: s.nodeIncarnation,
	})

	agentHandlers := handler.NewAgentHandlers(agentSvc, eventBus)
	turnHandlers := handler.NewTurnHandlers(turnSvc, toolRegistrySvc, chatTaskSvc, convSvc)
	toolGrantSvc := service.NewToolGrantService(s.agentDB)
	toolGrantHandlers := handler.NewToolGrantHandlers(toolGrantSvc)
	turnAdmissionSvc := service.NewTurnAdmissionService()
	turnAdmissionSvc.SetConversationService(convSvc)
	turnHandlers.SetAdmissionService(turnAdmissionSvc)
	turnSvc.SetTurnAdmissionService(turnAdmissionSvc)
	turnAdmissionSvc.SetRequestPreflight(turnSvc.ResolveTurnAdmission)
	turnAdmissionSvc.SetQueueTurnCanceller(turnSvc)
	turnQueueHandlers := handler.NewTurnQueueHandlers(turnAdmissionSvc)
	logicalArtifactSvc := service.NewLogicalArtifactService()
	logicalArtifactSvc.SetAttachmentReaderResolver(resolveOSSAttachmentReader)
	turnSvc.SetLogicalArtifactService(logicalArtifactSvc)
	logicalArtifactHandlers := handler.NewLogicalArtifactHandlers(logicalArtifactSvc)
	terminalSessionSvc := service.NewTerminalSessionService()
	terminalSessionSvc.SetTurnAdmissionService(turnAdmissionSvc)
	// WE-S6: proxy interactive terminals into provisioner sandboxes.
	terminalSessionSvc.SetSandboxPtyBridge(sandbox.NewStationTerminalBridgeFromEnv(s.agentDB))
	// WE-S6: read-only allocation view for the terminal placement picker.
	terminalSessionSvc.SetSandboxResolver(sandbox.NewStationResolverFromEnv(s.agentDB))
	terminalSessionHandlers := handler.NewTerminalSessionHandlers(terminalSessionSvc)
	browserSessionSvc := service.NewBrowserSessionService()
	browserSessionHandlers := handler.NewBrowserSessionHandlers(browserSessionSvc)
	convHandlers := handler.NewConversationHandlers(
		convSvc,
		turnSvc,
		externalRuntimeSvc,
	)
	convHandlers.SetChatTaskIdentityResolver(chatTaskSvc.TaskIDsForConversations)
	revisionSvc := service.NewRevisionService(convSvc, turnSvc)
	revisionHandlers := handler.NewRevisionHandlers(revisionSvc)
	threadHandlers := handler.NewThreadHandlers(service.NewThreadService())
	memoryHandlers := handler.NewMemoryHandlers(memorySvc)
	workspaceHandlers := handler.NewWorkspaceHandlers(workspaceSvc)
	// Handlers are registered during Init, before the OSS sibling is registered.
	// Resolve its reader on request, after the Station has initialized.
	workspaceOSSHandlers := handler.NewWorkspaceOSSHandlers(
		service.NewWorkspaceOSSService(turnSvc, resolveOSSAttachmentReader),
	)
	offlineQueueHandlers := handler.NewOfflineQueueHandlers(offlineQueueSvc)
	eventStreamHandlers := handler.NewEventStreamHandlers(eventStreamSvc)
	skillHandlers := handler.NewSkillHandlers(skillSvc)
	s.scheduledJobService = service.NewScheduledJobService(turnAdmissionSvc)
	toolRegistrySvc.RegisterScheduledJobManagementTools(s.scheduledJobService)
	s.scheduledJobService.SetRunNotifier(notifyScheduledResult)
	s.scheduledJobService.SetWakeNotifier(notifyScheduledWake)
	scheduledJobHandlers := handler.NewScheduledJobHandlers(s.scheduledJobService)
	dogfoodHandlers := handler.NewDogfoodHandlers(dogfoodSvc)
	schedulerHandlers := handler.NewSchedulerHandlers(schedulerSvc)
	orchestrationHandlers := handler.NewOrchestrationHandlers(orchestrationSvc)

	growthHandlers := handler.NewGrowthHandlers(growthMetricsSvc, memorySvc, skillSvc, diagnosticSvc)

	// M11: Ecosystem handlers — localStorage→Station migration.
	ecosystemSvc := service.NewEcosystemService()
	ecosystemHandlers := handler.NewEcosystemHandlers(ecosystemSvc)
	agentTaskSvc := service.NewAgentTaskService()
	agentTaskHandlers := handler.NewAgentTaskHandlers(agentTaskSvc)

	providerHandlers := handler.NewProviderHandlers(
		providerConfigSvc,
		modelConfigSvc,
		credentialConfigSvc,
		admissionResolver,
		runtimeModelCatalog,
		providerModelDiscoverySvc,
		service.NewRuntimeDefaultService(),
		service.NewRailOrderService(),
		managedCLIManager,
	)
	providerManagement := service.NewProviderManagementService(providerConfigSvc,
		modelConfigSvc, credentialConfigSvc, runtimeModelCatalog, providerModelDiscoverySvc, managedCLIManager)
	providerManagement.SetProviderService(providerSvc)
	s.providerManagement = providerManagement
	// Publish-time Profile provider (e.g. Ark) is reconciled into the
	// station-owned dashboard store once the management service exists. It is
	// best-effort at boot: a missing KEK or transient store error must not
	// prevent Station from starting; the provider remains configurable in the
	// dashboard and the failure is logged with an actionable cause.
	if report, reconcileErr := service.ReconcileEnvProvider(
		context.Background(), providerManagement, service.LoadEnvProviderConfig(os.Getenv),
	); reconcileErr != nil {
		logger.Warnf(context.Background(), "env agent provider reconciliation failed for %s: %v", report.ProviderID, reconcileErr)
	} else if report.CredentialSet {
		logger.Infof(context.Background(),
			"env agent provider reconciled: id=%s catalog=%v created=%v updated=%v grant_created=%v model=%s",
			report.ProviderID, report.CatalogMatched, report.Created, report.Updated, report.AccessGranted, report.ModelID)
	}
	runtimeEvidenceHandlers := handler.NewRuntimeEvidenceHandlers(
		runtimeEvidenceSvc,
	)
	turnSvc.SetAdmissionResolver(admissionResolver)

	// F4: Durable tool dispatch service with policy and fencing.
	proofSvc := service.NewClientCapabilityProofService(
		s.deviceKeys,
		actorPTIDResolverAdapter{},
		func() time.Time { return time.Now().UTC() },
	)
	toolDispatchSvc := service.NewToolDispatchService()
	toolDispatchSvc.SetTerminalSessionService(terminalSessionSvc)
	turnAdmissionSvc.SetQueueCapabilityAuthority(toolDispatchSvc)
	toolDispatchSvc.SetCapabilityProofService(proofSvc)
	browserSessionSvc.SetCapabilityProofService(proofSvc)
	browserSessionSvc.SetTurnService(turnSvc)
	turnSvc.SetBrowserSessionService(browserSessionSvc)
	toolDispatchSvc.SetConversationService(convSvc)
	toolDispatchSvc.SetRevisionService(revisionSvc)
	capabilityAuthoritySvc := service.NewCapabilityAuthorityService(s.agentDB)
	capabilityAuthoritySvc.SetEventBus(eventBus)
	toolRegistrySvc.RegisterCapabilityManagementTools(capabilityAuthoritySvc)
	toolDispatchSvc.SetPluginCatalog(capabilityAuthoritySvc, toolRegistrySvc)
	if err := toolDispatchSvc.RestorePluginDefinitions(context.Background()); err != nil {
		logger.Warnf(context.Background(), "plugin definitions unavailable until signed lease registration: %v", err)
	}
	skillSvc.SetCapabilityAuthority(capabilityAuthoritySvc)
	capabilityReadinessSvc := service.NewCapabilityAuthorityReadinessService(
		capabilityAuthoritySvc,
		agentSvc,
		admissionResolver,
	)
	capabilityReadinessSvc.SetCapabilitySessionResolver(toolDispatchSvc)
	capabilityAuthorityHandlers := handler.NewCapabilityAuthorityHandlers(
		capabilityAuthoritySvc,
		capabilityReadinessSvc,
	)
	mcpServerSvc := service.NewMcpServerService(
		s.agentDB,
		capabilityAuthoritySvc,
		toolRegistrySvc,
	)
	toolRegistrySvc.RegisterMcpManagementTools(mcpServerSvc)
	service.RegisterMCPResourcesTools(toolRegistrySvc, service.NewMCPResourcesService(mcpServerSvc))
	if err := mcpServerSvc.RestoreRegistry(context.Background()); err != nil {
		logger.Errorf(context.Background(), "restore MCP tool registry: %v", err)
	}
	mcpServerHandlers := handler.NewMcpServerHandlers(mcpServerSvc)
	capabilityAcceptanceScenarios :=
		service.NewCapabilityAcceptanceScenarioServiceFromEnvironment(
			capabilityAuthoritySvc,
		)
	toolDispatchSvc.SetAcceptanceScenarioService(
		capabilityAcceptanceScenarios,
	)
	capabilityAcceptanceScenarios.SetToolDispatchService(toolDispatchSvc)
	connectorManifestSvc := service.NewConnectorManifestService(
		s.agentDB,
		capabilityAuthoritySvc,
	)
	capabilityAcceptanceScenarios.SetConnectorManifestService(
		connectorManifestSvc,
	)
	connectorManifestHandlers := handler.NewConnectorManifestHandlers(
		connectorManifestSvc,
	)
	operationSvc := service.NewCapabilityOperationService(s.agentDB)
	operationSvc.SetCapabilityProofService(proofSvc)
	operationSvc.SetAcceptanceScenarioService(capabilityAcceptanceScenarios)
	capabilityAcceptanceScenarios.SetCapabilityOperationService(operationSvc)
	operationHandlers := handler.NewCapabilityOperationHandlers(operationSvc)
	knowledgeDescriptorSvc := service.NewKnowledgeResourceService(s.agentDB, capabilityAuthoritySvc)
	toolRegistrySvc.RegisterKnowledgeManagementTools(knowledgeDescriptorSvc)
	knowledgeDescriptorHandlers := handler.NewKnowledgeDescriptorHandlers(knowledgeDescriptorSvc)
	agentPackageHandlers := handler.NewAgentPackageHandlers(
		service.NewAgentPackageService(
			s.agentDB,
			agentSvc,
			knowledgeDescriptorSvc,
			capabilityAuthoritySvc,
		),
	)
	packageCatalogHandlers := handler.NewPackageCatalogHandlers()
	turnSvc.SetToolDispatch(toolDispatchSvc)
	turnSvc.SetCapabilityReadiness(capabilityReadinessSvc)
	turnSvc.SetChatTaskService(chatTaskSvc)
	// WE-20261104: Station-side executor for WORKSPACE_SANDBOX-bound local-*
	// tools. Station itself never runs the command; it dispatches to the
	// independent provisioner and fails closed without a desktop fallback.
	sandboxToolRunner := sandbox.NewStationToolRunnerFromEnv(s.agentDB)
	turnSvc.SetSandboxLocalToolRunner(sandboxToolRunner)
	externalRuntimeSvc.SetWorkspaceStream(sandboxToolRunner)
	externalRuntimeSvc.SetReviewWorkspaceOwner(turnSvc)
	evaluationSvc := service.NewEvaluationService(
		s.agentDB,
		admissionResolver,
		service.NewCanonicalEvaluationTurnKernel(
			turnAdmissionSvc,
			turnSvc,
			s.agentDB,
		),
	)
	evaluationSvc.SetAcceptanceScenarioService(capabilityAcceptanceScenarios)
	capabilityAcceptanceScenarios.SetEvaluationService(evaluationSvc)
	evaluationHandlers := handler.NewEvaluationHandlers(evaluationSvc)
	homeHandlers := handler.NewHomeHandlers(
		service.NewHomeProjectionService(
			agentSvc,
			convSvc,
			capabilityReadinessSvc,
			agentTaskSvc,
		),
		service.NewHomeCommandService(
			agentSvc,
			turnAdmissionSvc,
			turnSvc,
			agentTaskSvc,
		),
	)
	unifiedWorkHandlers := handler.NewUnifiedWorkHandlers(
		service.NewUnifiedWorkServiceWithExecution(
			agentSvc, convSvc, agentTaskSvc,
			service.NewGORMUnifiedWorkExecutionReader(s.agentDB),
		),
	)
	s.turnService = turnSvc
	s.chatTaskService = chatTaskSvc
	s.operationService = operationSvc
	s.evaluationService = evaluationSvc
	s.externalRuntimeService = externalRuntimeSvc
	s.agentService = agentSvc

	channelTurnExecutor := s.wireChannelTurnExecutor(
		turnSvc, convSvc, turnAdmissionSvc,
		agentSvc, capabilityAuthoritySvc, toolRegistrySvc, growthMetricsSvc,
	)
	s.botTurnBridge = s.wireBotTurnBridge(channelTurnExecutor)

	handlers := []server.Handler{
		server.NewTypedHandler("agent-list", "/agent/list", server.POST, agentHandlers.HandleListAgents, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-list-get", "/agent/list", server.GET, agentHandlers.HandleListAgents, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-get", "/agent/get", server.POST, agentHandlers.HandleGetAgent, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-personal-assistant-ensure", "/agent/personal-assistant/ensure", server.POST, agentHandlers.HandleEnsurePersonalAssistant, logIDWrapper, jwtWrapper),
		server.NewHTTPHandler("agent-create", "/agent/create", server.POST, agentHandlers.HandleCreateAgentRaw, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-create-command", "/agent/create/command", server.POST, agentHandlers.HandleCreateAgentCommand, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-mutation-command", "/agent/mutation/command", server.POST, agentHandlers.HandleMutateAgentCommand, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-update", "/agent/update", server.POST, agentHandlers.HandleUpdateAgent, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-delete", "/agent/delete", server.POST, agentHandlers.HandleDeleteAgent, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-delete-preview", "/agent/delete/preview", server.POST, agentHandlers.HandlePreviewAgentDeletion, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-hooks-list", "/agent/hooks/list", server.POST, agentHandlers.HandleListAgentHooks, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-hooks-put", "/agent/hooks/put", server.POST, agentHandlers.HandlePutAgentHook, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-hooks-delete", "/agent/hooks/delete", server.POST, agentHandlers.HandleDeleteAgentHook, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-hooks-selection", "/agent/hooks/selection", server.POST, agentHandlers.HandleSetAgentHookSelection, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-hooks-runs", "/agent/hooks/runs", server.POST, agentHandlers.HandleListAgentHookRuns, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-package-export", "/agent/package/export", server.POST, agentPackageHandlers.HandleExport, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-package-import", "/agent/package/import", server.POST, agentPackageHandlers.HandleImport, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-package-catalog-official", "/agent/package-catalog/official", server.GET, packageCatalogHandlers.HandleOfficial, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-home-projection-get", "/agent/home/projection/get", server.POST, homeHandlers.HandleGetProjection, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-home-chat-submit", "/agent/home/chat/submit", server.POST, homeHandlers.HandleSubmitChat, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-home-task-submit", "/agent/home/task/submit", server.POST, homeHandlers.HandleSubmitTask, logIDWrapper, jwtWrapper),

		server.NewTypedHandler("agent-turn-execute", "/agent/turn/execute", server.POST, turnHandlers.HandleExecuteTurn, logIDWrapper, jwtWrapper, handler.RejectLegacyTurnKnowledge),
		server.NewHTTPHandler("agent-turn-stream", "/agent/turn/stream", server.POST, turnHandlers.HandleExecuteTurnStream, logIDWrapper, jwtWrapper, handler.RejectLegacyTurnKnowledge),
		server.NewTypedHandler("agent-turn-submit-execute", "/agent/turn/submit-execute", server.POST, turnHandlers.HandleSubmitExecuteTurn, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-turn-cancel", "/agent/turn/cancel", server.POST, turnHandlers.HandleCancelTurn, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-turn-queue-list", "/agent/turn/queue/list", server.POST, turnQueueHandlers.HandleListQueuedTurns, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-turn-queue-cancel", "/agent/turn/queue/cancel", server.POST, turnQueueHandlers.HandleCancelQueuedTurn, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-turn-queue-edit", "/agent/turn/queue/edit", server.POST, turnQueueHandlers.HandleEditQueuedTurn, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-turn-queue-control", "/agent/turn/queue/control", server.POST, turnQueueHandlers.HandleControlTurnQueue, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-turn-admission-resolve", "/agent/turn/admission/resolve", server.POST, turnQueueHandlers.HandleResolveTurnAdmission, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-command-lookup", "/agent/command/lookup", server.POST, turnQueueHandlers.HandleLookupAgentCommand, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-turn-direction-submit", "/agent/turn/direction/submit", server.POST, handler.NewTurnDirectionHandlers(toolDispatchSvc).HandleSubmit, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-turn-direction-list", "/agent/turn/direction/list", server.POST, handler.NewTurnDirectionHandlers(toolDispatchSvc).HandleList, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-turn-direction-cancel", "/agent/turn/direction/cancel", server.POST, handler.NewTurnDirectionHandlers(toolDispatchSvc).HandleCancel, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-tool-decision", "/agent/tool/decision", server.POST, turnHandlers.HandleSubmitToolDecision, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-tool-grant-list", "/agent/tool/grant/list", server.POST, toolGrantHandlers.HandleListToolGrants, logIDWrapper, deviceIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-tool-grant-revoke", "/agent/tool/grant/revoke", server.POST, toolGrantHandlers.HandleRevokeToolGrant, logIDWrapper, deviceIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-capability-lease-register", "/agent/capability/lease/register", server.POST, turnHandlers.HandleRegisterClientCapabilityLease, logIDWrapper, deviceIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-capability-session-list", "/agent/capability/session/list", server.POST, turnHandlers.HandleListClientCapabilitySessions, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-capability-lease-renew", "/agent/capability/lease/renew", server.POST, turnHandlers.HandleRenewClientCapabilityLease, logIDWrapper, deviceIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-capability-lease-revoke", "/agent/capability/lease/revoke", server.POST, turnHandlers.HandleRevokeClientCapabilityLease, logIDWrapper, deviceIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-capability-requests-pull", "/agent/capability/requests/pull", server.POST, turnHandlers.HandlePullClientCapabilityRequests, logIDWrapper, deviceIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-capability-resource-grants-declare", "/agent/capability/resource-grants/declare", server.POST, turnHandlers.HandleDeclareClientResourceGrants, logIDWrapper, deviceIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-capability-receipt", "/agent/capability/receipt", server.POST, turnHandlers.HandleSubmitClientCapabilityReceipt, logIDWrapper, deviceIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-capability-receipt-recover", "/agent/capability/receipt/recover", server.POST, turnHandlers.HandleSubmitClientCapabilityRecoveryReceipt, logIDWrapper),
		server.NewTypedHandler("agent-capability-operation-start", "/agent/capability/operation/start", server.POST, operationHandlers.HandleStart, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-capability-operation-cancel", "/agent/capability/operation/cancel", server.POST, operationHandlers.HandleCancel, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-capability-operation-get", "/agent/capability/operation/get", server.POST, operationHandlers.HandleGet, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-capability-operation-event", "/agent/capability/operation/event", server.POST, operationHandlers.HandleReportEvent, logIDWrapper, deviceIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-capability-operation-pull", "/agent/capability/operation/pull", server.POST, operationHandlers.HandlePull, logIDWrapper, deviceIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-capability-operation-reconcile", "/agent/capability/operation/reconcile", server.POST, operationHandlers.HandleReconcile, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-capability-operation-takeover", "/agent/capability/operation/takeover", server.POST, operationHandlers.HandleTakeOver, logIDWrapper, deviceIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-capability-operation-cleanup-takeover", "/agent/capability/operation/cleanup/takeover", server.POST, operationHandlers.HandleTakeOverCleanup, logIDWrapper, deviceIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-capability-manifest-list", "/agent/capability/manifest/list", server.POST, capabilityAuthorityHandlers.HandleListManifests, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-capability-manifest-retire", "/agent/capability/manifest/retire", server.POST, capabilityAuthorityHandlers.HandleRetireManifest, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-capability-binding-list", "/agent/capability/binding/list", server.POST, capabilityAuthorityHandlers.HandleListBindings, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-command-capability-snapshot", "/agent/capability/command-snapshot", server.POST, capabilityAuthorityHandlers.HandleCommandSnapshot, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-capability-binding-upsert", "/agent/capability/binding/upsert", server.POST, capabilityAuthorityHandlers.HandleUpsertBinding, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-capability-binding-delete", "/agent/capability/binding/delete", server.POST, capabilityAuthorityHandlers.HandleDeleteBinding, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-mcp-server-upsert", "/agent/mcp/server/upsert", server.POST, mcpServerHandlers.HandleUpsert, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-mcp-server-get", "/agent/mcp/server/get", server.POST, mcpServerHandlers.HandleGet, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-mcp-server-list", "/agent/mcp/server/list", server.POST, mcpServerHandlers.HandleList, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-mcp-server-refresh", "/agent/mcp/server/refresh", server.POST, mcpServerHandlers.HandleRefresh, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-mcp-server-delete", "/agent/mcp/server/delete", server.POST, mcpServerHandlers.HandleDelete, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-connector-manifest-sync", "/agent/connector/manifest/sync", server.POST, connectorManifestHandlers.HandleSync, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-connector-manifest-list", "/agent/connector/manifest/list", server.POST, connectorManifestHandlers.HandleList, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-knowledge-descriptor-create", "/agent/knowledge/descriptor/create", server.POST, knowledgeDescriptorHandlers.HandleCreate, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-knowledge-descriptor-update", "/agent/knowledge/descriptor/update", server.POST, knowledgeDescriptorHandlers.HandleUpdate, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-knowledge-descriptor-list", "/agent/knowledge/descriptor/list", server.POST, knowledgeDescriptorHandlers.HandleList, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-knowledge-descriptor-content-read", "/agent/knowledge/descriptor/content/read", server.POST, knowledgeDescriptorHandlers.HandleReadContent, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-knowledge-descriptor-tombstone", "/agent/knowledge/descriptor/tombstone", server.POST, knowledgeDescriptorHandlers.HandleTombstone, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-quick-completion", "/agent/quick-completion", server.POST, turnHandlers.HandleQuickCompletion, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-turn-trace-list", "/agent/turn/trace/list", server.POST, turnHandlers.HandleListTurnTraces, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-turn-trace-get", "/agent/turn/trace/get", server.POST, turnHandlers.HandleGetTurnTrace, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-turn-attribution-get", "/agent/turn/attribution/get", server.POST, turnHandlers.HandleGetTurnAttributions, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-turn-artifact-list", "/agent/turn/artifact/list", server.POST, turnHandlers.HandleListTurnArtifacts, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-turn-artifact-retry", "/agent/turn/artifact/retry", server.POST, turnHandlers.HandleRetryNativeArtifactCapture, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-turn-artifact-get", "/agent/turn/artifact/get", server.POST, turnHandlers.HandleGetTurnArtifact, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-turn-artifact-upload-prepare", "/agent/turn/artifact/upload/prepare", server.POST, workspaceOSSHandlers.HandlePrepareArtifactUpload, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-turn-artifact-upload-complete", "/agent/turn/artifact/upload/complete", server.POST, workspaceOSSHandlers.HandleCompleteArtifactUpload, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-turn-artifact-download", "/agent/turn/artifact/download", server.POST, workspaceOSSHandlers.HandleGetArtifactDownload, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-task-artifact-claim-version", "/agent/task/artifact/claim-version", server.POST, logicalArtifactHandlers.HandleClaimVersion, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-task-artifact-list", "/agent/task/artifact/list", server.POST, logicalArtifactHandlers.HandleListTaskArtifacts, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-task-artifact-versions", "/agent/task/artifact/versions", server.POST, logicalArtifactHandlers.HandleListArtifactVersions, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-task-artifact-body-get", "/agent/task/artifact/body/get", server.POST, logicalArtifactHandlers.HandleGetArtifactVersionBody, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-task-artifact-feedback-submit", "/agent/task/artifact/feedback/submit", server.POST, logicalArtifactHandlers.HandleSubmitArtifactFeedback, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-task-artifact-feedback-list", "/agent/task/artifact/feedback/list", server.POST, logicalArtifactHandlers.HandleListArtifactFeedback, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-task-artifact-check-record", "/agent/task/artifact/check/record", server.POST, logicalArtifactHandlers.HandleRecordArtifactCheck, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-task-artifact-check-list", "/agent/task/artifact/check/list", server.POST, logicalArtifactHandlers.HandleListArtifactChecks, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-task-artifact-accept", "/agent/task/artifact/accept", server.POST, logicalArtifactHandlers.HandleAcceptArtifactVersion, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-task-artifact-acceptance-list", "/agent/task/artifact/acceptance/list", server.POST, logicalArtifactHandlers.HandleListArtifactAcceptances, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-terminal-session-create", "/agent/terminal-session/create", server.POST, terminalSessionHandlers.HandleCreateTerminalSession, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-terminal-session-update", "/agent/terminal-session/update", server.POST, terminalSessionHandlers.HandleUpdateTerminalSession, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-terminal-session-list", "/agent/terminal-session/list", server.POST, terminalSessionHandlers.HandleListTerminalSessions, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-terminal-session-reconcile", "/agent/terminal-session/reconcile", server.POST, terminalSessionHandlers.HandleReconcileTerminalSessions, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-terminal-session-remove", "/agent/terminal-session/remove", server.POST, terminalSessionHandlers.HandleRemoveTerminalSession, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-sandbox-resolve-active", "/agent/sandboxes/active", server.POST, terminalSessionHandlers.HandleResolveActiveSandboxes, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-sandbox-pty-write", "/agent/sandbox-pty/write", server.POST, terminalSessionHandlers.HandleSandboxPtyWrite, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-sandbox-pty-read", "/agent/sandbox-pty/read", server.POST, terminalSessionHandlers.HandleSandboxPtyRead, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-sandbox-pty-resize", "/agent/sandbox-pty/resize", server.POST, terminalSessionHandlers.HandleSandboxPtyResize, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-sandbox-pty-signal", "/agent/sandbox-pty/signal", server.POST, terminalSessionHandlers.HandleSandboxPtySignal, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-browser-session-create", "/agent/browser-session/create", server.POST, browserSessionHandlers.HandleCreateBrowserSession, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-browser-session-update", "/agent/browser-session/update", server.POST, browserSessionHandlers.HandleUpdateBrowserSession, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-browser-session-list", "/agent/browser-session/list", server.POST, browserSessionHandlers.HandleListBrowserSessions, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-browser-session-reconcile", "/agent/browser-session/reconcile", server.POST, browserSessionHandlers.HandleReconcileBrowserSessions, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-browser-session-remove", "/agent/browser-session/remove", server.POST, browserSessionHandlers.HandleRemoveBrowserSession, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-browser-handoff-request", "/agent/browser-session/request-handoff", server.POST, browserSessionHandlers.HandleRequestBrowserHandoff, logIDWrapper, jwtWrapper, deviceIDWrapper),
		server.NewTypedHandler("agent-browser-handoff-confirm", "/agent/browser-session/confirm-handoff-control", server.POST, browserSessionHandlers.HandleConfirmBrowserHandoffControl, logIDWrapper, jwtWrapper, deviceIDWrapper),
		server.NewTypedHandler("agent-turn-diagnostics-export", "/agent/turn/diagnostics/export", server.POST, turnHandlers.HandleExportTurnDiagnostics, logIDWrapper, jwtWrapper),

		server.NewHTTPHandler("agent-conversation-list", "/agent/conversation/list", server.POST, convHandlers.HandleListConversations, logIDWrapper, jwtWrapper),
		server.NewHTTPHandler("agent-conversation-get", "/agent/conversation/get", server.POST, convHandlers.HandleGetConversation, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-conversation-search", "/agent/conversation/search", server.POST, convHandlers.HandleSearchHistory, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-conversation-search-resolve", "/agent/conversation/search/resolve", server.POST, convHandlers.HandleResolveSearchHit, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-conversation-search-source-query", "/agent/conversation/search/source/query", server.POST, convHandlers.HandleSearchSourceQuery, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-conversation-search-source-hydrate", "/agent/conversation/search/source/hydrate", server.POST, convHandlers.HandleSearchSourceHydrate, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-conversation-search-source-resolve", "/agent/conversation/search/source/resolve", server.POST, convHandlers.HandleSearchSourceResolve, logIDWrapper, jwtWrapper),
		server.NewHTTPHandler("agent-conversation-create", "/agent/conversation/create", server.POST, convHandlers.HandleCreateConversation, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-conversation-command", "/agent/conversation/command", server.POST, convHandlers.HandleConversationCommand, logIDWrapper, jwtWrapper),
		server.NewHTTPHandler("agent-conversation-update", "/agent/conversation/update", server.POST, convHandlers.HandleUpdateConversation, logIDWrapper, jwtWrapper),
		server.NewHTTPHandler("agent-conversation-archive", "/agent/conversation/archive", server.POST, convHandlers.HandleArchiveConversation, logIDWrapper, jwtWrapper),
		server.NewHTTPHandler("agent-conversation-delete-batch", "/agent/conversation/delete-batch", server.POST, convHandlers.HandleDeleteConversations, logIDWrapper, jwtWrapper),
		server.NewHTTPHandler("agent-conversation-restore", "/agent/conversation/restore", server.POST, convHandlers.HandleRestoreConversation, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-conversation-runtime-reset", "/agent/conversation/runtime/reset", server.POST, convHandlers.HandleResetConversationRuntime, logIDWrapper, jwtWrapper),
		server.NewHTTPHandler("agent-conversation-runtime-rebind", "/agent/conversation/runtime/rebind", server.POST, convHandlers.HandleRebindConversationRuntime, logIDWrapper, jwtWrapper),
		server.NewHTTPHandler("agent-conversation-messages", "/agent/conversation/messages", server.POST, convHandlers.HandleListMessages, logIDWrapper, jwtWrapper),
		server.NewHTTPHandler("agent-message-translate", "/agent/conversation/message/translate", server.POST, convHandlers.HandleSetMessageTranslation, logIDWrapper, jwtWrapper),
		server.NewHTTPHandler("agent-conversation-events", "/agent/conversation/events", server.POST, convHandlers.HandleStreamConversationEvents, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-turn-retry", "/agent/turn/retry", server.POST, revisionHandlers.HandleRetryTurn, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-turn-regenerate", "/agent/turn/regenerate", server.POST, revisionHandlers.HandleRegenerateTurn, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-message-edit-resend", "/agent/message/edit-resend", server.POST, revisionHandlers.HandleEditAndResend, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-conversation-select-branch", "/agent/conversation/select-branch", server.POST, revisionHandlers.HandleSelectActiveBranch, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-message-tombstone", "/agent/message/tombstone", server.POST, revisionHandlers.HandleTombstoneMessage, logIDWrapper, jwtWrapper),

		server.NewHTTPHandler("agent-thread-create", "/agent/thread/create", server.POST, threadHandlers.HandleCreateThread, logIDWrapper, jwtWrapper),
		server.NewHTTPHandler("agent-thread-list", "/agent/thread/list", server.POST, threadHandlers.HandleListThreads, logIDWrapper, jwtWrapper),
		server.NewHTTPHandler("agent-thread-messages", "/agent/thread/messages", server.POST, threadHandlers.HandleListThreadMessages, logIDWrapper, jwtWrapper),

		server.NewTypedHandler("agent-provider-list", "/agent/provider/list", server.POST, providerHandlers.HandleProviderList, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-provider-policy", "/agent/provider/policy", server.POST, providerHandlers.HandleProviderPolicy, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-provider-personal-list", "/agent/provider/personal/list", server.POST, providerHandlers.HandlePersonalProviderList, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-provider-personal-get", "/agent/provider/personal/get", server.POST, providerHandlers.HandlePersonalProviderGet, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-provider-get", "/agent/provider/get", server.POST, providerHandlers.HandleProviderGet, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-provider-create", "/agent/provider/create", server.POST, providerHandlers.HandleProviderCreate, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-provider-update", "/agent/provider/update", server.POST, providerHandlers.HandleProviderUpdate, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-provider-delete", "/agent/provider/delete", server.POST, providerHandlers.HandleProviderDelete, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-runtime-default-get", "/agent/provider/runtime-default", server.GET, providerHandlers.HandleGetRuntimeDefault, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-runtime-default-set", "/agent/provider/runtime-default", server.POST, providerHandlers.HandleSetRuntimeDefault, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-rail-order-get", "/agent/rail-order", server.GET, providerHandlers.HandleGetRailOrder, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-rail-order-set", "/agent/rail-order", server.POST, providerHandlers.HandleSetRailOrder, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-provider-check", "/agent/provider/check", server.POST, providerHandlers.HandleProviderCheck, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-provider-model-discover", "/agent/provider/model/discover", server.POST, providerHandlers.HandleDiscoverProviderModels, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-model-list", "/agent/model/list", server.POST, providerHandlers.HandleModelList, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-model-personal-list", "/agent/model/personal/list", server.POST, providerHandlers.HandlePersonalModelList, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-model-create", "/agent/model/create", server.POST, providerHandlers.HandleModelCreate, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-model-update", "/agent/model/update", server.POST, providerHandlers.HandleModelUpdate, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-model-available", "/agent/model/available", server.POST, providerHandlers.HandleListAvailableModels, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-credential-set", "/agent/credential/set", server.POST, providerHandlers.HandleCredentialSet, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-credential-delete", "/agent/credential/delete", server.POST, providerHandlers.HandleCredentialDelete, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-credential-status", "/agent/credential/status", server.POST, providerHandlers.HandleCredentialStatus, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-credential-resolve", "/agent/credential/resolve", server.POST, providerHandlers.HandleCredentialResolve, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-model-hide", "/agent/provider/model/hide", server.POST, providerHandlers.HandleModelHide, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-model-hidden-list", "/agent/provider/model/hidden", server.POST, providerHandlers.HandleModelHiddenList, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-runtime-profile-effective", "/agent/runtime/profile/effective", server.POST, runtimeEvidenceHandlers.HandleEffectiveRuntimeProfile, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-runtime-activity", "/agent/runtime/activity", server.POST, runtimeEvidenceHandlers.HandleRuntimeActivity, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-capability-readiness", "/agent/capability/readiness", server.POST, capabilityAuthorityHandlers.HandleReadiness, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-evaluation-benchmark-create", "/agent/evaluation/benchmark/create", server.POST, evaluationHandlers.HandleCreateBenchmark, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-evaluation-benchmark-update", "/agent/evaluation/benchmark/update", server.POST, evaluationHandlers.HandleUpdateBenchmark, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-evaluation-benchmark-delete", "/agent/evaluation/benchmark/delete", server.POST, evaluationHandlers.HandleDeleteBenchmark, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-evaluation-benchmark-list", "/agent/evaluation/benchmark/list", server.POST, evaluationHandlers.HandleListBenchmarks, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-evaluation-dataset-create", "/agent/evaluation/dataset/create", server.POST, evaluationHandlers.HandleCreateDataset, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-evaluation-dataset-update", "/agent/evaluation/dataset/update", server.POST, evaluationHandlers.HandleUpdateDataset, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-evaluation-dataset-delete", "/agent/evaluation/dataset/delete", server.POST, evaluationHandlers.HandleDeleteDataset, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-evaluation-dataset-list", "/agent/evaluation/dataset/list", server.POST, evaluationHandlers.HandleListDatasets, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-evaluation-case-create", "/agent/evaluation/case/create", server.POST, evaluationHandlers.HandleCreateTestCase, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-evaluation-case-update", "/agent/evaluation/case/update", server.POST, evaluationHandlers.HandleUpdateTestCase, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-evaluation-case-delete", "/agent/evaluation/case/delete", server.POST, evaluationHandlers.HandleDeleteTestCase, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-evaluation-case-list", "/agent/evaluation/case/list", server.POST, evaluationHandlers.HandleListTestCases, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-evaluation-run-create", "/agent/evaluation/run/create", server.POST, evaluationHandlers.HandleCreateRun, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-evaluation-run-start", "/agent/evaluation/run/start", server.POST, evaluationHandlers.HandleStartRun, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-evaluation-run-cancel", "/agent/evaluation/run/cancel", server.POST, evaluationHandlers.HandleCancelRun, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-evaluation-run-retry", "/agent/evaluation/run/retry", server.POST, evaluationHandlers.HandleRetryCases, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-evaluation-run-get", "/agent/evaluation/run/get", server.POST, evaluationHandlers.HandleGetRun, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-evaluation-run-list", "/agent/evaluation/run/list", server.POST, evaluationHandlers.HandleListRuns, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-evaluation-run-events-list", "/agent/evaluation/run/events/list", server.POST, evaluationHandlers.HandleListRunEvents, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-evaluation-run-delete", "/agent/evaluation/run/delete", server.POST, evaluationHandlers.HandleDeleteRun, logIDWrapper, jwtWrapper),

		server.NewTypedHandler("agent-collaboration-create", "/agent/collaboration/create", server.POST, orchestrationHandlers.HandleCreateCollaborationTask, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-collaboration-get", "/agent/collaboration/get", server.POST, orchestrationHandlers.HandleGetCollaborationTask, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-collaboration-list", "/agent/collaboration/list", server.POST, orchestrationHandlers.HandleListCollaborationTasks, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-collaboration-events-list", "/agent/collaboration/events/list", server.POST, orchestrationHandlers.HandleListTaskEvents, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-collaboration-cancel", "/agent/collaboration/cancel", server.POST, orchestrationHandlers.HandleCancelCollaborationTask, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-collaboration-resume", "/agent/collaboration/resume", server.POST, orchestrationHandlers.HandleResumeCollaborationTask, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-collaboration-node-submit-result", "/agent/collaboration/node/submit-result", server.POST, orchestrationHandlers.HandleSubmitCollaborationNodeResult, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-collaboration-executor-claim", "/agent/collaboration/executor/claim", server.POST, orchestrationHandlers.HandleClaimDesktopExecutorTask, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-collaboration-executor-heartbeat", "/agent/collaboration/executor/heartbeat", server.POST, orchestrationHandlers.HandleHeartbeatExecutorLease, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-collaboration-executor-release", "/agent/collaboration/executor/release", server.POST, orchestrationHandlers.HandleReleaseExecutorLease, logIDWrapper, jwtWrapper),
		server.NewHTTPHandler("agent-events-subscribe", "/agent/events/subscribe", server.POST, eventStreamHandlers.HandleSubscribe, logIDWrapper, jwtWrapper),

		// POST: protobuf body carries ListMemoriesRequest (GET + empty body leaves agent_id unset).
		server.NewTypedHandler("agent-memory-list", "/agent/memory/list", server.POST, memoryHandlers.HandleListMemories, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-memory-get", "/agent/memory/get", server.POST, memoryHandlers.HandleGetMemory, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-memory-delete", "/agent/memory/delete", server.POST, memoryHandlers.HandleDeleteMemory, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-memory-update", "/agent/memory/update", server.POST, memoryHandlers.HandleUpdateMemory, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-memory-search", "/agent/memory/search", server.POST, memoryHandlers.HandleSearchMemories, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-memory-persona", "/agent/memory/persona", server.POST, memoryHandlers.HandleGetPersona, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-memory-stats", "/agent/memory/stats", server.POST, memoryHandlers.HandleGetStats, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-memory-events", "/agent/memory/events", server.POST, memoryHandlers.HandleListEvents, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-memory-export", "/agent/memory/export", server.POST, memoryHandlers.HandleExport, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-memory-import", "/agent/memory/import", server.POST, memoryHandlers.HandleImport, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-memory-embedding-status", "/agent/memory/embedding-status", server.POST, memoryHandlers.HandleEmbeddingStatus, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-memory-reembed", "/agent/memory/reembed", server.POST, memoryHandlers.HandleReEmbed, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-memory-feedback", "/agent/memory/feedback", server.POST, memoryHandlers.HandleFeedback, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-memory-review", "/agent/memory/review", server.POST, memoryHandlers.HandleReviewMemory, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-memory-snapshot", "/agent/memory/snapshot", server.GET, memoryHandlers.HandleGetSnapshot, logIDWrapper, jwtWrapper),

		// Compatibility aliases for the Agent resource management surface.
		server.NewTypedHandler("agent-memory-list-compat", "/memory/list", server.POST, memoryHandlers.HandleListMemories, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-memory-list-compat-get", "/memory/list", server.GET, memoryHandlers.HandleListMemories, logIDWrapper, jwtWrapper),

		server.NewTypedHandler("agent-workspace-create", "/workspace/create", server.POST, workspaceHandlers.HandleCreateWorkspace, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-workspace-get", "/workspace/get", server.POST, workspaceHandlers.HandleGetWorkspace, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-workspace-list", "/workspace/list", server.POST, workspaceHandlers.HandleListWorkspaces, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-workspace-list-get", "/workspace/list", server.GET, workspaceHandlers.HandleListWorkspaces, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-workspace-update", "/workspace/update", server.POST, workspaceHandlers.HandleUpdateWorkspace, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-workspace-delete", "/workspace/delete", server.POST, workspaceHandlers.HandleDeleteWorkspace, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-workspace-files", "/workspace/files", server.POST, workspaceHandlers.HandleListFiles, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-workspace-diff", "/workspace/diff", server.POST, workspaceHandlers.HandleGetFileDiff, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-workspace-commit", "/workspace/commit", server.POST, workspaceHandlers.HandleCommitChanges, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-workspace-delete-files", "/workspace/delete-files", server.POST, workspaceHandlers.HandleDeleteFiles, logIDWrapper, jwtWrapper),

		server.NewTypedHandler("agent-offline-queue-enqueue", "/offline-queue/enqueue", server.POST, offlineQueueHandlers.HandleEnqueue, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-offline-queue-list", "/offline-queue/list", server.POST, offlineQueueHandlers.HandleListPending, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-offline-queue-list-get", "/offline-queue/list", server.GET, offlineQueueHandlers.HandleListPending, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-offline-queue-get", "/offline-queue/get", server.POST, offlineQueueHandlers.HandleGetOperation, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-offline-queue-ack", "/offline-queue/ack", server.POST, offlineQueueHandlers.HandleAckOperation, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-offline-queue-sync", "/offline-queue/sync", server.POST, offlineQueueHandlers.HandleSync, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-offline-queue-resolve", "/offline-queue/resolve", server.POST, offlineQueueHandlers.HandleResolveConflict, logIDWrapper, jwtWrapper),

		server.NewHertzHandler("agent-events-stream", "/events/stream", server.GET, eventStreamHandlers.HandleSubscribeHertz, hertzJWTWrapper),

		server.NewTypedHandler("agent-skill-list", "/agent/skill/list", server.POST, skillHandlers.HandleListSkills, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-skill-get", "/agent/skill/get", server.GET, skillHandlers.HandleGetSkill, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-skill-resource-read", "/agent/skill/resource/read", server.POST, skillHandlers.HandleReadSkillResource, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-skill-install", "/agent/skill/install", server.POST, skillHandlers.HandleInstallSkill, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-skill-update", "/agent/skill/update", server.POST, skillHandlers.HandleUpdateSkill, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-skill-delete", "/agent/skill/delete", server.POST, skillHandlers.HandleDeleteSkill, logIDWrapper, jwtWrapper),

		// Persistent user scheduled jobs (V11).
		server.NewTypedHandler("agent-scheduled-job-create", "/agent/scheduled-job/create", server.POST, scheduledJobHandlers.HandleCreateScheduledJob, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-scheduled-job-update", "/agent/scheduled-job/update", server.POST, scheduledJobHandlers.HandleUpdateScheduledJob, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-scheduled-job-delete", "/agent/scheduled-job/delete", server.POST, scheduledJobHandlers.HandleDeleteScheduledJob, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-scheduled-job-list", "/agent/scheduled-job/list", server.POST, scheduledJobHandlers.HandleListScheduledJobs, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-scheduled-job-get", "/agent/scheduled-job/get", server.POST, scheduledJobHandlers.HandleGetScheduledJob, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-scheduled-job-toggle", "/agent/scheduled-job/toggle", server.POST, scheduledJobHandlers.HandleToggleScheduledJob, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-scheduled-job-trigger", "/agent/scheduled-job/trigger", server.POST, scheduledJobHandlers.HandleTriggerScheduledJob, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-scheduled-job-runs-list", "/agent/scheduled-job/runs/list", server.POST, scheduledJobHandlers.HandleListScheduledJobRuns, logIDWrapper, jwtWrapper),

		// Growth Dashboard endpoints.
		server.NewTypedHandler("agent-growth-snapshot", "/agent/growth/snapshot", server.POST, growthHandlers.HandleGetGrowthSnapshot, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-growth-audit", "/agent/growth/audit", server.GET, growthHandlers.HandleGetAuditLog, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-growth-feedback", "/agent/growth/feedback", server.POST, growthHandlers.HandleRecordFeedback, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-growth-feedback-turn-list", "/agent/growth/feedback/turn/list", server.POST, growthHandlers.HandleListTurnFeedback, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-growth-memory-rollback", "/agent/growth/memory/rollback", server.POST, growthHandlers.HandleMemoryRollback, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-growth-memory-snapshots", "/agent/growth/memory/snapshots", server.GET, growthHandlers.HandleListMemorySnapshots, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-growth-memory-delete", "/agent/growth/memory/delete", server.POST, growthHandlers.HandleDeleteMemory, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-growth-memory-freeze", "/agent/growth/memory/freeze", server.POST, growthHandlers.HandleFreezeMemory, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-growth-skill-rollback", "/agent/growth/skill/rollback", server.POST, growthHandlers.HandleSkillRollback, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-growth-skill-versions", "/agent/growth/skill/versions", server.GET, growthHandlers.HandleListSkillVersions, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-growth-skill-toggle", "/agent/growth/skill/toggle", server.POST, growthHandlers.HandleToggleSkill, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-growth-feedback-history", "/agent/growth/feedback/history", server.GET, growthHandlers.HandleGetFeedbackHistory, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-growth-diagnostic", "/agent/growth/diagnostic", server.GET, growthHandlers.HandleGetDiagnostic, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-growth-diagnostic-clear", "/agent/growth/diagnostic/clear", server.POST, growthHandlers.HandleClearSuspectedItem, logIDWrapper, jwtWrapper),

		// Dogfood self-verification endpoint.
		server.NewTypedHandler("agent-dogfood-run", "/agent/dogfood/run", server.POST, dogfoodHandlers.HandleRunDogfood, logIDWrapper, jwtWrapper),

		// Scheduler — autonomous learning control.
		server.NewTypedHandler("agent-scheduler-start", "/agent/scheduler/start", server.POST, schedulerHandlers.HandleStart, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-scheduler-stop", "/agent/scheduler/stop", server.POST, schedulerHandlers.HandleStop, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-scheduler-status", "/agent/scheduler/status", server.GET, schedulerHandlers.HandleStatus, logIDWrapper, jwtWrapper),
		server.NewTypedHandler("agent-scheduler-add-job", "/agent/scheduler/add-job", server.POST, schedulerHandlers.HandleAddJob, logIDWrapper, jwtWrapper),

		// Ecosystem: Agent Groups (M11 localStorage→Station migration).
		server.NewHTTPHandler("ecosystem-group-create", "/agent/ecosystem/group/create", server.POST, ecosystemHandlers.HandleCreateAgentGroup, logIDWrapper, jwtWrapper),
		server.NewHTTPHandler("ecosystem-group-update", "/agent/ecosystem/group/update", server.POST, ecosystemHandlers.HandleUpdateAgentGroup, logIDWrapper, jwtWrapper),
		server.NewHTTPHandler("ecosystem-group-delete", "/agent/ecosystem/group/delete", server.POST, ecosystemHandlers.HandleDeleteAgentGroup, logIDWrapper, jwtWrapper),
		server.NewHTTPHandler("ecosystem-group-list", "/agent/ecosystem/group/list", server.POST, ecosystemHandlers.HandleListAgentGroups, logIDWrapper, jwtWrapper),

		// Ecosystem: Topic Comments.
		server.NewHTTPHandler("ecosystem-comment-create", "/agent/ecosystem/comment/create", server.POST, ecosystemHandlers.HandleCreateTopicComment, logIDWrapper, jwtWrapper),
		server.NewHTTPHandler("ecosystem-comment-delete", "/agent/ecosystem/comment/delete", server.POST, ecosystemHandlers.HandleDeleteTopicComment, logIDWrapper, jwtWrapper),
		server.NewHTTPHandler("ecosystem-comment-list", "/agent/ecosystem/comment/list", server.POST, ecosystemHandlers.HandleListTopicComments, logIDWrapper, jwtWrapper),

		// Agent Tasks: user-created single-agent task lifecycle (O3).
		server.NewHTTPHandler("agent-task-create", "/agent/task/create", server.POST, agentTaskHandlers.HandleCreateTask, logIDWrapper, jwtWrapper),
		server.NewHTTPHandler("agent-task-list", "/agent/task/list", server.POST, agentTaskHandlers.HandleListTasks, logIDWrapper, jwtWrapper),
		server.NewHTTPHandler("agent-task-status", "/agent/task/status", server.POST, agentTaskHandlers.HandleUpdateTaskStatus, logIDWrapper, jwtWrapper),
		server.NewHTTPHandler("agent-task-archive", "/agent/task/archive", server.POST, agentTaskHandlers.HandleArchiveTask, logIDWrapper, jwtWrapper),
		server.NewHTTPHandler("agent-task-restore", "/agent/task/restore", server.POST, agentTaskHandlers.HandleRestoreTask, logIDWrapper, jwtWrapper),
		server.NewHTTPHandler("agent-task-delete", "/agent/task/delete", server.POST, agentTaskHandlers.HandleDeleteTask, logIDWrapper, jwtWrapper),
		server.NewHTTPHandler("agent-task-subtask-add", "/agent/task/subtask/add", server.POST, agentTaskHandlers.HandleAddSubtask, logIDWrapper, jwtWrapper),
		server.NewHTTPHandler("agent-task-subtask-complete", "/agent/task/subtask/complete", server.POST, agentTaskHandlers.HandleCompleteSubtask, logIDWrapper, jwtWrapper),
		server.NewHTTPHandler("agent-unified-work-list", "/agent/unified-work/list", server.POST, unifiedWorkHandlers.HandleListUnifiedWorkItems, logIDWrapper, jwtWrapper),
	}
	if capabilityAcceptanceScenarios != nil {
		scenarioHandlers := handler.NewCapabilityAcceptanceScenarioHandlers(
			capabilityAcceptanceScenarios,
		)
		handlers = append(
			handlers,
			server.NewTypedHandler(
				"agent-capability-acceptance-scenario-prepare",
				"/agent/capability/acceptance/scenario/prepare",
				server.POST,
				scenarioHandlers.HandlePrepare,
				logIDWrapper,
				jwtWrapper,
			),
			server.NewTypedHandler(
				"agent-capability-acceptance-scenario-arm",
				"/agent/capability/acceptance/scenario/arm",
				server.POST,
				scenarioHandlers.HandleArmExecutorHook,
				logIDWrapper,
				jwtWrapper,
			),
			server.NewTypedHandler(
				"agent-capability-acceptance-scenario-wait",
				"/agent/capability/acceptance/scenario/wait",
				server.POST,
				scenarioHandlers.HandleWaitBarrier,
				logIDWrapper,
				jwtWrapper,
			),
			server.NewTypedHandler(
				"agent-capability-acceptance-scenario-reach",
				"/agent/capability/acceptance/scenario/reach",
				server.POST,
				scenarioHandlers.HandleReachExecutorBarrier,
				logIDWrapper,
				jwtWrapper,
			),
			server.NewTypedHandler(
				"agent-capability-acceptance-scenario-release",
				"/agent/capability/acceptance/scenario/release",
				server.POST,
				scenarioHandlers.HandleReleaseBarrier,
				logIDWrapper,
				jwtWrapper,
			),
			server.NewTypedHandler(
				"agent-capability-acceptance-scenario-clock-advance",
				"/agent/capability/acceptance/scenario/clock/advance",
				server.POST,
				scenarioHandlers.HandleAdvanceClock,
				logIDWrapper,
				jwtWrapper,
			),
			server.NewTypedHandler(
				"agent-capability-acceptance-scenario-interrupt",
				"/agent/capability/acceptance/scenario/interrupt",
				server.POST,
				scenarioHandlers.HandleInterruptWorker,
				logIDWrapper,
				jwtWrapper,
			),
			server.NewTypedHandler(
				"agent-capability-acceptance-scenario-cleanup",
				"/agent/capability/acceptance/scenario/cleanup",
				server.POST,
				scenarioHandlers.HandleCleanup,
				logIDWrapper,
				jwtWrapper,
			),
		)
	}
	return prefixHandlers(s.opts.Path, handlers)
}

func prefixHandlers(base string, handlers []server.Handler) []server.Handler {
	base = strings.TrimRight(base, "/")
	if base == "" {
		return handlers
	}
	out := make([]server.Handler, 0, len(handlers))
	for _, h := range handlers {
		out = append(out, server.NewHandler(
			h.Name(),
			base+h.Path(),
			h.Method(),
			h.Type(),
			h.Handler(),
			h.Wrappers()...,
		))
	}
	return out
}

func memoryServiceOptionsFromConfig() []service.MemoryServiceOption {
	embedding := agentOptions.Peers.Node.Server.Subserver.Agent.Memory.Embedding
	if embedding.ProviderID == "" {
		return nil
	}
	return []service.MemoryServiceOption{
		service.WithMemoryEmbeddingProvider(
			service.NewProviderMemoryEmbeddingProvider(
				embedding.ProviderID,
				embedding.Model,
				embedding.Dimensions,
			),
		),
	}
}

func NewAgentSubServer(opts ...option.Option) server.Subserver {
	return &agentSubServer{
		opts:   option.GetOptions(opts...).Ctx().Value(serverOptionsKey{}).(*Options),
		addrs:  []string{},
		status: server.StatusStopped,
	}
}
