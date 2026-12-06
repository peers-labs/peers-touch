package managed

import (
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
	"strings"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli/environment"
)

// installEnv is private installation state. Wrappers never export this state
// into an actor invocation.
type installEnv struct {
	root     string
	binDir   string
	nodeDir  string
	stateDir string
	npmCache string
}

func newInstallEnv(root string) *installEnv {
	return &installEnv{
		root: root, binDir: filepath.Join(root, "bin"), nodeDir: filepath.Join(root, "node"),
		stateDir: filepath.Join(root, "install-state"), npmCache: filepath.Join(root, "install-state", "cache", "npm"),
	}
}

func (e *installEnv) npmBinary() string {
	if runtime.GOOS == "windows" {
		return filepath.Join(e.nodeDir, "node_modules", "npm", "bin", "npm-cli.js")
	}
	return filepath.Join(e.nodeDir, "bin", "npm")
}

func (e *installEnv) nodeBinDir() string {
	if runtime.GOOS == "windows" {
		return e.nodeDir
	}
	return filepath.Join(e.nodeDir, "bin")
}

func (e *installEnv) nodeBinary() string {
	name := "node"
	if runtime.GOOS == "windows" {
		name += ".exe"
	}
	return filepath.Join(e.nodeBinDir(), name)
}

func (e *installEnv) npmCommand() []string {
	if runtime.GOOS == "windows" {
		return []string{e.nodeBinary(), e.npmBinary()}
	}
	return []string{e.npmBinary()}
}

func (e *installEnv) commandEnv() ([]string, error) {
	return environment.Build(e.stateDir, []string{e.nodeBinDir()}, nil)
}

func wrapperReady(root, command string) bool {
	candidate, err := filepath.Abs(filepath.Join(root, "bin", command))
	if err != nil {
		return false
	}
	return cli.VerifyCliBinaryFor([]string{candidate}, nil).Available
}

func installedVersion(root string, spec Spec) string {
	if spec.Kind != KindNPM || spec.Package == "" {
		return ""
	}
	packageName := strings.TrimSpace(spec.Package)
	if at := strings.LastIndex(packageName, "@"); at > 0 {
		packageName = packageName[:at]
	}
	packagePath := filepath.Join(root, "tools", spec.ProviderID, "current", "node_modules",
		filepath.FromSlash(packageName), "package.json")
	if runtime.GOOS == "windows" {
		manifest, err := cli.ReadManagedNPMManifest(filepath.Join(root, "bin", spec.Command+cli.ManagedNPMManifestSuffix))
		if err != nil {
			return ""
		}
		packagePath = filepath.Join(root, filepath.FromSlash(manifest.PackageJSON))
	}
	raw, err := os.ReadFile(packagePath)
	if err != nil {
		return ""
	}
	var payload struct {
		Version string `json:"version"`
	}
	if json.Unmarshal(raw, &payload) != nil {
		return ""
	}
	return strings.TrimSpace(payload.Version)
}
