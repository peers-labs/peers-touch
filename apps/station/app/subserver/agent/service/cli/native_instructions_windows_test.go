package cli

import (
	"strings"
	"testing"
)

func TestNativeWindowsInstructionsRespectActualCommandLineLimit(t *testing.T) {
	for _, arguments := range [][]string{{strings.Repeat("x", 32766)}, {strings.Repeat("🧭", 16383)}} {
		if err := validateNativeWindowsCommand(arguments); err != nil {
			t.Fatal("valid native command was refused", err)
		}
	}
	for _, arguments := range [][]string{{strings.Repeat("x", 32767)}, {strings.Repeat("🧭", 16384)},
		{"native", strings.Repeat(`\" `, 8192)}} {
		if err := validateNativeWindowsCommand(arguments); err == nil {
			t.Fatal("oversized quoted native instructions were admitted")
		}
	}
}
