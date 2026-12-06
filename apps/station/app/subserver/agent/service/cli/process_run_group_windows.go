//go:build windows

package cli

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"os"
	"os/exec"
	"syscall"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

// No Job handle/name is inherited by the native command. The sole invocation
// handle's abrupt closure also stops every descendant, including detached ones.
type windowsRunProcessGroup struct {
	job       windows.Handle
	jobName   string
	leader    windows.Handle
	process   *os.Process
	assigned  bool
	watchStop chan struct{}
	watchDone chan struct{}
	watchErr  error
}

func prepareRunProcessGroup(command *exec.Cmd) (runProcessGroup, error) {
	nonce := make([]byte, 32)
	if _, err := rand.Read(nonce); err != nil {
		return nil, err
	}
	name := nativeWindowsJobPrefix + hex.EncodeToString(nonce)
	jobName, err := windows.UTF16PtrFromString(name)
	if err != nil {
		return nil, err
	}
	job, err := windows.CreateJobObject(nil, jobName)
	if err != nil {
		return nil, err
	}
	group := &windowsRunProcessGroup{job: job, jobName: name}
	limits := windows.JOBOBJECT_EXTENDED_LIMIT_INFORMATION{}
	limits.BasicLimitInformation.LimitFlags = windows.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
	if _, err := windows.SetInformationJobObject(job, windows.JobObjectExtendedLimitInformation,
		uintptr(unsafe.Pointer(&limits)), uint32(unsafe.Sizeof(limits))); err != nil {
		group.close()
		return nil, err
	}
	// Assignment and the original Start receipt precede execution of user
	// code. A normal Start followed by Job assignment has a child-escape race.
	command.SysProcAttr = &syscall.SysProcAttr{CreationFlags: windows.CREATE_SUSPENDED}
	return group, nil
}

func (group *windowsRunProcessGroup) attach(process *os.Process) error {
	group.process = process
	if process == nil {
		return errors.New("native Start process handle is missing")
	}
	// os.Process retains the actual Start handle, keeping this suspended
	// process identity alive while the API obtains assignment rights.
	handle, err := windows.OpenProcess(windows.PROCESS_SET_QUOTA|windows.PROCESS_TERMINATE|
		windows.PROCESS_QUERY_LIMITED_INFORMATION|windows.SYNCHRONIZE, false, uint32(process.Pid))
	if err != nil {
		return err
	}
	group.leader = handle
	if err := windows.AssignProcessToJobObject(group.job, handle); err != nil {
		return err
	}
	group.assigned = true
	group.watchStop, group.watchDone = make(chan struct{}), make(chan struct{})
	go group.watchLeader()
	return nil
}

func (group *windowsRunProcessGroup) identity() (*nativeProcessIdentity, error) {
	if !group.assigned || group.leader == 0 || group.process == nil {
		return nil, errors.New("native Windows process has no original Job")
	}
	var creation, exit, kernel, user windows.Filetime
	if err := windows.GetProcessTimes(group.leader, &creation, &exit, &kernel, &user); err != nil {
		return nil, err
	}
	var session uint32
	if err := windows.ProcessIdToSessionId(uint32(group.process.Pid), &session); err != nil {
		return nil, err
	}
	boot, err := nativeWindowsBootID()
	if err != nil {
		return nil, err
	}
	return &nativeProcessIdentity{PID: group.process.Pid, Group: group.process.Pid,
		Start:   uint64(creation.HighDateTime)<<32 | uint64(creation.LowDateTime),
		JobName: group.jobName, WindowsSession: session, BootID: boot}, nil
}

func (group *windowsRunProcessGroup) watchLeader() {
	defer close(group.watchDone)
	for {
		select {
		case <-group.watchStop:
			return
		default:
		}
		state, err := windows.WaitForSingleObject(group.leader, 10)
		if err != nil {
			group.watchErr = err
			_ = windows.TerminateJobObject(group.job, 1)
			return
		}
		switch state {
		case windows.WAIT_OBJECT_0:
			// The native leader may exit while a detached child still holds
			// stdout. Stop that Job before the caller waits for pipe EOF.
			group.watchErr = windows.TerminateJobObject(group.job, 1)
			return
		case uint32(windows.WAIT_TIMEOUT):
		default:
			group.watchErr = errors.New("native Windows process wait failed")
			_ = windows.TerminateJobObject(group.job, 1)
			return
		}
	}
}

func (group *windowsRunProcessGroup) resume() error {
	if !group.assigned || group.process == nil {
		return errors.New("native Windows process has no original Job")
	}
	snapshot, err := windows.CreateToolhelp32Snapshot(windows.TH32CS_SNAPTHREAD, 0)
	if err != nil {
		return err
	}
	defer windows.CloseHandle(snapshot)
	entry := windows.ThreadEntry32{Size: uint32(unsafe.Sizeof(windows.ThreadEntry32{}))}
	var threadID uint32
	err = windows.Thread32First(snapshot, &entry)
	for err == nil {
		if entry.OwnerProcessID == uint32(group.process.Pid) {
			if threadID != 0 {
				return errors.New("native suspended process has multiple initial threads")
			}
			threadID = entry.ThreadID
		}
		entry.Size = uint32(unsafe.Sizeof(entry))
		err = windows.Thread32Next(snapshot, &entry)
	}
	if !errors.Is(err, windows.ERROR_NO_MORE_FILES) {
		return err
	}
	if threadID == 0 {
		return errors.New("native suspended process thread is missing")
	}
	thread, err := windows.OpenThread(windows.THREAD_SUSPEND_RESUME, false, threadID)
	if err != nil {
		return err
	}
	defer windows.CloseHandle(thread)
	previous, err := windows.ResumeThread(thread)
	if err != nil {
		return err
	}
	if previous != 1 {
		return errors.New("native initial thread was not suspended exactly once")
	}
	return nil
}

func (group *windowsRunProcessGroup) terminate() error { return group.kill() }
func (group *windowsRunProcessGroup) kill() error {
	err := windows.TerminateJobObject(group.job, 1)
	if !group.assigned && group.process != nil {
		// Assignment failed before any user code ran. Use os.Process's
		// original handle, never a process-name or recycled-PID kill.
		err = errors.Join(err, group.process.Kill())
	}
	return err
}

// Query the original held Job, not PID ancestry. A leader exit does not
// discharge descendants or their inherited stdout/stderr handles.
func (group *windowsRunProcessGroup) shutdown(grace time.Duration) error {
	if err := group.kill(); err != nil {
		return err
	}
	if grace <= 0 {
		grace = defaultTerminationGrace
	}
	deadline := time.Now().Add(grace)
	for {
		active, err := nativeWindowsJobActiveProcesses(group.job)
		if err != nil {
			return err
		}
		if active == 0 {
			if group.watchDone != nil {
				select {
				case <-group.watchDone:
					return group.watchErr
				case <-time.After(time.Until(deadline)):
					return errors.New("native Windows process wait was not joined")
				}
			}
			return nil
		}
		if time.Now().After(deadline) {
			return errors.New("native Windows Job shutdown was not confirmed")
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func (group *windowsRunProcessGroup) close() {
	if group.watchStop != nil {
		close(group.watchStop)
		<-group.watchDone
		group.watchStop = nil
	}
	if group.leader != 0 {
		_ = windows.CloseHandle(group.leader)
		group.leader = 0
	}
	if group.job != 0 {
		_ = windows.CloseHandle(group.job)
		group.job = 0
	}
}
