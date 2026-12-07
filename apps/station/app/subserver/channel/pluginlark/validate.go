package pluginlark

import (
	"context"
	"encoding/json"
	"net/http"
	"net/url"
	"strings"
	"time"

	larkcore "github.com/larksuite/oapi-sdk-go/v3/core"
	larkauth "github.com/peers-labs/peers-touch/station/app/subserver/channel/pluginlark/auth"
)

type CapabilityCheck struct {
	Capability     string
	Status         string
	RecoveryAction string
}

type ApplicationValidation struct {
	Valid        bool
	AppName      string
	AvatarURL    string
	BotOpenID    string
	TenantKey    string
	ConsoleURL   string
	ErrorMessage string
	Checks       []CapabilityCheck
}

func ValidateApplication(
	ctx context.Context,
	credential larkauth.Credential,
	domain, region string,
) ApplicationValidation {
	if domain == "" && region == "" {
		for _, candidate := range []struct{ domain, region string }{
			{"https://open.feishu.cn", "feishu"},
			{"https://open.larksuite.com", "lark"},
		} {
			result := ValidateApplication(ctx, credential, candidate.domain, candidate.region)
			// Once the app identity is established, any messaging failure belongs
			// to that platform and must not trigger a second platform attempt.
			if result.Valid || result.BotOpenID != "" || candidate.region == "lark" {
				return result
			}
		}
	}
	result := ApplicationValidation{
		ConsoleURL: developerConsoleURL(credential.AppID, region),
	}
	if credential.AppID == "" || (credential.Mode == larkauth.Secret && credential.AppSecret == "") ||
		(credential.Mode == larkauth.Assertion && credential.Provider == nil) {
		result.ErrorMessage = "App ID and the selected application authentication are required."
		return result
	}
	client := credential.Client(domain)
	callCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	response, err := client.Do(callCtx, &larkcore.ApiReq{
		HttpMethod: http.MethodGet, ApiPath: "/open-apis/bot/v3/info",
		SupportedAccessTokenTypes: []larkcore.AccessTokenType{larkcore.AccessTokenTypeTenant},
	})
	if err != nil {
		result.ErrorMessage = "Lark rejected the app credentials."
		result.Checks = append(result.Checks, CapabilityCheck{
			Capability: "identity", Status: "missing",
			RecoveryAction: "Check the App ID and selected authentication. Client Assertion also requires the App ID / PSM binding and Station runtime identity.",
		})
		return result
	}
	var bot struct {
		Code int    `json:"code"`
		Msg  string `json:"msg"`
		Bot  struct {
			AppName   string `json:"app_name"`
			AvatarURL string `json:"avatar_url"`
			OpenID    string `json:"open_id"`
			TenantKey string `json:"tenant_key"`
		} `json:"bot"`
	}
	if json.Unmarshal(response.RawBody, &bot) != nil || bot.Code != 0 {
		result.ErrorMessage = "Unable to read the Lark bot identity; enable Bot capability and check application authentication."
		result.Checks = append(result.Checks, CapabilityCheck{
			Capability: "identity", Status: "missing",
			RecoveryAction: "Enable Bot capability in Lark Developer Console.",
		})
		return result
	}
	result.AppName = bot.Bot.AppName
	result.AvatarURL = bot.Bot.AvatarURL
	result.BotOpenID = bot.Bot.OpenID
	result.TenantKey = bot.Bot.TenantKey
	result.Checks = append(result.Checks, CapabilityCheck{
		Capability: "identity", Status: "ready",
	})

	endpointCtx, endpointCancel := context.WithTimeout(ctx, 10*time.Second)
	cleanup, endpointErr := larkauth.EstablishWS(endpointCtx, credential, domain)
	if cleanup != nil {
		cleanup()
	}
	endpointCancel()
	if endpointErr != nil {
		result.Checks = append(result.Checks, CapabilityCheck{
			Capability: "event_delivery", Status: "missing",
			RecoveryAction: "Enable long-connection event delivery and subscribe to im.message.receive_v1.",
		})
		result.ErrorMessage = "Lark did not accept the message connection. Check the selected authentication, long-connection event delivery and application release."
		return result
	}
	result.Checks = append(result.Checks,
		CapabilityCheck{Capability: "event_delivery", Status: "ready"},
		CapabilityCheck{
			Capability: "message_send", Status: "unverified",
			RecoveryAction: "Grant im:message:send_as_bot if sending is rejected.",
		},
		CapabilityCheck{
			Capability: "message_receive", Status: "unverified",
			RecoveryAction: "Grant im:message and subscribe to im.message.receive_v1.",
		},
	)
	result.Valid = true
	return result
}

func developerConsoleURL(appID, region string) string {
	host := "https://open.feishu.cn"
	if strings.EqualFold(strings.TrimSpace(region), "lark") {
		host = "https://open.larksuite.com"
	}
	if strings.TrimSpace(appID) == "" {
		return host + "/app"
	}
	return host + "/app/" + url.PathEscape(strings.TrimSpace(appID))
}
