package environment

import (
	"errors"
	"os"
)

// PrivateEntry checks the opened object as well as the root-relative entry.
// Windows privacy is its DACL, not the synthetic Unix bits returned by Stat.
func PrivateEntry(root *os.Root, name string, mode os.FileMode) error {
	info, err := root.Lstat(name)
	if err != nil {
		return err
	}
	if info.Mode()&os.ModeSymlink != 0 || (!info.IsDir() && !info.Mode().IsRegular()) {
		return errors.New("private CLI entry is not an original file or directory")
	}
	file, err := root.Open(name)
	if err != nil {
		return err
	}
	defer file.Close()
	opened, err := file.Stat()
	if err != nil || !os.SameFile(info, opened) {
		return errors.New("private CLI entry changed while opening")
	}
	return CheckPrivatePermissions(file, mode)
}

// PrivateDirectory sets permissions only on newly created entries. Existing
// replaced/broadened state is refused, never silently repaired before launch.
func PrivateDirectory(root *os.Root, name string) error {
	err := root.Mkdir(name, 0700)
	created := err == nil
	if err != nil && !errors.Is(err, os.ErrExist) {
		return err
	}
	info, err := root.Lstat(name)
	if err != nil || !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
		return errors.New("private CLI directory was replaced")
	}
	file, err := root.Open(name)
	if err != nil {
		return err
	}
	defer file.Close()
	opened, err := file.Stat()
	if err != nil || !os.SameFile(info, opened) {
		return errors.New("private CLI directory changed while opening")
	}
	if created {
		if err := SetPrivatePermissions(file, 0700); err != nil {
			return err
		}
	}
	return CheckPrivatePermissions(file, 0700)
}
