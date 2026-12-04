package handler_test

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/channel/pluginpkg"
	"github.com/peers-labs/peers-touch/station/app/subserver/channel/secret"
	channelsvc "github.com/peers-labs/peers-touch/station/app/subserver/channel/service"
	"gorm.io/gorm"
)

// Use the production binary so confirmation crosses the real RPC boundary.
func newAuthenticationPluginHost(t *testing.T, db *gorm.DB, bindings *channelsvc.BindingService, vault *secret.Service) *channelsvc.RuntimeHost {
	t.Helper()
	_, source, _, _ := runtime.Caller(0)
	cmdDir := filepath.Join(filepath.Dir(source), "..", "..", "..", "cmd", "lark-channel-plugin")
	pkgDir := t.TempDir()
	binary := filepath.Join(pkgDir, "plugin")
	cmd := exec.Command("go", "build", "-o", binary, ".")
	cmd.Dir = cmdDir
	if output, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("build authentication plugin: %v\n%s", err, output)
	}
	manifest := fmt.Sprintf(`{"schemaVersion":1,"id":"lark","name":"Lark","version":"1.0.0","providerKind":"lark","entry":{%q:{"path":"plugin"}},"capabilities":["messaging.longconn"],"protocol":{"min":4,"max":4}}`, pluginpkg.PlatformKey())
	if err := os.WriteFile(filepath.Join(pkgDir, "plugin.json"), []byte(manifest), 0600); err != nil {
		t.Fatal(err)
	}
	installer, err := pluginpkg.NewInstaller(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	catalog := channelsvc.NewCatalog(db, installer)
	if _, err := catalog.ImportFromDirectory(context.Background(), pkgDir); err != nil {
		t.Fatal(err)
	}
	host := channelsvc.NewRuntimeHost(db, catalog, bindings, vault)
	t.Cleanup(func() { _, _ = catalog.Disable(context.Background(), "lark") })
	return host
}
