package providercli

import (
	"fmt"
	"os"
	"strings"
)

// BindOptions controls the bind workflow.
type BindOptions struct {
	AdapterID string
	Name      string
	Model     string
	Accounts  []AccountMapping
	GrantAll  bool
}

// AccountMapping maps an adapter-relative state path to a local file.
type AccountMapping struct {
	RelativePath string
	LocalPath    string
}

// Bind creates the profile, imports explicit account files, discovers models
// and optionally grants Station-wide access.
func (c *Client) Bind(opts BindOptions) (*Provider, []ModelInfo, error) {
	created, err := c.CreateProfile(opts.AdapterID, opts.Name)
	if err != nil {
		return nil, nil, err
	}
	providerID := created.ID
	recordID := created.RecordID

	if len(opts.Accounts) > 0 {
		files := make([]AccountFile, 0, len(opts.Accounts))
		for _, mapping := range opts.Accounts {
			content, err := os.ReadFile(mapping.LocalPath)
			if err != nil {
				return nil, nil, fmt.Errorf("read account file %s: %w", mapping.LocalPath, err)
			}
			files = append(files, AccountFile{Path: mapping.RelativePath, Content: content})
		}
		if err := c.SetNativeAccount(providerID, opts.AdapterID, recordID, files); err != nil {
			return nil, nil, fmt.Errorf("import native account: %w", err)
		}
	}

	models, err := c.Discover(providerID)
	if err != nil {
		return created, nil, fmt.Errorf("discover models: %w", err)
	}

	if opts.Model != "" {
		version := created.Version
		if current, getErr := c.Get(providerID); getErr == nil && current != nil {
			version = current.Version
		}
		if err := c.SetDefaultModel(providerID, version, opts.Model); err != nil {
			return created, models, fmt.Errorf("set default model: %w", err)
		}
	}

	if opts.GrantAll {
		if err := c.GrantAllAccess(providerID); err != nil {
			return created, models, fmt.Errorf("grant access: %w", err)
		}
	}

	final, err := c.Get(providerID)
	if err == nil {
		created = final
	}
	return created, models, nil
}

// ImportAccount uploads additional native account files to an existing profile.
func (c *Client) ImportAccount(providerID, adapterID string, mappings []AccountMapping) error {
	provider, err := c.Get(providerID)
	if err != nil {
		return err
	}
	if adapterID == "" {
		adapterID = provider.CLIAdapterID
	}
	files := make([]AccountFile, 0, len(mappings))
	for _, mapping := range mappings {
		content, err := os.ReadFile(mapping.LocalPath)
		if err != nil {
			return fmt.Errorf("read account file %s: %w", mapping.LocalPath, err)
		}
		files = append(files, AccountFile{Path: mapping.RelativePath, Content: content})
	}
	return c.SetNativeAccount(providerID, adapterID, provider.RecordID, files)
}

// SetEnabled flips the provider enabled flag using the observed revision.
func (c *Client) SetEnabled(id string, enabled bool) (*Provider, error) {
	provider, err := c.Get(id)
	if err != nil {
		return nil, err
	}
	return c.SetEnabledAtRevision(id, provider.Version, enabled)
}

// SetEnabledAtRevision flips enabled at an explicit revision.
func (c *Client) SetEnabledAtRevision(id, version string, enabled bool) (*Provider, error) {
	return c.setEnabled(id, version, enabled)
}

// Unbind deletes a profile after the caller has confirmed.
func (c *Client) Unbind(id string, confirmed bool) error {
	if !confirmed {
		return fmt.Errorf("refusing to delete %s without confirmation", id)
	}
	provider, err := c.Get(id)
	if err != nil {
		return err
	}
	return c.Delete(id, provider.Version)
}

// ResolveAuthToken returns an explicit token, a cached token, or logs in with
// the supplied credentials.
func ResolveAuthToken(station, explicitToken, email, password string) (string, string, error) {
	if explicitToken != "" {
		return explicitToken, "", nil
	}
	if cached := readCachedToken(); cached != "" {
		return cached, "", nil
	}
	if email == "" || password == "" {
		return "", "", fmt.Errorf("no token cached; provide --token or --email/--password (or PEERS_ACCESS_CLIENT_EMAIL/PASSWORD)")
	}
	result, err := Login(station, email, password)
	if err != nil {
		return "", "", err
	}
	writeCachedToken(result.Token, result.PTID)
	return result.Token, result.PTID, nil
}

// ParseAccountMapping parses "adapter-relative-path=/local/absolute/path".
func ParseAccountMapping(raw string) (AccountMapping, error) {
	rel, local, ok := strings.Cut(raw, "=")
	if !ok || strings.TrimSpace(rel) == "" || strings.TrimSpace(local) == "" {
		return AccountMapping{}, fmt.Errorf("invalid --account %q; expected relative/path=/abs/path", raw)
	}
	return AccountMapping{RelativePath: strings.TrimSpace(rel), LocalPath: strings.TrimSpace(local)}, nil
}
