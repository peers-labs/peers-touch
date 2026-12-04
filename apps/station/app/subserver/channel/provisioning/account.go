package provisioning

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
)

// Parse only the console's own JSON bootstrap, never visibility-range members.
func parseConsoleAccount(html string) (*Account, error) {
	pos := strings.Index(html, "window.user")
	if pos < 0 {
		return nil, fmt.Errorf("developer account identity is missing")
	}
	rest := strings.TrimSpace(html[pos+len("window.user"):])
	if !strings.HasPrefix(rest, "=") {
		return nil, fmt.Errorf("developer account bootstrap is invalid")
	}
	decoder := json.NewDecoder(strings.NewReader(strings.TrimSpace(rest[1:])))
	decoder.UseNumber()
	var user map[string]any
	if err := decoder.Decode(&user); err != nil {
		return nil, fmt.Errorf("read developer account: %w", err)
	}
	account := &Account{
		UserID: asString(user["id"]), Name: asString(user["displayName"]),
		TenantID: asString(user["tenantId"]), TenantName: asString(user["tenantName"]),
		AvatarURL: asString(user["avatar"]), TenantDomain: asString(user["suiteFullDomain"]),
	}
	if account.Name == "" {
		account.Name = asString(user["name"])
	}
	if account.UserID == "" || account.TenantID == "" || account.Name == "" {
		return nil, fmt.Errorf("developer account or enterprise identity is incomplete; sign in again")
	}
	return account, nil
}

func (d *developerClient) accountSnapshot(ctx context.Context) (AccountSnapshot, error) {
	if err := d.fetchCSRF(ctx); err != nil {
		return AccountSnapshot{}, err
	}
	if d.account == nil {
		return AccountSnapshot{}, fmt.Errorf("developer account could not be read; sign in with an account that has developer access")
	}
	policy, err := d.postJSON(ctx, "/tenant_app/auth_info/get", map[string]any{})
	if err != nil {
		return AccountSnapshot{}, err
	}
	if respCode(policy) != 0 {
		return AccountSnapshot{}, fmt.Errorf("read enterprise authentication policy: %s", respSummary(policy))
	}
	enabled, ok := respData(policy)["TenantClientAssertionEnabled"].(bool)
	if !ok {
		return AccountSnapshot{}, fmt.Errorf("enterprise authentication policy is missing")
	}
	apps, err := d.manageableApplications(ctx)
	if err != nil {
		return AccountSnapshot{}, err
	}
	// The console may redirect a Feishu tenant to larkoffice.com. Public API
	// routing belongs to the enterprise, not that shared console or user geo.
	domain := strings.ToLower(strings.TrimSuffix(strings.TrimSpace(d.account.TenantDomain), "."))
	var region string
	switch {
	case domain == "feishu.cn" || strings.HasSuffix(domain, ".feishu.cn"):
		region = "feishu"
	case domain == "larksuite.com" || strings.HasSuffix(domain, ".larksuite.com"):
		region = "lark"
	default:
		return AccountSnapshot{}, fmt.Errorf("developer account enterprise domain is unavailable or unsupported; reload the account")
	}
	return AccountSnapshot{Account: d.account, Applications: apps, TenantAssertionEnabled: enabled, Region: region}, nil
}

func (d *developerClient) manageableApplications(ctx context.Context) ([]Application, error) {
	apps := []Application{}
	seen := map[string]bool{}
	for cursor := 0; ; {
		resp, err := d.postJSON(ctx, "/app/list", map[string]any{
			"Count": 50, "Cursor": cursor, "OrderBy": 0, "Asc": false,
			"QueryFilter": map[string]any{
				"filterAppSceneTypeList": []int{0}, "filterAppRoleList": []int{1, 2, 4},
			},
		})
		if err != nil {
			return nil, fmt.Errorf("read manageable apps: %w", err)
		}
		if respCode(resp) != 0 {
			return nil, fmt.Errorf("read manageable apps: %s", respSummary(resp))
		}
		data := respData(resp)
		rows, ok := data["apps"].([]any)
		if !ok {
			return nil, fmt.Errorf("developer app list is missing")
		}
		added := false
		for _, row := range asMapSlice(rows) {
			id, name := asString(row["appID"]), asString(row["name"])
			role := asString(row["role"])
			if id == "" || name == "" || (role != "1" && role != "2" && role != "4") || asString(row["appSceneType"]) != "0" {
				continue
			}
			if !seen[id] {
				apps = append(apps, Application{AppID: id, Name: name})
				seen[id], added = true, true
			}
		}
		cursor += len(rows)
		total, _ := data["totalCount"].(float64)
		if len(rows) < 50 || (total > 0 && cursor >= int(total)) {
			return apps, nil
		}
		if !added || cursor >= 5000 {
			return nil, fmt.Errorf("developer app list pagination did not complete; retry loading the account")
		}
	}
}

// Read policy through the developer session; interpretation belongs to the plugin.
func (d *developerClient) authenticationMethods(ctx context.Context, appID string) ([]string, error) {
	resp, err := d.postJSON(ctx, "/tenant_app/auth_info/get", map[string]any{"clientId": appID})
	if err != nil {
		return nil, err
	}
	if respCode(resp) != 0 {
		return nil, fmt.Errorf("read app authentication policy: %s", respSummary(resp))
	}
	methods, ok := respData(resp)["AppAuthMethods"].([]any)
	if !ok || len(methods) == 0 {
		return nil, fmt.Errorf("app authentication policy is missing; retry the app check")
	}
	names := make([]string, 0, len(methods))
	for _, value := range methods {
		name, ok := value.(string)
		if !ok || name == "" {
			return nil, fmt.Errorf("app authentication policy is invalid")
		}
		names = append(names, name)
	}
	return names, nil
}
