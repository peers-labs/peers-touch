//go:build windows

package environment

import (
	"errors"
	"os"
	"runtime"
	"unsafe"

	"golang.org/x/sys/windows"
)

var reopenPrivateFile = windows.NewLazySystemDLL("kernel32.dll").NewProc("ReOpenFile")

func privateWindowsSID() (*windows.SID, error) {
	user, err := windows.GetCurrentProcessToken().GetTokenUser()
	if err != nil {
		return nil, err
	}
	return user.User.Sid, nil
}

// ReOpenFile adds WRITE_DAC to the original file object. It never re-resolves a
// filesystem path that the native task could replace with a junction.
func SetPrivatePermissions(file *os.File, mode os.FileMode) error {
	sid, err := privateWindowsSID()
	if err != nil {
		return err
	}
	info, err := file.Stat()
	if err != nil {
		return err
	}
	access, inheritance := "FA", ""
	if info.IsDir() {
		inheritance = "OICI"
	} else if mode.Perm()&0200 == 0 {
		access = "FR"
	}
	descriptor, err := windows.SecurityDescriptorFromString("O:" + sid.String() +
		"D:P(A;" + inheritance + ";" + access + ";;;" + sid.String() + ")")
	if err != nil {
		return err
	}
	acl, _, err := descriptor.DACL()
	if err != nil {
		return err
	}
	flags := uintptr(windows.FILE_FLAG_OPEN_REPARSE_POINT)
	if info.IsDir() {
		flags |= windows.FILE_FLAG_BACKUP_SEMANTICS
	}
	handle, _, callErr := reopenPrivateFile.Call(file.Fd(),
		uintptr(windows.WRITE_DAC|windows.WRITE_OWNER|windows.READ_CONTROL),
		uintptr(windows.FILE_SHARE_READ|windows.FILE_SHARE_WRITE|windows.FILE_SHARE_DELETE), flags)
	if windows.Handle(handle) == windows.InvalidHandle {
		return callErr
	}
	defer windows.CloseHandle(windows.Handle(handle))
	err = windows.SetSecurityInfo(windows.Handle(handle), windows.SE_FILE_OBJECT,
		windows.OWNER_SECURITY_INFORMATION|windows.DACL_SECURITY_INFORMATION|windows.PROTECTED_DACL_SECURITY_INFORMATION,
		sid, nil, acl, nil)
	runtime.KeepAlive(descriptor)
	runtime.KeepAlive(sid)
	return err
}

func CheckPrivatePermissions(file *os.File, mode os.FileMode) error {
	sid, err := privateWindowsSID()
	if err != nil {
		return err
	}
	descriptor, err := windows.GetSecurityInfo(windows.Handle(file.Fd()), windows.SE_FILE_OBJECT,
		windows.OWNER_SECURITY_INFORMATION|windows.DACL_SECURITY_INFORMATION)
	if err != nil {
		return err
	}
	owner, _, err := descriptor.Owner()
	if err != nil || owner == nil || !owner.Equals(sid) {
		return errors.New("private CLI entry has a different Windows owner")
	}
	acl, _, err := descriptor.DACL()
	if err != nil || acl == nil || acl.AceCount == 0 {
		return errors.New("private CLI entry has no restrictive Windows DACL")
	}
	readable, writable := false, false
	for i := uint32(0); i < uint32(acl.AceCount); i++ {
		var ace *windows.ACCESS_ALLOWED_ACE
		if err := windows.GetAce(acl, i, &ace); err != nil {
			return err
		}
		if ace.Header.AceType != windows.ACCESS_ALLOWED_ACE_TYPE {
			return errors.New("private CLI entry has an unsupported Windows ACE")
		}
		// Even an inherited grant must name only this execution principal.
		grantee := (*windows.SID)(unsafe.Pointer(&ace.SidStart))
		if !grantee.Equals(sid) {
			return errors.New("private CLI entry grants another Windows principal")
		}
		if ace.Header.AceFlags&windows.INHERIT_ONLY_ACE != 0 {
			continue
		}
		readable = readable || ace.Mask&windows.FILE_READ_DATA != 0
		writable = writable || ace.Mask&(windows.FILE_WRITE_DATA|windows.FILE_APPEND_DATA|
			windows.FILE_WRITE_EA|windows.FILE_WRITE_ATTRIBUTES|windows.DELETE) != 0
	}
	runtime.KeepAlive(descriptor)
	if !readable || (mode.Perm()&0200 == 0 && writable) ||
		(mode.Perm()&0200 != 0 && !writable) {
		return errors.New("private CLI entry Windows access changed")
	}
	return nil
}
