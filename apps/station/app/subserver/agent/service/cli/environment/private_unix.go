//go:build !windows

package environment

import (
	"errors"
	"os"
)

func SetPrivatePermissions(file *os.File, mode os.FileMode) error {
	return file.Chmod(mode)
}

func CheckPrivatePermissions(file *os.File, mode os.FileMode) error {
	info, err := file.Stat()
	if err != nil {
		return err
	}
	if info.Mode().Perm() != mode.Perm() {
		return errors.New("private CLI entry permissions changed")
	}
	return nil
}
