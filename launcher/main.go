package main

import (
	"archive/zip"
	"bytes"
	"context"
	_ "embed"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"
)

const studioName = "PANDA MUSIC Karaoke Studio"
const studioURL = "http://127.0.0.1:8001/"

//go:embed studio.zip
var studioPackage []byte

var probeClient = &http.Client{Timeout: 2 * time.Second}

func probe() (bool, bool) {
	response, err := probeClient.Get(studioURL)
	if err != nil {
		return false, false
	}
	defer response.Body.Close()
	page, err := io.ReadAll(io.LimitReader(response.Body, 256*1024))
	return err == nil && response.StatusCode == http.StatusOK &&
		bytes.Contains(page, []byte(`id="studio"`)) && bytes.Contains(page, []byte("PANDA MUSIC")), true
}

func isInstall(path string) bool {
	for _, name := range []string{"VERSION", "app.py", platformLauncher} {
		if info, err := os.Stat(filepath.Join(path, name)); err != nil || !info.Mode().IsRegular() {
			return false
		}
	}
	return true
}

func installLocation() (string, error) {
	executable, err := os.Executable()
	if err != nil {
		return "", err
	}
	defaultPath, err := platformDataDir()
	if err != nil {
		return "", err
	}
	preferred := platformSibling(executable)
	home, _ := os.UserHomeDir()
	for _, path := range []string{preferred, defaultPath, filepath.Join(home, "Desktop", studioName)} {
		if isInstall(path) {
			return path, nil
		}
	}
	return defaultPath, nil
}

func unpackStudio(root string) error {
	if _, err := os.Stat(root); !errors.Is(err, os.ErrNotExist) {
		return fmt.Errorf("каталог уже существует или недоступен: %s", root)
	}
	if err := os.MkdirAll(filepath.Dir(root), 0755); err != nil {
		return err
	}
	stage, err := os.MkdirTemp(filepath.Dir(root), ".panda-karaoke-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(stage)

	pkg, err := zip.NewReader(bytes.NewReader(studioPackage), int64(len(studioPackage)))
	if err != nil {
		return err
	}
	for _, entry := range pkg.File {
		name, ok := strings.CutPrefix(entry.Name, studioName+"/")
		if !ok {
			return fmt.Errorf("неверный путь в пакете: %s", entry.Name)
		}
		name = strings.TrimSuffix(name, "/")
		if name == "" {
			continue
		}
		if !filepath.IsLocal(filepath.FromSlash(name)) || strings.Contains(name, "\\") {
			return fmt.Errorf("неверный путь в пакете: %s", name)
		}
		path := filepath.Join(stage, filepath.FromSlash(name))
		if entry.FileInfo().IsDir() {
			if err := os.MkdirAll(path, 0755); err != nil {
				return err
			}
			continue
		}
		if !entry.Mode().IsRegular() {
			return fmt.Errorf("неподдерживаемый тип файла: %s", name)
		}
		if err := extractFile(entry, path); err != nil {
			return err
		}
	}
	if !isInstall(stage) {
		return errors.New("в пакете нет файлов студии")
	}
	return os.Rename(stage, root)
}

func extractFile(entry *zip.File, path string) error {
	if err := os.MkdirAll(filepath.Dir(path), 0755); err != nil {
		return err
	}
	source, err := entry.Open()
	if err != nil {
		return err
	}
	defer source.Close()
	target, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, entry.Mode().Perm()|0600)
	if err != nil {
		return err
	}
	_, copyErr := io.Copy(target, source)
	return errors.Join(copyErr, target.Close())
}

func waitForStudio(ctx context.Context, done <-chan error) error {
	deadline := time.NewTimer(45 * time.Minute)
	defer deadline.Stop()
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case err := <-done:
			if err == nil {
				err = errors.New("процесс закрылся до запуска студии")
			}
			return err
		case <-deadline.C:
			return errors.New("ожидание запуска превысило 45 минут")
		case <-ticker.C:
			if ready, _ := probe(); ready {
				return nil
			}
		}
	}
}

func run(ctx context.Context) error {
	if ready, occupied := probe(); ready {
		return openStudio()
	} else if occupied {
		return errors.New("порт 8001 занят другим приложением")
	}

	// Reserving a local port prevents concurrent double-clicks from starting two setups.
	lock, err := net.Listen("tcp", "127.0.0.1:18001")
	if err != nil {
		if err := waitForStudio(ctx, nil); err != nil {
			return err
		}
		return openStudio()
	}
	defer lock.Close()
	if ready, _ := probe(); ready {
		return openStudio()
	}

	root, err := installLocation()
	if err != nil {
		return err
	}
	if !isInstall(root) {
		notifySetup()
		if err := unpackStudio(root); err != nil {
			return err
		}
	}
	logDir := filepath.Join(root, ".runtime")
	if err := os.MkdirAll(logDir, 0755); err != nil {
		return err
	}
	logPath := filepath.Join(logDir, "launcher.log")
	log, err := os.OpenFile(logPath, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	defer log.Close()

	child := studioCommand()
	child.Dir = root
	child.Env = append(os.Environ(), "PANDA_NO_BROWSER=1", "PANDA_STUDIO_PORT=8001",
		"PANDA_STUDIO_NATIVE=1", "PANDA_STUDIO_AUTO_UPDATE=1")
	child.Stdin = strings.NewReader("y\n")
	child.Stdout, child.Stderr = log, log
	cleanup, err := startStudio(child)
	if err != nil {
		return fmt.Errorf("%w\nЖурнал: %s", err, logPath)
	}
	defer cleanup()
	done := make(chan error, 1)
	go func() { done <- child.Wait() }()
	if err := waitForStudio(ctx, done); err != nil {
		return fmt.Errorf("%w\nЖурнал: %s", err, logPath)
	}
	if err := openStudio(); err != nil {
		return fmt.Errorf("%w\n%s", err, studioURL)
	}
	select {
	case err := <-done:
		return err
	case <-ctx.Done():
		return ctx.Err()
	}
}

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if err := run(ctx); err != nil && !errors.Is(err, context.Canceled) {
		showError(err.Error())
		os.Exit(1)
	}
}
