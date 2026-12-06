//go:build windows

package pluginruntime

import "os/exec"

func configureProcessGroup(cmd *exec.Cmd) {}
func (s *State) kill() error {
	if s.cmd == nil || s.cmd.Process == nil {
		return nil
	}
	return s.cmd.Process.Kill()
}
func (s *State) KillProcessGroupForTest() error { return s.kill() }
