package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"syscall"
	"time"
)

const platformLauncher = "Launch PANDA MUSIC Karaoke - Mac.command"

func platformSibling(executable string) string {
	return filepath.Dir(filepath.Dir(filepath.Dir(filepath.Dir(executable))))
}

func platformDataDir() (string, error) {
	root, err := os.UserConfigDir()
	return filepath.Join(root, studioName), err
}

func studioCommand() *exec.Cmd { return exec.Command("/bin/sh", platformLauncher) }

// Keep the runtime and all of its descendants in a dedicated process group.
func startStudio(child *exec.Cmd) (func(), error) {
	child.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	child.Env = append(child.Env, "PANDA_STUDIO_LAUNCHER_PID="+strconv.Itoa(os.Getpid()))
	if err := child.Start(); err != nil {
		return nil, err
	}
	group := -child.Process.Pid
	return func() {
		_ = child.Process.Signal(syscall.SIGTERM)
		deadline := time.Now().Add(12 * time.Second)
		for child.Process.Signal(syscall.Signal(0)) == nil && time.Now().Before(deadline) {
			time.Sleep(50 * time.Millisecond)
		}
		if syscall.Kill(group, syscall.SIGTERM) != nil {
			return
		}
		deadline = time.Now().Add(2 * time.Second)
		for syscall.Kill(group, 0) == nil && time.Now().Before(deadline) {
			time.Sleep(50 * time.Millisecond)
		}
		_ = syscall.Kill(group, syscall.SIGKILL)
	}, nil
}

func openStudio() error { return exec.Command("/usr/bin/open", studioURL).Run() }

func showError(text string) {
	_ = exec.Command("/usr/bin/osascript", "-e", `on run argv
display alert "PANDA MUSIC Karaoke Studio" message (item 1 of argv) as critical
end run`, text).Run()
}

func notifySetup() {
	_ = exec.Command("/usr/bin/osascript", "-e",
		`display notification "Студия откроется после установки окружения и моделей." with title "PANDA MUSIC Karaoke Studio"`).Run()
}
