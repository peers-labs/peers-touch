package gateway

import (
	"bufio"
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sync"
	"time"
)

// FileAuditSink appends one AuditEvent per JSON line (JSONL) to a durable
// audit log. It is the reference deployment audit backend for the D15 gateway;
// the event shape already excludes tokens, secrets and request/response
// bodies, so the file only carries routing and decision metadata.
//
// Writes are serialized and append-only. A write failure is recorded in
// LastError but never panics or blocks the decision path; operators should
// monitor it. Call Close when shutting the process down.
type FileAuditSink struct {
	mu      sync.Mutex
	path    string
	file    *os.File
	writer  *bufio.Writer
	lastErr error
}

// NewFileAuditSink opens (creating if needed) the JSONL audit file.
func NewFileAuditSink(path string) (*FileAuditSink, error) {
	if path == "" {
		return nil, errors.New("gateway: audit file path is required")
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return nil, fmt.Errorf("gateway: create audit directory: %w", err)
	}
	file, err := os.OpenFile(path, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o640)
	if err != nil {
		return nil, fmt.Errorf("gateway: open audit file: %w", err)
	}
	return &FileAuditSink{
		path:   path,
		file:   file,
		writer: bufio.NewWriterSize(file, 4096),
	}, nil
}

// Record implements AuditSink.
func (s *FileAuditSink) Record(event AuditEvent) {
	event = event.withDefaultTime(time.Now())
	line, err := json.Marshal(event)
	if err != nil {
		s.setErr(err)
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, err := s.writer.Write(append(line, '\n')); err != nil {
		s.lastErr = err
		return
	}
	// Flush per decision so an audit event survives a crash immediately.
	if err := s.writer.Flush(); err != nil {
		s.lastErr = err
	}
}

// LastError returns the most recent write error, if any.
func (s *FileAuditSink) LastError() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.lastErr
}

func (s *FileAuditSink) setErr(err error) {
	s.mu.Lock()
	s.lastErr = err
	s.mu.Unlock()
}

// Close flushes and closes the underlying file.
func (s *FileAuditSink) Close() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.writer != nil {
		_ = s.writer.Flush()
	}
	if s.file != nil {
		return s.file.Close()
	}
	return nil
}

// ReadEvents decodes all JSONL events from the file (tests / diagnostics).
func (s *FileAuditSink) ReadEvents() ([]AuditEvent, error) {
	s.mu.Lock()
	path := s.path
	s.mu.Unlock()
	content, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	events := make([]AuditEvent, 0)
	decoder := json.NewDecoder(bytes.NewReader(content))
	for {
		var event AuditEvent
		if err := decoder.Decode(&event); err != nil {
			if errors.Is(err, io.EOF) {
				break
			}
			return events, err
		}
		events = append(events, event)
	}
	return events, nil
}
