package managed

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli"
)

const (
	commandProbeTimeout = 30 * time.Second
	npmInstallTimeout   = 8 * time.Minute
)

// installNPMTool stages an npm CLI and activates a verified shared version.
func installNPMTool(
	ctx context.Context,
	root string,
	env *installEnv,
	spec Spec,
	reporter *progress,
) error {
	reporter.report(phaseInstall, 0, fmt.Sprintf("preparing %s", spec.Package))
	toolsDir := filepath.Join(root, "tools")
	if err := os.MkdirAll(toolsDir, 0o700); err != nil {
		return fmt.Errorf("create managed tools dir: %w", err)
	}
	staging, err := os.MkdirTemp(toolsDir, fmt.Sprintf(".%s-install-*", spec.ProviderID))
	if err != nil {
		return fmt.Errorf("create staging dir: %w", err)
	}
	committed := false
	defer func() {
		if !committed {
			_ = os.RemoveAll(staging)
		}
	}()

	if err := writeJSON(filepath.Join(staging, "package.json"), map[string]any{
		"name":    "peers-managed-" + spec.ProviderID,
		"private": true,
	}); err != nil {
		return err
	}

	var lastErr error
	for _, registry := range npmRegistryCandidates() {
		if err := ctx.Err(); err != nil {
			return err
		}
		if err := runNPMInstall(ctx, env, staging, spec, registry, reporter); err != nil {
			lastErr = err
			continue
		}
		lastErr = nil
		break
	}
	if lastErr != nil {
		return fmt.Errorf("install %s: %w", spec.Package, lastErr)
	}

	stagedCommand, err := npmToolCommand(env, staging, spec)
	if err != nil {
		return err
	}

	reporter.report(phaseVerify, 10, "verifying adapter")
	if err := probeCommandArgs(ctx, stagedCommand, env, nil); err != nil {
		return fmt.Errorf("verify staged %s: %w", spec.Command, err)
	}

	reporter.report(phaseActivate, 10, "activating adapter")
	if err := activateTool(ctx, env, spec, staging, writeNPMWrapper); err != nil {
		return fmt.Errorf("activate %s: %w", spec.ProviderID, err)
	}
	committed = true
	_ = os.RemoveAll(staging)

	return nil
}

func runNPMInstall(
	ctx context.Context,
	env *installEnv,
	staging string,
	spec Spec,
	registry string,
	reporter *progress,
) error {
	// Every registry attempt starts from a clean dependency tree so a failed
	// mirror cannot poison the next attempt.
	for _, entry := range []string{"node_modules", "package-lock.json"} {
		_ = os.RemoveAll(filepath.Join(staging, entry))
	}
	runCtx, cancel := context.WithTimeout(ctx, npmInstallTimeout)
	defer cancel()
	command := append(env.npmCommand(),
		"install", "--no-fund", "--no-audit",
		"--loglevel", "http", "--registry", registry, spec.Package,
	)
	childEnv, err := npmCommandEnv(env, registry)
	if err != nil {
		return err
	}
	_, waitErr := cli.RunProcess(runCtx, cli.ProcessRequest{
		Command: command, Workspace: staging, Environment: childEnv, Timeout: npmInstallTimeout,
		StderrConsumer: func(_ context.Context, stderr io.Reader) error {
			fetchTicks := 0
			scanner := bufio.NewScanner(stderr)
			scanner.Buffer(make([]byte, 0, 64*1024), 512*1024)
			for scanner.Scan() {
				line := strings.TrimSpace(scanner.Text())
				if strings.Contains(line, "http fetch") || strings.Contains(line, "reify") {
					fetchTicks++
					percent := 5 + fetchTicks*2
					if percent > 82 {
						percent = 82
					}
					reporter.report(phaseInstall, percent, "installing package dependencies")
				}
			}
			return scanner.Err()
		},
	}, func(_ context.Context, stdout io.Reader) error {
		_, err := io.Copy(io.Discard, stdout)
		return err
	})
	if runCtx.Err() != nil {
		return runCtx.Err()
	}
	return waitErr
}

func npmCommandEnv(env *installEnv, registry string) ([]string, error) {
	base, err := env.commandEnv()
	if err != nil {
		return nil, err
	}
	entries := []string{
		"NPM_CONFIG_CACHE=" + env.npmCache,
		"NPM_CONFIG_REGISTRY=" + registry,
		"npm_config_registry=" + registry,
		"NPM_CONFIG_UPDATE_NOTIFIER=false",
		"npm_config_update_notifier=false",
		"NO_COLOR=1",
	}
	return append(base, entries...), nil
}

func npmRegistryCandidates() []string {
	var candidates []string
	seen := map[string]struct{}{}
	add := func(raw string) {
		raw = strings.TrimRight(strings.TrimSpace(raw), "/")
		if raw == "" {
			return
		}
		if _, ok := seen[raw]; ok {
			return
		}
		seen[raw] = struct{}{}
		candidates = append(candidates, raw)
	}
	add(os.Getenv("PEERS_MANAGED_NPM_REGISTRY"))
	add("https://registry.npmmirror.com")
	add("https://registry.npmjs.org")
	return candidates
}

func toolCommandPath(toolDir, command string) string {
	name := command
	if runtime.GOOS == "windows" {
		name += ".cmd"
	}
	return filepath.Join(toolDir, "node_modules", ".bin", name)
}

// probeCommand runs `<command> --version` with the managed environment to
// prove the binary actually starts.
func probeCommand(ctx context.Context, command string, env *installEnv, extraEnv []string) error {
	return probeCommandArgs(ctx, []string{command}, env, extraEnv)
}

func probeCommandArgs(ctx context.Context, command []string, env *installEnv, extraEnv []string) error {
	probeCtx, cancel := context.WithTimeout(ctx, commandProbeTimeout)
	defer cancel()
	command, err := cli.ResolveNativeCommand(command)
	if err != nil {
		return err
	}
	childEnv, err := env.commandEnv()
	if err != nil {
		return err
	}
	_, err = cli.RunProcess(probeCtx, cli.ProcessRequest{
		Command: append(command, "--version"), Workspace: env.root, Environment: append(childEnv, extraEnv...),
		Timeout: commandProbeTimeout,
	}, func(_ context.Context, output io.Reader) error {
		_, err := io.Copy(io.Discard, output)
		return err
	})
	if probeCtx.Err() != nil {
		return probeCtx.Err()
	}
	if err != nil {
		return fmt.Errorf("adapter version probe failed: %w", err)
	}
	return nil
}

func writeNPMWrapper(path string, env *installEnv, spec Spec, staging, version string) error {
	var content string
	switch runtime.GOOS {
	case "windows":
		entry, packageJSON, err := npmPackageEntry(staging, spec)
		if err != nil {
			return err
		}
		entryRelative, err := filepath.Rel(staging, entry)
		if err != nil {
			return err
		}
		packageRelative, err := filepath.Rel(staging, packageJSON)
		if err != nil {
			return err
		}
		versionRelative, err := filepath.Rel(env.root, version)
		if err != nil || !filepath.IsLocal(versionRelative) {
			return fmt.Errorf("managed npm version is outside its installation")
		}
		return writeJSON(path, cli.ManagedNPMManifest{
			Node: "node/node.exe", EntryPoint: filepath.ToSlash(filepath.Join(versionRelative, entryRelative)),
			PackageJSON: filepath.ToSlash(filepath.Join(versionRelative, packageRelative)),
		})
	default:
		commandPath := filepath.Join(
			env.root, "tools", spec.ProviderID, "current", "node_modules", ".bin", spec.Command,
		)
		content = "#!/usr/bin/env bash\n" +
			"set -euo pipefail\n" +
			"export PATH=" + shellQuote(filepath.Join(env.nodeDir, "bin")) + ":${PATH:-}\n" +
			"exec " + shellQuote(commandPath) + " \"$@\"\n"
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	if err := os.WriteFile(path, []byte(content), 0o755); err != nil {
		return err
	}
	return nil
}

func npmToolCommand(env *installEnv, toolDir string, spec Spec) ([]string, error) {
	if runtime.GOOS != "windows" {
		command := toolCommandPath(toolDir, spec.Command)
		if !executableExists(command) {
			return nil, fmt.Errorf("npm installer did not produce the declared command")
		}
		return []string{command}, nil
	}
	entry, _, err := npmPackageEntry(toolDir, spec)
	if err != nil {
		return nil, err
	}
	return []string{env.nodeBinary(), entry}, nil
}

// Read the package's original bin declaration, never parse or evaluate npm's
// cmd/PowerShell shims. Only an in-package JavaScript entry is eligible for Node.
func npmPackageEntry(toolDir string, spec Spec) (string, string, error) {
	packageName := spec.Package
	if index := strings.LastIndex(packageName, "@"); index > 0 {
		packageName = packageName[:index]
	}
	packageDir := filepath.Join("node_modules", filepath.FromSlash(packageName))
	root, err := os.OpenRoot(toolDir)
	if err != nil {
		return "", "", err
	}
	defer root.Close()
	packageJSON := filepath.Join(packageDir, "package.json")
	info, err := root.Lstat(packageJSON)
	if err != nil || !info.Mode().IsRegular() || info.Size() > 1024*1024 {
		return "", "", fmt.Errorf("npm package metadata is unavailable")
	}
	input, err := root.Open(packageJSON)
	if err != nil {
		return "", "", err
	}
	raw, readErr := io.ReadAll(io.LimitReader(input, 1024*1024+1))
	closeErr := input.Close()
	if readErr != nil || closeErr != nil || len(raw) > 1024*1024 {
		return "", "", fmt.Errorf("npm package metadata is unavailable")
	}
	var metadata struct {
		Bin json.RawMessage `json:"bin"`
	}
	if json.Unmarshal(raw, &metadata) != nil {
		return "", "", fmt.Errorf("npm package metadata is invalid")
	}
	var entry string
	if json.Unmarshal(metadata.Bin, &entry) != nil {
		var entries map[string]string
		if json.Unmarshal(metadata.Bin, &entries) != nil {
			return "", "", fmt.Errorf("npm package has no declared JavaScript entry")
		}
		entry = entries[spec.Command]
	} else if filepath.Base(packageName) != spec.Command {
		return "", "", fmt.Errorf("npm package string bin does not name the catalog command")
	}
	entry = strings.TrimPrefix(entry, "./")
	extension := filepath.Ext(entry)
	if !filepath.IsLocal(entry) || strings.ContainsAny(entry, "\\:\x00") ||
		(extension != "" && extension != ".js" && extension != ".cjs" && extension != ".mjs") {
		return "", "", fmt.Errorf("npm package command is not an in-package JavaScript entry")
	}
	candidate := filepath.Join(packageDir, filepath.FromSlash(entry))
	rel, err := filepath.Rel(packageDir, candidate)
	if err != nil || !filepath.IsLocal(rel) {
		return "", "", fmt.Errorf("npm package command escapes its package")
	}
	info, err = root.Lstat(candidate)
	if err != nil || !info.Mode().IsRegular() {
		return "", "", fmt.Errorf("npm package JavaScript entry is unavailable")
	}
	if extension == "" {
		input, err := root.Open(candidate)
		if err != nil {
			return "", "", err
		}
		header, readErr := io.ReadAll(io.LimitReader(input, 256))
		closeErr := input.Close()
		first, _, _ := strings.Cut(string(header), "\n")
		if readErr != nil || closeErr != nil || strings.TrimSuffix(first, "\r") != "#!/usr/bin/env node" {
			return "", "", fmt.Errorf("npm package extensionless command is not a Node script")
		}
	}
	return filepath.Join(toolDir, candidate), filepath.Join(toolDir, packageJSON), nil
}

func shellQuote(value string) string {
	return "'" + strings.ReplaceAll(value, "'", "'\"'\"'") + "'"
}
