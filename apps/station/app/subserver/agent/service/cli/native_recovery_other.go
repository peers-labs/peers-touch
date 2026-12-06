//go:build !linux && !windows && !darwin

package cli

import (
	"context"
	"errors"
	"os"
)

// Other location owners must supply their OS-held identity/cleanup contract;
// a Unix numeric PID alone is not recoverable provenance.
func openNativeRecovery(context.Context, string, string, bool) (*os.Root, *os.File, error) {
	return nil, nil, errors.New("native location recovery requires verified OS process handles")
}
func renameNativeRecovery(*os.Root, string, string) error {
	return errors.New("native recovery atomic receipt is unavailable on this location")
}
func syncNativeRecoveryDirectory(*os.Root) error {
	return errors.New("native recovery directory sync is unavailable on this location")
}
func captureNativeRecoveryLock(*os.File) (*nativeRecoveryLockIdentity, error) {
	return nil, errors.New("native recovery lock identity is unavailable on this location")
}
func captureNativeProcess(*os.Process) (*nativeProcessIdentity, error) {
	return nil, errors.New("native Start identity is unavailable on this location")
}
func recoverNativeProcesses(context.Context, *nativeProcessIdentity, string) error {
	return errors.New("native recovery is unavailable on this location")
}
