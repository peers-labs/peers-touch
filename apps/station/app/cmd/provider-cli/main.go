// Command provider-cli is the CLI projection of Station Provider management.
// It talks to the same actor/Dashboard HTTP contract as the web console and
// never mutates storage directly.
package main

import (
	"bufio"
	"flag"
	"fmt"
	"os"
	"strings"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/providercli"
)

type stringList []string

func (l *stringList) String() string { return strings.Join(*l, ",") }
func (l *stringList) Set(value string) error {
	*l = append(*l, value)
	return nil
}

func main() {
	if len(os.Args) < 2 {
		usage()
		os.Exit(2)
	}
	global := parseGlobal(os.Args[1:])
	if global.command == "" {
		usage()
		os.Exit(2)
	}
	command := global.command
	rest := global.rest

	passwordValue := global.password
	if passwordValue == "" && global.email != "" && isTerminal(os.Stdin) {
		passwordValue = promptPassword()
	}

	authToken, _, err := providercli.ResolveAuthToken(global.station, global.token, global.email, passwordValue)
	if err != nil {
		fail(err)
	}
	client := providercli.NewClient(global.station, authToken)

	switch command {
	case "list", "ls":
		runList(client)
	case "bind":
		runBind(client, rest)
	case "account":
		runAccount(client, rest)
	case "models":
		runModels(client, rest)
	case "enable":
		runEnabled(client, rest, true)
	case "disable":
		runEnabled(client, rest, false)
	case "unbind":
		runUnbind(client, rest)
	case "help", "-h", "--help":
		usage()
	default:
		fail(fmt.Errorf("unknown command %q", command))
	}
}

type globalFlags struct {
	station  string
	token    string
	email    string
	password string
	command  string
	rest     []string
}

func parseGlobal(args []string) globalFlags {
	g := globalFlags{station: envOr("PEERS_STATION_URL", "http://127.0.0.1:18380")}
	fs := flag.NewFlagSet("provider-cli", flag.ContinueOnError)
	fs.SetOutput(os.Stderr)
	fs.StringVar(&g.station, "station", g.station, "Station origin")
	fs.StringVar(&g.token, "token", os.Getenv("PEERS_STATION_TOKEN"), "Actor access token")
	fs.StringVar(&g.email, "email", os.Getenv("PEERS_ACCESS_CLIENT_EMAIL"), "Actor email")
	fs.StringVar(&g.password, "password", os.Getenv("PEERS_ACCESS_CLIENT_PASSWORD"), "Actor password")
	_ = fs.Parse(args)
	if fs.NArg() > 0 {
		g.command = fs.Arg(0)
		g.rest = fs.Args()[1:]
	}
	return g
}

func runList(client *providercli.Client) {
	providers, err := client.List()
	if err != nil {
		fail(err)
	}
	fmt.Printf("%-22s %-14s %-12s %-10s %s\n", "ID", "RUNTIME", "INSTALL", "ENABLED", "DEFAULT_MODEL")
	for _, p := range providers {
		state := p.InstallState
		if state == "" && p.RecordID != "" {
			state = "profile"
		}
		if state == "" {
			state = "-"
		}
		model := p.DefaultModel
		if model == "" {
			model = p.RuntimeConfig.DefaultModel
		}
		fmt.Printf("%-22s %-14s %-12s %-10t %s\n", p.ID, p.RuntimeKind, state, p.Enabled, model)
	}
}

func runBind(client *providercli.Client, args []string) {
	if len(args) < 1 {
		fail(fmt.Errorf("usage: bind <adapter-id> [--name N] [--model ID] [--account rel=/path ...] [--no-grant]"))
	}
	adapter := args[0]
	fs := flag.NewFlagSet("bind", flag.ContinueOnError)
	name := fs.String("name", "", "Profile display name")
	model := fs.String("model", "", "Default model id (from `models` discovery)")
	var accountFlags stringList
	fs.Var(&accountFlags, "account", "Native account mapping relative-path=/local/abs/path (repeatable)")
	noGrant := fs.Bool("no-grant", false, "Do not grant all actors/models access after bind")
	_ = fs.Parse(args[1:])

	opts := providercli.BindOptions{AdapterID: adapter, Name: *name, Model: *model, GrantAll: !*noGrant}
	for _, raw := range accountFlags {
		mapping, err := providercli.ParseAccountMapping(raw)
		if err != nil {
			fail(err)
		}
		opts.Accounts = append(opts.Accounts, mapping)
	}
	provider, models, err := client.Bind(opts)
	if err != nil {
		fail(err)
	}
	fmt.Printf("bound %s (%s) version=%s enabled=%t\n", provider.ID, provider.CLIAdapterID, provider.Version, provider.Enabled)
	for _, m := range models {
		fmt.Printf("  model %s\n", m.ID)
	}
}

func runAccount(client *providercli.Client, args []string) {
	if len(args) < 1 {
		fail(fmt.Errorf("usage: account <provider-id> --file rel=/abs/path (repeatable)"))
	}
	providerID := args[0]
	fs := flag.NewFlagSet("account", flag.ContinueOnError)
	var fileFlags stringList
	fs.Var(&fileFlags, "file", "Adapter-relative path=/local/abs/path (repeatable)")
	adapter := fs.String("adapter", "", "CLI adapter id (defaults to provider binding)")
	_ = fs.Parse(args[1:])
	mappings := make([]providercli.AccountMapping, 0, len(fileFlags))
	for _, raw := range fileFlags {
		mapping, err := providercli.ParseAccountMapping(raw)
		if err != nil {
			fail(err)
		}
		mappings = append(mappings, mapping)
	}
	if err := client.ImportAccount(providerID, *adapter, mappings); err != nil {
		fail(err)
	}
	fmt.Printf("imported %d account file(s) for %s\n", len(mappings), providerID)
}

func runModels(client *providercli.Client, args []string) {
	if len(args) < 1 {
		fail(fmt.Errorf("usage: models <provider-id>"))
	}
	models, err := client.Discover(args[0])
	if err != nil {
		fail(err)
	}
	for _, m := range models {
		fmt.Printf("%-40s %s\n", m.ID, m.DisplayName)
	}
}

func runEnabled(client *providercli.Client, args []string, enabled bool) {
	if len(args) < 1 {
		fail(fmt.Errorf("usage: %s <provider-id>", map[bool]string{true: "enable", false: "disable"}[enabled]))
	}
	provider, err := client.SetEnabled(args[0], enabled)
	if err != nil {
		fail(err)
	}
	fmt.Printf("%s enabled=%t version=%s\n", provider.ID, provider.Enabled, provider.Version)
}

func runUnbind(client *providercli.Client, args []string) {
	fs := flag.NewFlagSet("unbind", flag.ContinueOnError)
	yes := fs.Bool("yes", false, "Confirm deletion")
	_ = fs.Parse(args)
	rest := fs.Args()
	if len(rest) < 1 {
		fail(fmt.Errorf("usage: unbind <provider-id> --yes"))
	}
	if !*yes {
		fail(fmt.Errorf("refusing to unbind %s without --yes", rest[0]))
	}
	if err := client.Unbind(rest[0], true); err != nil {
		fail(err)
	}
	fmt.Printf("unbound %s\n", rest[0])
}

func promptPassword() string {
	fmt.Fprint(os.Stderr, "Password: ")
	reader := bufio.NewReader(os.Stdin)
	line, _ := reader.ReadString('\n')
	return strings.TrimRight(line, "\r\n")
}

func isTerminal(f *os.File) bool {
	info, err := f.Stat()
	return err == nil && (info.Mode()&os.ModeCharDevice) != 0
}

func envOr(key, fallback string) string {
	if value := os.Getenv(key); value != "" {
		return value
	}
	return fallback
}

func fail(err error) {
	fmt.Fprintln(os.Stderr, "error:", err)
	os.Exit(1)
}

func usage() {
	fmt.Fprint(os.Stdout, `station provider CLI — manage CLI provider profiles

Usage:
  provider-cli list
  provider-cli bind <adapter-id> [--name N] [--model ID]
                                  [--account rel=/abs/path ...] [--no-grant]
  provider-cli account <provider-id> --file rel=/abs/path [...]
  provider-cli models <provider-id>
  provider-cli enable <provider-id>
  provider-cli disable <provider-id>
  provider-cli unbind <provider-id> --yes

Global flags:
  --station URL   Station origin (default http://127.0.0.1:18380; $PEERS_STATION_URL)
  --token TOKEN   Actor token ($PEERS_STATION_TOKEN); otherwise cached login
  --email EMAIL   ($PEERS_ACCESS_CLIENT_EMAIL)
  --password PWD  ($PEERS_ACCESS_CLIENT_PASSWORD; omit to prompt)

The CLI projects the same Dashboard control-plane contract as the web console.
Account files are uploaded only when explicitly passed via --account/--file.
`)
}
