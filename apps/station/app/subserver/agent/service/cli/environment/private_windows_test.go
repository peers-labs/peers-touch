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
	handle, _, callErr := reopenPrivateFile.Call(file.Fd(), uintptr(windows.WRITE_DAC),
		uintptr(windows.FILE_SHARE_READ|windows.FILE_SHARE_WRITE|windows.FILE_SHARE_DELETE),
		uintptr(windows.FILE_FLAG_BACKUP_SEMANTICS))
	if windows.Handle(handle) == windows.InvalidHandle {
		t.Fatal(callErr)
	}
	defer windows.CloseHandle(windows.Handle(handle))
	if err := windows.SetSecurityInfo(windows.Handle(handle), windows.SE_FILE_OBJECT,
		windows.DACL_SECURITY_INFORMATION|windows.PROTECTED_DACL_SECURITY_INFORMATION, nil, nil, acl, nil); err != nil {
		t.Fatal(err)
	}
	// Reuse must refuse the changed grant before projecting credentials.
	if err := PrivateDirectory(root, "codex"); err == nil {
		t.Fatal("broadened Windows state was silently repaired or accepted")
	}
}
