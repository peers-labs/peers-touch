package cli

import (
	"errors"
	"os"
)

// ResetNativeState removes native account/session/configuration state while
// retaining the original immutable Skill/input dependencies for this
// Conversation. Only explicit Conversation deletion releases those bytes.
func ResetNativeState(home string) error {
	info, err := os.Lstat(home)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil || !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
		return errors.New("native reset HOME is not an owned directory")
	}
	root, err := os.OpenRoot(home)
	if err != nil {
		return err
	}
	defer root.Close()
	return resetNativeStateRoot(root)
}

func resetNativeStateRoot(home *os.Root) error {
	info, err := home.Lstat("state")
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil || !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
		return errors.New("native reset state is not an owned directory")
	}
	state, err := home.OpenRoot("state")
	if err != nil {
		return err
	}
	defer state.Close()
	reader, err := state.Open(".")
	if err != nil {
		return err
	}
	entries, readErr := reader.ReadDir(-1)
	closeErr := reader.Close()
	if readErr != nil || closeErr != nil {
		return errors.New("native reset state cannot be read")
	}
	retained := false
	for _, entry := range entries {
		if entry.Name() == "native-inputs" {
			info, err := state.Lstat(entry.Name())
			if err != nil || !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
				return errors.New("native immutable dependencies were replaced")
			}
			retained = true
			continue
		}
		if err := removeNativeLocationEntry(state, entry.Name()); err != nil {
			return err
		}
	}
	if !retained {
		return home.Remove("state")
	}
	return nil
}
