package externalruntime

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"strings"
	"sync"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli"
)

type ActivityKind string

const (
	ActivityRuntimeHomeCreated ActivityKind = "runtime_home_created"
	ActivityProcessStarted     ActivityKind = "process_started"
	ActivitySessionCreated     ActivityKind = "session_created"
	ActivitySessionResumed     ActivityKind = "session_resumed"
)

type ExecuteRequest struct {
	ActorPTID        string
	AgentID          string
	ConversationID   string
	RuntimeProfileID string
	RuntimeHomeRef   string
	SessionID        string
	SessionEpoch     uint64
	Prompt           string
	Native           *cli.NativeTaskRequest
	Plugin           *PluginTask
	Workspace        *WorkspaceExecution
}

type ExecuteResult struct {
	SessionID string
	Content   string
	Streamed  bool
}

type CleanupRequest struct {
	RuntimeHomeRef                  string
	SessionID                       string
	Native                          bool
	Ephemeral                       bool
	ActorPTID, AgentID              string
	ConversationID, SourceAttemptID string
	Location                        *model.NativeExecutionLocation
	Workspace                       *WorkspaceExecution
	Recoveries                      []*cli.NativeRecoveryTicket
	RecoveryConfirmed               func(context.Context, string) error
}

type DeltaSink func(context.Context, Delta) error
type SessionSink func(context.Context, string) error
type ActivitySink func(ActivityKind)

type Manager struct {
	config          Config
	cli             *cli.Executor
	workspaceStream WorkspaceStreamOwner
	// Only live, bounded helper pipes. Conversation/attempt persistence and
	// the location's original ResourceRegistry remain their existing owners.
	devicePipesMu sync.Mutex
	devicePipes   map[string]*nativeDevicePipe
}

func NewNativeManager(executor *cli.Executor) *Manager {
	return &Manager{cli: executor}
}

func (m *Manager) SetCLIExecutor(executor *cli.Executor)         { m.cli = executor }
func (m *Manager) SetWorkspaceStream(owner WorkspaceStreamOwner) { m.workspaceStream = owner }

func (m *Manager) LegacyAvailable() bool { return m != nil && m.config.available() }

func NewManager(config Config) (*Manager, error) {
	normalized, err := normalizeConfig(config)
	if err != nil {
		return nil, err
	}
	return &Manager{config: normalized}, nil
}

func NewManagerFromEnvironment() (*Manager, error) {
	config, err := ConfigFromEnvironment()
	if err != nil {
		return nil, err
	}
	return NewManager(config)
}

func (m *Manager) Available() bool {
	return m != nil && (m.LegacyAvailable() || m.cli != nil)
}

func (m *Manager) Execute(
	ctx context.Context,
	request ExecuteRequest,
	deltaSink DeltaSink,
	sessionSink SessionSink,
	activitySink ActivitySink,
) (*ExecuteResult, error) {
	if !m.Available() {
		return nil, &ExecutionError{Kind: FailureUnavailable}
	}
	if err := validateExecuteRequest(request); err != nil {
		return nil, err
	}
	if request.Native != nil {
		return m.executeNative(ctx, request, deltaSink, sessionSink, activitySink)
	}
	if !m.LegacyAvailable() {
		return nil, &ExecutionError{Kind: FailureUnavailable}
	}
	home, err := resolveRuntimeHome(m.config.RuntimeRoot, request.RuntimeHomeRef)
	if err != nil {
		return nil, err
	}
	created, err := ensurePrivateDirectory(home)
	if err != nil {
		return nil, &ExecutionError{Kind: FailureStart, Cause: err}
	}
	if created && activitySink != nil {
		activitySink(ActivityRuntimeHomeCreated)
	}

	resuming := strings.TrimSpace(request.SessionID) != ""
	argv := m.config.StartArgv
	if resuming {
		argv = m.config.ResumeArgv
	}
	return m.run(
		ctx,
		substituteArgv(argv, request.SessionID, home),
		home,
		request,
		resuming,
		deltaSink,
		sessionSink,
		activitySink,
	)
}

func (m *Manager) Cleanup(ctx context.Context, request CleanupRequest) error {
	if !m.Available() {
		return &ExecutionError{Kind: FailureUnavailable}
	}
	if request.Native {
		if request.Location != nil &&
			request.Location.Kind != model.NativeExecutionLocationKind_NATIVE_EXECUTION_LOCATION_KIND_STATION_PRIVATE {
			return m.cleanupNativeWorkspace(ctx, request)
		}
		home, err := m.nativeHome(request.RuntimeHomeRef)
		if err != nil {
			return err
		}
		for _, ticket := range request.Recoveries {
			recoveryHome, err := m.nativeHome(ticket.HomeRef)
			if err != nil {
				return &ExecutionError{Kind: FailureCleanup, Cause: err}
			}
			if !ticket.ShutdownConfirmed {
				if err := cli.RecoverNativeInvocation(ctx, recoveryHome, ticket); err != nil {
					return &ExecutionError{Kind: FailureCleanup, Cause: err}
				}
				if request.RecoveryConfirmed != nil {
					if err := request.RecoveryConfirmed(ctx, ticket.ID); err != nil {
						return &ExecutionError{Kind: FailureCleanup, Cause: err}
					}
				}
				ticket.ShutdownConfirmed = true
			}
			if ticket.HomeRef != request.RuntimeHomeRef {
				if err := os.RemoveAll(recoveryHome); err != nil {
					return &ExecutionError{Kind: FailureCleanup, Cause: err}
				}
			}
		}
		// Native state belongs to this execution home. Reset must not ask a
		// different CLI account to remove the selected session.
		if request.Ephemeral {
			return os.RemoveAll(home)
		}
		return cli.ResetNativeState(home)
	}
	home, err := resolveRuntimeHome(m.config.RuntimeRoot, request.RuntimeHomeRef)
	if err != nil {
		return err
	}
	workDir := home
	if _, err := os.Stat(home); os.IsNotExist(err) {
		if _, err := ensurePrivateDirectory(m.config.RuntimeRoot); err != nil {
			return &ExecutionError{Kind: FailureCleanup, Cause: err}
		}
		workDir = m.config.RuntimeRoot
	} else if err != nil {
		return &ExecutionError{Kind: FailureCleanup, Cause: err}
	}
	if strings.TrimSpace(request.SessionID) != "" {
		if err := m.runCleanup(
			ctx,
			substituteArgv(m.config.ResetArgv, request.SessionID, home),
			workDir,
			request,
		); err != nil {
			return err
		}
	}
	if err := os.RemoveAll(home); err != nil {
		return &ExecutionError{Kind: FailureCleanup, Cause: err}
	}
	return nil
}

func (m *Manager) run(
	ctx context.Context,
	argv []string,
	home string,
	request ExecuteRequest,
	resuming bool,
	deltaSink DeltaSink,
	sessionSink SessionSink,
	activitySink ActivitySink,
) (*ExecuteResult, error) {
	env := append(
		restrictedEnv(),
		"PEERS_TOUCH_AGENT_ID="+request.AgentID,
		"PEERS_TOUCH_CONVERSATION_ID="+request.ConversationID,
		"PEERS_TOUCH_RUNTIME_PROFILE_ID="+request.RuntimeProfileID,
		"PEERS_TOUCH_EXTERNAL_SESSION_EPOCH="+fmt.Sprintf("%d", request.SessionEpoch),
		"PEERS_TOUCH_EXTERNAL_RUNTIME_HOME="+home,
	)
	launch := cli.ProcessRequest{
		Command: argv, Workspace: home, Environment: env, Input: &request.Prompt,
		Timeout: m.config.Timeout, TerminationGrace: m.config.TerminationGrace,
		Started: func() {
			if activitySink != nil {
				activitySink(ActivityProcessStarted)
			}
		},
	}
	var result streamResult
	processResult, err := cli.RunProcess(ctx, launch, func(execCtx context.Context, stdout io.Reader) error {
		var streamErr error
		result, streamErr = consumeEvents(execCtx, stdout, request.SessionID, resuming,
			deltaSink, sessionSink, activitySink)
		return streamErr
	})
	if err != nil {
		var runtimeErr *ExecutionError
		if errors.As(err, &runtimeErr) || ctx.Err() != nil {
			return nil, err
		}
		if resuming && processResult != nil && resumeUnavailableText(processResult.Stderr) {
			return nil, &ExecutionError{Kind: FailureResumeUnavailable, Cause: err}
		}
		return nil, mapProcessError(err)
	}
	switch {
	case !result.completed:
		return nil, &ExecutionError{Kind: FailureOutput,
			Cause: errors.New("external runtime did not report task completion")}
	case !result.sessionPersisted || result.sessionID == "":
		return nil, &ExecutionError{
			Kind:  FailureOutput,
			Cause: errors.New("external runtime did not establish a session"),
		}
	case strings.TrimSpace(result.content.String()) == "":
		return nil, &ExecutionError{Kind: FailureEmptyResponse}
	default:
		return &ExecuteResult{
			SessionID: result.sessionID,
			Content:   result.content.String(),
			Streamed:  result.streamed,
		}, nil
	}
}

type streamResult struct {
	sessionID        string
	sessionPersisted bool
	sessionObserved  bool
	content          strings.Builder
	streamed         bool
	completed        bool
}

func consumeEvents(
	ctx context.Context,
	stdout io.Reader,
	expectedSessionID string,
	resuming bool,
	deltaSink DeltaSink,
	sessionSink SessionSink,
	activitySink ActivitySink,
) (streamResult, error) {
	return consumeRuntimeEvents(ctx, stdout, expectedSessionID, resuming, true,
		func(line string) (normalizedEvent, error) { return normalizeEvent(ctx, line) },
		deltaSink, sessionSink, activitySink)
}

func consumeRuntimeEvents(
	ctx context.Context, stdout io.Reader, expectedSessionID string, resuming, requireSession bool,
	normalize func(string) (normalizedEvent, error),
	deltaSink DeltaSink, sessionSink SessionSink, activitySink ActivitySink,
) (streamResult, error) {
	result := streamResult{
		sessionID:        strings.TrimSpace(expectedSessionID),
		sessionPersisted: resuming,
	}
	totalBytes := 0
	eventCount := 0
	scanner := bufio.NewScanner(stdout)
	scanner.Buffer(make([]byte, 4096), maxOutputLineBytes)
	for scanner.Scan() {
		if ctx.Err() != nil {
			break
		}
		eventCount++
		totalBytes += len(scanner.Bytes()) + 1
		if eventCount > maxEventCount || totalBytes > maxOutputBytes {
			return result, &ExecutionError{
				Kind:  FailureOutput,
				Cause: errors.New("external runtime output exceeded its bound"),
			}
		}
		line := strings.TrimSpace(scanner.Text())
		if line == "" {
			continue
		}
		event, err := normalize(line)
		if err != nil {
			return result, &ExecutionError{Kind: FailureOutput, Cause: err}
		}
		if result.completed {
			return result, &ExecutionError{Kind: FailureOutput,
				Cause: errors.New("external runtime emitted an event after task completion")}
		}
		if err := acceptSessionEvent(
			ctx,
			&result,
			event.sessionID,
			sessionSink,
			activitySink,
		); err != nil {
			return result, err
		}
		if event.failureCode != "" {
			kind := FailureExit
			if resuming && event.failureCode == "resume_unavailable" {
				kind = FailureResumeUnavailable
			}
			return result, &ExecutionError{
				Kind:  kind,
				Cause: errors.New(event.failureCode),
			}
		}
		result.completed = event.terminal
		if event.delta == nil {
			continue
		}
		if requireSession && !result.sessionPersisted {
			return result, &ExecutionError{
				Kind: FailureOutput,
				Cause: errors.New(
					"external runtime emitted output before establishing a session",
				),
			}
		}
		if event.terminal &&
			event.delta.Type == "text" &&
			result.content.Len() > 0 {
			if event.delta.Content == "" ||
				(event.terminalSummary && strings.HasSuffix(result.content.String(), event.delta.Content)) {
				continue
			}
			if event.delta.Content != result.content.String() {
				return result, &ExecutionError{Kind: FailureOutput,
					Cause: errors.New("external runtime completed content differs from streamed content")}
			}
			continue
		}
		if event.delta.Type == "text" {
			result.content.WriteString(event.delta.Content)
		}
		if deltaSink != nil {
			if err := deltaSink(ctx, *event.delta); err != nil {
				return result, err
			}
			result.streamed = true
		}
	}
	if err := ctx.Err(); err != nil {
		return result, err
	}
	if err := scanner.Err(); err != nil {
		return result, &ExecutionError{Kind: FailureOutput, Cause: err}
	}
	return result, nil
}

func acceptSessionEvent(
	ctx context.Context,
	result *streamResult,
	sessionID string,
	sessionSink SessionSink,
	activitySink ActivitySink,
) error {
	if sessionID == "" {
		return nil
	}
	if result.sessionID != "" && sessionID != result.sessionID {
		return &ExecutionError{
			Kind:  FailureOutput,
			Cause: errors.New("external runtime changed the bound session"),
		}
	}
	if result.sessionObserved {
		return nil
	}
	alreadyPersisted := result.sessionPersisted
	if sessionSink == nil && !alreadyPersisted {
		return &ExecutionError{
			Kind:  FailureOutput,
			Cause: errors.New("external runtime session sink is unavailable"),
		}
	}
	if sessionSink != nil {
		if err := sessionSink(ctx, sessionID); err != nil {
			return err
		}
	}
	result.sessionID, result.sessionPersisted, result.sessionObserved = sessionID, true, true
	if activitySink != nil {
		kind := ActivitySessionCreated
		if alreadyPersisted {
			kind = ActivitySessionResumed
		}
		activitySink(kind)
	}
	return nil
}

func (m *Manager) runCleanup(
	ctx context.Context,
	argv []string,
	home string,
	request CleanupRequest,
) error {
	env := append(
		restrictedEnv(),
		"PEERS_TOUCH_EXTERNAL_SESSION_ID="+request.SessionID,
		"PEERS_TOUCH_EXTERNAL_RUNTIME_HOME="+home,
	)
	output := &boundedCapture{limit: maxStderrCaptureLen}
	result, err := cli.RunProcess(ctx, cli.ProcessRequest{
		Command: argv, Workspace: home, Environment: env,
		Timeout: m.config.Timeout, TerminationGrace: m.config.TerminationGrace,
	}, func(_ context.Context, stdout io.Reader) error {
		_, err := io.Copy(output, stdout)
		return err
	})
	if err != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		mapped := mapProcessError(err)
		if mapped.Kind == FailureTimeout {
			return mapped
		}
		var processErr *cli.ExecutionError
		alreadyGone := errors.As(err, &processErr) && processErr.Kind == cli.FailureExit &&
			(resumeUnavailableText(output.String()) || (result != nil && resumeUnavailableText(result.Stderr)))
		if !alreadyGone {
			mapped.Kind = FailureCleanup
			return mapped
		}
	}
	return nil
}

func validateExecuteRequest(request ExecuteRequest) error {
	if strings.TrimSpace(request.ActorPTID) == "" ||
		strings.TrimSpace(request.AgentID) == "" ||
		strings.TrimSpace(request.ConversationID) == "" ||
		strings.TrimSpace(request.RuntimeProfileID) == "" ||
		strings.TrimSpace(request.RuntimeHomeRef) == "" ||
		request.SessionEpoch == 0 ||
		strings.TrimSpace(request.Prompt) == "" {
		return &ExecutionError{Kind: FailureInvalidConfig}
	}
	if request.Native != nil && request.Native.Recovery != nil {
		if request.Native.ActorPTID != request.ActorPTID ||
			request.Native.AgentID != request.AgentID || request.Native.ConversationID != request.ConversationID {
			return &ExecutionError{Kind: FailureInvalidConfig}
		}
		if err := cli.ValidateNativeRecoveryTask(request.Native, request.RuntimeHomeRef); err != nil {
			return &ExecutionError{Kind: FailureInvalidConfig, Cause: err}
		}
	}
	return nil
}

func mapProcessError(err error) *ExecutionError {
	mapped := &ExecutionError{Kind: FailureExit, Cause: err}
	var processErr *cli.ExecutionError
	if errors.As(err, &processErr) {
		mapped.ExitCode = processErr.ExitCode
		switch processErr.Kind {
		case cli.FailureInvalidCommand:
			mapped.Kind = FailureInvalidConfig
		case cli.FailureStart:
			mapped.Kind = FailureStart
		case cli.FailureTimeout:
			mapped.Kind = FailureTimeout
		case cli.FailureOutput:
			mapped.Kind = FailureOutput
		case cli.FailureCleanup:
			mapped.Kind = FailureCleanup
		}
	} else if errors.Is(err, context.DeadlineExceeded) {
		mapped.Kind = FailureTimeout
	}
	return mapped
}

type boundedCapture struct {
	value strings.Builder
	limit int
}

func (capture *boundedCapture) Write(value []byte) (int, error) {
	remaining := capture.limit - capture.value.Len()
	if remaining > 0 {
		if len(value) > remaining {
			_, _ = capture.value.Write(value[:remaining])
		} else {
			_, _ = capture.value.Write(value)
		}
	}
	return len(value), nil
}

func (capture *boundedCapture) String() string {
	return capture.value.String()
}
