package provisioning

import (
	"context"

	"github.com/peers-labs/peers-touch/station/app/subserver/channel/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/channel/pluginlark/auth"
)

// Console fixtures exercise orchestration; plugin tests prove real credentials.
func resolveTestAuthentication(ctx context.Context, req *model.ResolveChannelAuthenticationRequest) (*model.ResolveChannelAuthenticationResponse, error) {
	c, identity, err := (&auth.Resolver{}).Resolve(ctx, req)
	return &model.ResolveChannelAuthenticationResponse{Authentication: c.Mode, ServiceIdentity: identity}, err
}
