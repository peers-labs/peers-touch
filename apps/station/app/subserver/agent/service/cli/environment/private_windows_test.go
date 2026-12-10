//go:build windows

package environment

import (
	"os"
	"testing"

	"golang.org/x/sys/windows"
)

func TestPrivateWindowsNativeStateUsesActualDACL(t *testing.T) {
	directory := t.TempDir()
	if _, err := Build(directory, nil, nil); err != nil {
		t.Fatal(err)
	}
	root, err := os.OpenRoot(directory)
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()
	if err := PrivateEntry(root, "codex", 0700); err != nil {
		t.Fatal("native state does not have private Windows access", err)
	}
	output, err := root.OpenFile("codex/input", os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0400)
	if err != nil {
		t.Fatal(err)
	}
	if err := SetPrivatePermissions(output, 0400); err != nil {
		output.Close()
		t.Fatal(err)
	}
	if _, err := output.Write([]byte("original immutable bytes")); err != nil {
		output.Close()
		t.Fatal(err)
	}
	if err := output.Close(); err != nil {
		t.Fatal(err)
	}
	if err := PrivateEntry(root, "codex/input", 0400); err != nil {
		t.Fatal(err)
	}
	if writable, err := root.OpenFile("codex/input", os.O_WRONLY, 0600); err == nil {
		writable.Close()
		t.Fatal("immutable native input remained writable on Windows")
	}
	file, err := root.Open("codex")
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	sid, err := privateWindowsSID()
	if err != nil {
		t.Fatal(err)
	}
	broad, err := windows.SecurityDescriptorFromString("O:" + sid.String() +
		"D:P(A;OICI;FA;;;" + sid.String() + ")(A;OICI;FR;;;WD)")
	if err != nil {
		t.Fatal(err)
	}
	acl, _, err := broad.DACL()
	if err != nil {
		t.Fatal(err)
	}
	handle, err := privateWindowsSecurityHandle(file)
	if err != nil {
		t.Fatal(err)
	}
	defer windows.CloseHandle(handle)
	if err := windows.SetSecurityInfo(handle, windows.SE_FILE_OBJECT,
		windows.DACL_SECURITY_INFORMATION|windows.PROTECTED_DACL_SECURITY_INFORMATION, nil, nil, acl, nil); err != nil {
		t.Fatal(err)
	}
	// Reuse must refuse the changed grant before projecting credentials.
	if err := PrivateDirectory(root, "codex"); err == nil {
		t.Fatal("broadened Windows state was silently repaired or accepted")
	}
}

func TestPrivateWindowsPermissionsRemainOnOpenedDirectoryAfterReplacement(t *testing.T) {
	parent := t.TempDir()
	original := parent + "/original"
	retained := parent + "/retained"
	if err := os.Mkdir(original, 0700); err != nil {
		t.Fatal(err)
	}
	name, err := windows.UTF16PtrFromString(original)
	if err != nil {
		t.Fatal(err)
	}
	// Permit replacement while holding the object so this case exercises
	// identity confinement rather than the default directory share lock.
	handle, err := windows.CreateFile(name, windows.GENERIC_READ,
		windows.FILE_SHARE_READ|windows.FILE_SHARE_WRITE|windows.FILE_SHARE_DELETE,
		nil, windows.OPEN_EXISTING,
		windows.FILE_FLAG_BACKUP_SEMANTICS|windows.FILE_FLAG_OPEN_REPARSE_POINT, 0)
	if err != nil {
		t.Fatal(err)
	}
	file := os.NewFile(uintptr(handle), original)
	defer file.Close()
	if err := os.Rename(original, retained); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(original, 0700); err != nil {
		t.Fatal(err)
	}
	replacement, err := os.Open(original)
	if err != nil {
		t.Fatal(err)
	}
	defer replacement.Close()
	if err := SetPrivatePermissions(file, 0700); err != nil {
		t.Fatal(err)
	}
	if err := CheckPrivatePermissions(file, 0700); err != nil {
		t.Fatal("opened original directory lost its private DACL", err)
	}
	if err := CheckPrivatePermissions(replacement, 0700); err == nil {
		t.Fatal("permission update followed the replaced directory path")
	}
}
