package main

import (
	"os"
	"os/exec"
	"path/filepath"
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
func openStudio() error        { return exec.Command("/usr/bin/open", studioURL).Run() }

func showError(text string) {
	_ = exec.Command("/usr/bin/osascript", "-e", `on run argv
display alert "PANDA MUSIC Karaoke Studio" message (item 1 of argv) as critical
end run`, text).Run()
}

func notifySetup() {
	_ = exec.Command("/usr/bin/osascript", "-e",
		`display notification "Студия откроется после установки окружения и моделей." with title "PANDA MUSIC Karaoke Studio"`).Run()
}
