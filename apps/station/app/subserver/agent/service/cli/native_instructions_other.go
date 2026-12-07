//go:build !windows

package cli

func validateNativeWindowsCommand([]string) error { return nil }
