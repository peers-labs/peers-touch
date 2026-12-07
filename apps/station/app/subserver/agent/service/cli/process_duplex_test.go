//go:build !windows

package cli

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestRunProcessInteractiveInputWaitsForActualResponse(t *testing.T) {
	workspace := t.TempDir()
	replies := make(chan string)
	var producerExited atomic.Bool
	var observed []string
	_, err := RunProcess(context.Background(), ProcessRequest{
		Command: []string{"sh", "-c", `
printf 'permission:original\n'
IFS= read -r decision
if [ "$decision" != "allow:original" ]; then exit 17; fi
printf 'authorized' > authorized
printf 'result:original\n'
IFS= read -r acknowledgement
if [ "$acknowledgement" != "accepted:original" ]; then exit 18; fi
printf 'completed\n'
`},
		Workspace: workspace, Timeout: 3 * time.Second,
		InputStream: func(ctx context.Context, stdin io.Writer) error {
			defer producerExited.Store(true)
			for {
				select {
				case reply := <-replies:
					if _, err := io.WriteString(stdin, reply+"\n"); err != nil {
						return err
					}
				case <-ctx.Done():
					return ctx.Err()
				}
			}
		},
		AfterExit: func() error {
			if !producerExited.Load() {
				t.Error("cleanup ran before input producer exited")
			}
			return nil
		},
	}, func(ctx context.Context, stdout io.Reader) error {
		scanner := bufio.NewScanner(stdout)
		for scanner.Scan() {
			line := scanner.Text()
			observed = append(observed, line)
			var reply string
			switch line {
			case "permission:original":
				if _, err := os.Stat(filepath.Join(workspace, "authorized")); !os.IsNotExist(err) {
					return fmt.Errorf("child executed before a decision")
				}
				reply = "allow:original"
			case "result:original":
				body, err := os.ReadFile(filepath.Join(workspace, "authorized"))
				if err != nil || string(body) != "authorized" {
					return fmt.Errorf("child did not consume the exact response")
				}
				reply = "accepted:original"
			case "completed":
				continue
			default:
				return fmt.Errorf("unexpected child output")
			}
			select {
			case replies <- reply:
			case <-ctx.Done():
				return ctx.Err()
			}
		}
		return scanner.Err()
	})
	if err != nil || !producerExited.Load() ||
		strings.Join(observed, ",") != "permission:original,result:original,completed" {
		t.Fatalf("interactive exchange did not finish: events=%v error=%v", observed, err)
	}
}

func TestRunProcessInteractiveInputJoinsEveryExit(t *testing.T) {
	for _, cause := range []string{"consumer", "cancel", "deadline", "producer", "exit", "cleanup"} {
		t.Run(cause, func(t *testing.T) {
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			inputExited := make(chan struct{})
			consumerFailure := errors.New("native protocol rejected")
			producerFailure := errors.New("native response serialization failed")
			cleanupFailure := errors.New("native daemon did not stop")
			cleaned := false
			command := "printf ready; cat >/dev/null"
			if cause == "exit" {
				command = "printf ready; exit 7"
			}
			timeout := 2 * time.Second
			if cause == "deadline" {
				timeout = 100 * time.Millisecond
			}
			started := time.Now()
			_, err := RunProcess(ctx, ProcessRequest{
				Command: []string{"sh", "-c", command}, Workspace: t.TempDir(),
				Timeout: timeout, TerminationGrace: 10 * time.Millisecond,
				InputStream: func(inputCtx context.Context, _ io.Writer) error {
					defer close(inputExited)
					if cause == "producer" {
						return producerFailure
					}
					<-inputCtx.Done()
					return inputCtx.Err()
				},
				AfterExit: func() error {
					select {
					case <-inputExited:
					default:
						t.Error("cleanup ran before protocol input drained")
					}
					cleaned = true
					if cause == "cleanup" {
						return cleanupFailure
					}
					return nil
				},
			}, func(_ context.Context, stdout io.Reader) error {
				var ready [5]byte
				_, readErr := io.ReadFull(stdout, ready[:])
				if cause != "producer" && (readErr != nil || string(ready[:]) != "ready") {
					return fmt.Errorf("child exchange did not start: %w", readErr)
				}
				switch cause {
				case "consumer":
					return consumerFailure
				case "cancel":
					cancel()
				case "cleanup":
					// Reaching the end of output processing cancels the input
					// producer, closes stdin and lets this child exit.
					return nil
				}
				_, err := io.Copy(io.Discard, stdout)
				return err
			})
			if !cleaned || time.Since(started) > time.Second {
				t.Fatalf("interactive resources did not join: cleaned=%v error=%v", cleaned, err)
			}
			switch cause {
			case "consumer":
				if !errors.Is(err, consumerFailure) {
					t.Fatalf("consumer failure lost: %v", err)
				}
			case "cancel":
				if !errors.Is(err, context.Canceled) {
					t.Fatalf("parent cancellation lost: %v", err)
				}
			case "deadline":
				if !IsFailureKind(err, FailureTimeout) {
					t.Fatalf("deadline failure lost: %v", err)
				}
			case "producer":
				if !errors.Is(err, producerFailure) {
					t.Fatalf("producer failure lost: %v", err)
				}
			case "exit":
				if !IsFailureKind(err, FailureExit) {
					t.Fatalf("child exit failure lost: %v", err)
				}
			case "cleanup":
				if !IsFailureKind(err, FailureCleanup) || !errors.Is(err, cleanupFailure) {
					t.Fatalf("cleanup failure became success: %v", err)
				}
			}
		})
	}
}

func TestRunProcessInteractiveInputRejectsAmbiguousSourceBeforeLaunch(t *testing.T) {
	input := "static"
	called := false
	_, err := RunProcess(context.Background(), ProcessRequest{
		Command: []string{"sh", "-c", "exit 0"}, Workspace: t.TempDir(), Input: &input,
		InputStream: func(context.Context, io.Writer) error { called = true; return nil },
		Started:     func() { called = true },
	}, discardProcessOutput)
	if !IsFailureKind(err, FailureInvalidCommand) || called {
		t.Fatalf("ambiguous input started work: %v called=%v", err, called)
	}
}

func TestRunProcessInteractiveInputCancelsBlockedWrite(t *testing.T) {
	joined := make(chan struct{})
	started := time.Now()
	_, err := RunProcess(context.Background(), ProcessRequest{
		Command: []string{"sh", "-c", "printf ready; sleep 10"}, Workspace: t.TempDir(),
		Timeout: 100 * time.Millisecond, TerminationGrace: 10 * time.Millisecond,
		InputStream: func(ctx context.Context, stdin io.Writer) error {
			defer close(joined)
			_, err := io.WriteString(stdin, strings.Repeat("input", 65536))
			if ctx.Err() != nil {
				return ctx.Err()
			}
			return err
		},
	}, discardProcessOutput)
	if !IsFailureKind(err, FailureTimeout) || time.Since(started) > time.Second {
		t.Fatalf("blocked write did not cancel: %v", err)
	}
	select {
	case <-joined:
	default:
		t.Fatal("input write still owns the pipe")
	}
}
