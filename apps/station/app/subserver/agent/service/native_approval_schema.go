package service

import "github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli"

func nativeApprovalSchema(request cli.NativeApprovalRequest) string {
	if request.Kind != "" {
		return "runtime-v1"
	}
	return "app-server-v2"
}
