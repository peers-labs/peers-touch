package provisioning

import (
	"context"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/channel/larkauth"
)

func sdkWSEstablisher(
	domain string,
) func(context.Context, string, string) (func(), error) {
	return func(ctx context.Context, appID, appSecret string) (func(), error) {
		// The deadline bounds authentication and the actual handshake; readiness
		// comes from the SDK callback rather than a fixed sleep.
		ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
		cleanup, err := larkauth.EstablishWS(ctx, larkauth.Credential{
			AppID: appID, AppSecret: appSecret, Mode: larkauth.Secret,
		}, domain)
		if err != nil {
			cancel()
			return nil, err
		}
		return func() { cleanup(); cancel() }, nil
	}
}
