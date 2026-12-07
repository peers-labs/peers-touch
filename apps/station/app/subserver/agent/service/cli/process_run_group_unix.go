//go:build !windows

package cli

import (
	"os"
	"os/exec"
	"time"
)

type unixRunProcessGroup struct{ process *os.Process }

func (*unixRunProcessGroup) setTerminationGrace(time.Duration) {}

func prepareRunProcessGroup(command *exec.Cmd) (runProcessGroup, error) {
	configureProcessGroup(command)
	return &unixRunProcessGroup{}, nil
}

func (group *unixRunProcessGroup) attach(process *os.Process) error {
	group.process = process
	return nil
}
func (*unixRunProcessGroup) resume() error { return nil }
func (group *unixRunProcessGroup) identity() (*nativeProcessIdentity, error) {
	return captureNativeProcess(group.process)
}
func (group *unixRunProcessGroup) terminate() error {
	return terminateProcessGroup(group.process)
}
func (group *unixRunProcessGroup) kill() error {
	return killProcessGroup(group.process)
}
func (group *unixRunProcessGroup) shutdown(grace time.Duration) error {
	return shutdownProcessGroup(group.process, grace)
}
func (*unixRunProcessGroup) close() {}
