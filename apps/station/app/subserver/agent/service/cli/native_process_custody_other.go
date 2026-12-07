//go:build !windows

package cli

import (
	"context"
	"errors"
	"io"
)

func handoffNativeProcess(context.Context, *nativeProcessIdentity, io.Writer, *NativeRecoveryOwner) error {
	return errors.New("native Job custody requires a Windows location owner")
}
