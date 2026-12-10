package cli

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"

	runtimev1 "github.com/peers-labs/peers-touch/packages/sdk/go/runtime/v1"
	"google.golang.org/protobuf/encoding/protojson"
)

func TestNativeOutputSDKReaderUsesOriginalHTMLCaptureOwner(t *testing.T) {
	for _, lostReader := range []bool{false, true} {
		t.Run(map[bool]string{false: "captured", true: "lost-reader"}[lostReader], func(t *testing.T) {
			project := t.TempDir()
			for name, body := range map[string]string{
				"index.html": `<link rel="stylesheet" href="style.css"><p>original</p>`,
				"style.css":  `p { color: red }`,
				"unused.md":  "must not be scanned",
			} {
				if err := os.WriteFile(filepath.Join(project, name), []byte(body), 0600); err != nil {
					t.Fatal(err)
				}
			}
			activity := &runtimev1.ToolActivity{Id: "file", Kind: "file_change", Status: "completed",
				SessionId: "session", NativeTurnId: "turn", NativeMethod: "vendor/file/change",
				NativeParams: []byte("{  \"vendor\": 9007199254740993 }"),
				Outputs: []*runtimev1.OutputReference{{Reference: "vendor-file-ref", Path: "index.html",
					Name: "index.html", Role: "after", MimeType: "text/html", ChangeType: "created"}}}
			params, err := protojson.Marshal(activity)
			if err != nil {
				t.Fatal(err)
			}
			event := &NativeItemEvent{Method: RuntimeActivityMethod, Params: params}
			root, err := os.OpenRoot(project)
			if err != nil {
				t.Fatal(err)
			}
			defer root.Close()
			reads := 0
			err = CaptureNativeItemOutputsWithReader(context.Background(), project, event,
				func(_ context.Context, reference, name string, dependency bool) ([]byte, error) {
					if reference != "vendor-file-ref" || (name != "index.html" && name != "style.css") ||
						dependency != (name == "style.css") {
						t.Error("SDK capture changed its original reference or scanned the workspace")
					}
					reads++
					if dependency && lostReader {
						return nil, runtimev1.ErrCancellationUnconfirmed
					}
					return root.ReadFile(name)
				})
			if lostReader {
				if !errors.Is(err, runtimev1.ErrCancellationUnconfirmed) {
					t.Fatal("lost native reader was reduced to pending dependency", err)
				}
				return
			}
			if err != nil || ValidateNativeOutputSnapshots(context.Background(), event) != nil || reads != 2 ||
				len(event.Outputs) != 1 || event.Outputs[0].BundleError != "" ||
				len(event.Outputs[0].Resources) != 1 || string(event.Params) != string(params) {
				t.Fatal("SDK outputs did not retain original HTML/dependency ownership", reads, err)
			}
		})
	}
}
