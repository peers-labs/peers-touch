//go:build windows

package environment

import (
	"errors"
	"os"
	"runtime"
	"unsafe"

	"golang.org/x/sys/windows"
)

func privateWindowsSID() (*windows.SID, error) {
	user, err := windows.GetCurrentProcessToken().GetTokenUser()
	if err != nil {
		return nil, err
	}
	return user.User.Sid, nil
}

// An empty NT name reopens the retained file object, including directories.
// ReOpenFile refuses directory handles; reopening by path could follow a
// replacement junction instead of changing the original object's DACL.
func privateWindowsSecurityHandle(file *os.File) (windows.Handle, error) {
	info, err := file.Stat()
	if err != nil {
		return 0, err
	}
	name, err := windows.NewNTUnicodeString("")
	if err != nil {
		return 0, err
	}
	attributes := windows.OBJECT_ATTRIBUTES{
		RootDirectory: windows.Handle(file.Fd()), ObjectName: name,
		Attributes: windows.OBJ_DONT_REPARSE,
	}
	attributes.Length = uint32(unsafe.Sizeof(attributes))
	options := uint32(windows.FILE_OPEN_REPARSE_POINT | windows.FILE_NON_DIRECTORY_FILE)
	if info.IsDir() {
		options = windows.FILE_OPEN_REPARSE_POINT | windows.FILE_DIRECTORY_FILE
	}
	var handle windows.Handle
	var status windows.IO_STATUS_BLOCK
	err = windows.NtCreateFile(&handle, windows.WRITE_DAC|windows.WRITE_OWNER|windows.READ_CONTROL|windows.FILE_READ_ATTRIBUTES,
		&attributes, &status, nil, 0,
		windows.FILE_SHARE_READ|windows.FILE_SHARE_WRITE|windows.FILE_SHARE_DELETE,
		windows.FILE_OPEN, options, 0, 0)
	runtime.KeepAlive(name)
	if err != nil {
		return 0, err
	}
	var original, reopened windows.ByHandleFileInformation
	err = windows.GetFileInformationByHandle(windows.Handle(file.Fd()), &original)
	if err == nil {
		err = windows.GetFileInformationByHandle(handle, &reopened)
	}
	runtime.KeepAlive(file)
	if err != nil || original.VolumeSerialNumber != reopened.VolumeSerialNumber ||
		original.FileIndexHigh != reopened.FileIndexHigh || original.FileIndexLow != reopened.FileIndexLow {
		windows.CloseHandle(handle)
		if err != nil {
			return 0, err
		}
		return 0, errors.New("private CLI entry changed while reopening its security handle")
	}
	return handle, nil
}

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
	handle, err := privateWindowsSecurityHandle(file)
	if err != nil {
		return err
	}
	defer windows.CloseHandle(handle)
	err = windows.SetSecurityInfo(handle, windows.SE_FILE_OBJECT,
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
