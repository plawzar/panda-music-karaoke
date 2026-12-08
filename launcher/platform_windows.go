package main

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
	"unsafe"
)

const platformLauncher = "Launch PANDA MUSIC Karaoke - Windows.bat"
const createNoWindow = 0x08000000

func platformSibling(executable string) string { return filepath.Dir(executable) }

func platformDataDir() (string, error) {
	root := os.Getenv("LOCALAPPDATA")
	if root == "" {
		return "", fmt.Errorf("каталог LOCALAPPDATA недоступен")
	}
	return filepath.Join(root, studioName), nil
}

func studioCommand() *exec.Cmd {
	child := exec.Command("cmd.exe")
	child.SysProcAttr = &syscall.SysProcAttr{
		HideWindow: true, CreationFlags: createNoWindow,
		CmdLine: `cmd.exe /d /s /c ""Launch PANDA MUSIC Karaoke - Windows.bat""`,
	}
	return child
}

func openStudio() error {
	url, _ := syscall.UTF16PtrFromString(studioURL)
	verb, _ := syscall.UTF16PtrFromString("open")
	result, _, _ := syscall.NewLazyDLL("shell32.dll").NewProc("ShellExecuteW").Call(
		0, uintptr(unsafe.Pointer(verb)), uintptr(unsafe.Pointer(url)), 0, 0, 1,
	)
	if result <= 32 {
		return fmt.Errorf("браузер не открылся (код %d)", result)
	}
	return nil
}

func message(text string, kind uintptr) {
	body, _ := syscall.UTF16PtrFromString(text)
	title, _ := syscall.UTF16PtrFromString(studioName)
	syscall.NewLazyDLL("user32.dll").NewProc("MessageBoxW").Call(0,
		uintptr(unsafe.Pointer(body)), uintptr(unsafe.Pointer(title)), kind)
}

func showError(text string) { message(text, 0x10) }

func notifySetup() {
	go message("Первый запуск устанавливает окружение и модели. Студия откроется автоматически после установки.", 0x40)
}
