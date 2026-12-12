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

// Assign the suspended launcher shell before it can create any descendants.
func startStudio(child *exec.Cmd) (func(), error) {
	kernel := syscall.NewLazyDLL("kernel32.dll")
	job, _, err := kernel.NewProc("CreateJobObjectW").Call(0, 0)
	if job == 0 {
		return nil, err
	}
	closeJob := func() { _ = syscall.CloseHandle(syscall.Handle(job)) }
	// JOBOBJECT_EXTENDED_LIMIT_INFORMATION for the 64-bit Windows build.
	type extendedLimits struct {
		processTime, jobTime         int64
		flags                        uint32
		minWorkingSet, maxWorkingSet uintptr
		activeProcessLimit           uint32
		affinity                     uintptr
		priority, scheduling         uint32
		io                           [6]uint64
		memory                       [4]uintptr
	}
	limits := extendedLimits{flags: 0x2000} // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
	if ok, _, err := kernel.NewProc("SetInformationJobObject").Call(
		job, 9, uintptr(unsafe.Pointer(&limits)), unsafe.Sizeof(limits),
	); ok == 0 {
		closeJob()
		return nil, err
	}
	if child.SysProcAttr == nil {
		child.SysProcAttr = &syscall.SysProcAttr{}
	}
	child.SysProcAttr.CreationFlags |= 0x00000004 // CREATE_SUSPENDED
	if err := child.Start(); err != nil {
		closeJob()
		return nil, err
	}
	err = assignAndResume(kernel, job, uint32(child.Process.Pid))
	if err != nil {
		_ = child.Process.Kill()
		_ = child.Wait()
		closeJob()
		return nil, err
	}
	return closeJob, nil
}

func assignAndResume(kernel *syscall.LazyDLL, job uintptr, pid uint32) error {
	const processSetQuotaAndTerminate = 0x0101
	process, err := syscall.OpenProcess(processSetQuotaAndTerminate, false, pid)
	if err != nil {
		return err
	}
	defer syscall.CloseHandle(process)
	if ok, _, err := kernel.NewProc("AssignProcessToJobObject").Call(job, uintptr(process)); ok == 0 {
		return err
	}

	const snapshotThreads = 0x00000004
	snapshot, err := syscall.CreateToolhelp32Snapshot(snapshotThreads, 0)
	if err != nil {
		return err
	}
	defer syscall.CloseHandle(snapshot)
	type threadEntry struct {
		size, usage, id, owner uint32
		priority, delta        int32
		flags                  uint32
	}
	entry := threadEntry{size: uint32(unsafe.Sizeof(threadEntry{}))}
	first := kernel.NewProc("Thread32First")
	next := kernel.NewProc("Thread32Next")
	ok, _, scanErr := first.Call(uintptr(snapshot), uintptr(unsafe.Pointer(&entry)))
	for ok != 0 {
		if entry.owner == pid {
			const threadSuspendResume = 0x0002
			thread, _, err := kernel.NewProc("OpenThread").Call(threadSuspendResume, 0, uintptr(entry.id))
			if thread == 0 {
				return err
			}
			defer syscall.CloseHandle(syscall.Handle(thread))
			count, _, err := kernel.NewProc("ResumeThread").Call(thread)
			if uint32(count) == 0xffffffff {
				return err
			}
			return nil
		}
		ok, _, scanErr = next.Call(uintptr(snapshot), uintptr(unsafe.Pointer(&entry)))
	}
	return fmt.Errorf("не удалось найти стартовый поток студии: %w", scanErr)
}
