//go:build !windows

package cli

import (
	"context"
	"os"
	"path/filepath"
	"testing"
)

func TestNativeLocationLateCaptureReadsWithoutLaunchInstallOrHomeCreation(t *testing.T) {
	testNativeLocationLateCapture(t, false)
}

func TestNativeLocationLateCaptureIndependentHelper(t *testing.T) {
	if os.Getenv("PT_NATIVE_LOCATION_HELPER") == "" {
		t.Skip("explicit current-source helper binary is required")
	}
	testNativeLocationLateCapture(t, true)
}

func testNativeLocationLateCapture(t *testing.T, independent bool) {
	t.Helper()
	project := t.TempDir()
	event := &NativeItemEvent{Method: "item/completed", Params: []byte(
		`{"threadId":"session","turnId":"turn","item":{"id":"file","type":"fileChange","status":"completed","changes":[{"path":"original.md","kind":{"type":"add"}}]}}`)}
	if err := CaptureNativeItemOutputs(context.Background(), project, event); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(project, "original.md"), []byte("# late original"), 0600); err != nil {
		t.Fatal(err)
	}
	var captured *NativeItemEvent
	request := NativeLocationRequest{Version: NativeLocationProtocolVersion, Action: "capture",
		HomeRef: nativeLocationTestRequest().HomeRef, Capture: event,
		Captured: func(item *NativeItemEvent) error { captured = item; return nil }}
	transport := locationTestTransport(project, nil)
	if independent {
		transport = nativeLocationHelperTransport(os.Getenv("PT_NATIVE_LOCATION_HELPER"), project, t.TempDir())
	}
	if err := RunNativeLocation(context.Background(), request, transport, nil, nil); err != nil {
		t.Fatal(err)
	}
	if captured == nil || string(captured.Outputs[0].Body) != "# late original" {
		t.Fatal("original helper pipe did not return exact captured bytes")
	}
	entries, err := os.ReadDir(project)
	if err != nil || len(entries) != 1 || entries[0].Name() != "original.md" {
		t.Fatal("read-only recapture created private state or installed a CLI", entries, err)
	}
}
