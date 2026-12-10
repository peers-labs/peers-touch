package persistence

// AllModels returns all GORM models for AutoMigrate registration.
// 2026-04-11 — Added MemorySnapshot and SkillVersion for rollback support.
// 2026-04-11 — Added GrowthEvent and UserFeedback for Growth Dashboard.
// 2026-04-11 — Added SuspectedItem and DiagnosticReport for growth diagnostic.
// 2026-06-26 — Added AgentOfflineOp for offline operation queue.
// 2026-06-30 — Added TaskRun/ExecutionStep/ExecutorLease/TaskCheckpoint for chat root task.
// 2026-07-04 — Added InterruptRequest for durable interrupt lifecycle state.
// 2026-07-04 — Added TaskArtifact for durable artifact evidence indexing.
// 2026-07-04 — Added TaskGatePlan for durable Station-owned gate plans.
// 2026-07-04 — Added TaskGateResult for durable gate result query indexing.
// 2026-07-04 — Added TaskArtifactBlob for Station-owned artifact body storage.
// 2026-07-04 — Added TaskProviderPlan for durable Station-owned provider plans.
// 2026-07-04 — Added ProjectBlocker/ProjectResidualRisk for Station-owned acceptance query indexes.
// 2026-07-04 — Added ProjectState for Station-owned Project/Milestone state query index.
// 2026-07-04 — Added AcceptancePredicate for Station-owned acceptance registry/query index.
// 2026-07-04 — Added AtelierMilestone/AtelierTaskGraph indexes for Station-owned project structure projection.
// 2026-07-04 — Added AtelierPolicy/AtelierDefect indexes for Station-owned project policy projection.
// 2026-07-05 — Added DirectRun for Station-owned direct model runtime records.
// 2026-07-05 — Added TaskBudgetUsage for Station-owned budget usage evidence indexing.
// 2026-08-14 — Added Ecosystem Agent Group and Topic Comment persistence for M11.
// 2026-08-16 — Added AgentThread for R11 durable conversation Thread (sub-conversation) support.
// 2026-08-16 — Added AgentTask for O3 user-created single-agent task lifecycle (localStorage→Station).
// 2026-09-17 — Added AgentPackageImportReceipt for atomic package import replay.
// 2026-09-17 — Added the Station-owned Evaluation aggregate and removed the
// legacy ecosystem evaluation dataset authority.
// 2026-10-25 — Added ScheduledJob/ScheduledJobRun for the single
// Station-authoritative user-visible scheduler (V11).
// 2026-10-26 — Added BotInboundTurn for the durable bot↔Agent turn
// projection (AUD-10).
// 2026-12-08 — Added ProviderPluginInstallation for the managed external
// Provider plugin lifecycle ledger (PPL-20261208).
func AllModels() []interface{} {
	return []interface{}{
		&Agent{},
		&AgentHook{},
		&AgentHookRun{},
		&AgentPackageImportReceipt{},
		&CapabilityManifest{},
		&CapabilityManifestCommand{},
		&AgentCapabilityBinding{},
		&CapabilityBindingCommand{},
		&CapabilityReadinessSnapshot{},
		&CapabilityBackfillRun{},
		&AgentWorkspaceSandbox{},
		&ConnectorResourceManifest{},
		&ConnectorManifestCommand{},
		&KnowledgeResourceHead{},
		&KnowledgeResourceRevision{},
		&KnowledgeContentRevision{},
		&KnowledgeDescriptorCommand{},
		&CapabilityOperation{},
		&CapabilityOperationCommand{},
		&CapabilityOperationEvent{},
		&CapabilityOperationEventRejection{},
		&CapabilityOperationOutbox{},
		&CapabilityOperationLease{},
		&CapabilityCleanupLease{},
		&McpServer{},
		&McpServerRevision{},
		&McpServerCommand{},
		&Conversation{},
		&ContextWindow{},
		&ExternalRuntimeResetCommand{},
		&AgentMessage{},
		&TurnAttempt{},
		&ToolCall{},
		&ClientCapabilityLease{},
		&ToolBatch{},
		&ToolDecisionCommand{},
		&ToolDispatchOutbox{},
		&ReceiptRecoveryCredential{},
		&ClientCapabilityCommand{},
		&ToolReceiptAttempt{},
		&ToolResult{},
		&ToolContinuation{},
		&RevisionCommand{},
		&AgentThread{},
		&AgentTask{},
		&Memory{},
		&MemoryEvent{},
		&MemorySnapshot{},
		&Skill{},
		&SkillVersion{},
		&SkillResource{},
		&ImmutableContentBlob{},
		&Review{},
		&Credential{},
		&AgentProvider{},
		&ProviderPluginInstallation{},
		&ProviderPluginEnrollmentToken{},
		&CLIProfileDefault{},
		&ProviderAccessGrant{},
		&ProviderPolicy{},
		&AgentTurn{},
		&TurnArtifact{},
		&AgentTurnTodo{},
		&TurnQueueEntry{},
		&AgentTurnAmendment{},
		&AgentTurnDirection{},
		&LogicalArtifact{},
		&ArtifactVersion{},
		&ArtifactVersionBody{},
		&ArtifactFeedback{},
		&ArtifactCheck{},
		&ArtifactAcceptance{},
		&TerminalSession{},
		&BrowserSession{},
		&TurnTrace{},
		&ScheduledJob{},
		&ScheduledJobRun{},
		&BotInboundTurn{},
		&AgentRuntimeDefault{},
		&GrowthEvent{},
		&UserFeedback{},
		&SuspectedItem{},
		&DiagnosticReport{},
		&AgentWorkspace{},
		&AgentWorkspaceFile{},
		&AgentKnowledgeBinding{},
		&AgentOfflineOp{},
		&CollaborationTask{},
		&CollaborationTaskNode{},
		&TaskEvent{},
		&TurnEvent{},
		&InterruptRequest{},
		&TaskArtifact{},
		&TaskArtifactBlob{},
		&TaskBudgetUsage{},
		&TaskProviderPlan{},
		&DirectRun{},
		&ProjectState{},
		&AcceptancePredicate{},
		&AtelierMilestone{},
		&AtelierTaskGraphNode{},
		&AtelierTaskGraphEdge{},
		&AtelierPolicy{},
		&AtelierPolicyRule{},
		&AtelierDefect{},
		&ProjectBlocker{},
		&ProjectResidualRisk{},
		&TaskGatePlan{},
		&TaskGateResult{},
		&TaskRun{},
		&ExecutionStep{},
		&ExecutorLease{},
		&TaskCheckpoint{},
		&AgentModel{},
		&EcosystemAgentGroup{},
		&EcosystemTopicComment{},
		&EvaluationBenchmark{},
		&EvaluationDataset{},
		&EvaluationTestCase{},
		&EvaluationRun{},
		&EvaluationRunCase{},
		&EvaluationCaseAttempt{},
		&EvaluationResult{},
		&EvaluationRunEvent{},
		&EvaluationCommand{},
		&ToolArtifact{},
	}
}
