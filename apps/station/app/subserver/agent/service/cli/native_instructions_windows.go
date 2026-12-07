package cli

import (
	"errors"
	"strings"
	"syscall"
	"unicode/utf16"
)

func validateNativeWindowsCommand(arguments []string) error {
	// Use the original Go process owner's quoting rather than a second
	// command-line encoder. CreateProcess includes the final NUL in its limit.
	escaped := make([]string, len(arguments))
	for index, argument := range arguments {
		escaped[index] = syscall.EscapeArg(argument)
	}
	if len(utf16.Encode([]rune(strings.Join(escaped, " "))))+1 > 32767 {
		return errors.New("native instruction command exceeds Windows's 32767 UTF-16 unit limit")
	}
	return nil
}
