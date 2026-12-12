package main

import (
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"
)

func TestLauncherCleansUpDescendants(t *testing.T) {
	addressFile := filepath.Join(t.TempDir(), "listener")
	child := exec.Command(os.Args[0], "-test.run=^TestStudioProcessHelper$")
	child.Env = append(os.Environ(), "PANDA_TEST_PROCESS=parent", "PANDA_TEST_ADDRESS="+addressFile)
	cleanup, err := startStudio(child)
	if err != nil {
		t.Fatal(err)
	}
	defer func() {
		if cleanup != nil {
			cleanup()
		}
	}()
	if err := child.Wait(); err != nil {
		t.Fatal(err)
	}

	address, err := os.ReadFile(addressFile)
	if err != nil {
		t.Fatal(err)
	}
	dials := func() bool {
		connection, err := net.DialTimeout("tcp", string(address), 100*time.Millisecond)
		if err != nil {
			return false
		}
		connection.Close()
		return true
	}
	if !dials() {
		t.Fatal("descendant did not survive its immediate parent")
	}
	cleanup()
	cleanup = nil
	deadline := time.Now().Add(5 * time.Second)
	for dials() {
		if time.Now().After(deadline) {
			t.Fatal("descendant outlived launcher cleanup")
		}
		time.Sleep(50 * time.Millisecond)
	}
}

func TestStudioProcessHelper(t *testing.T) {
	addressFile := os.Getenv("PANDA_TEST_ADDRESS")
	switch os.Getenv("PANDA_TEST_PROCESS") {
	case "parent":
		child := exec.Command(os.Args[0], "-test.run=^TestStudioProcessHelper$")
		child.Env = append(os.Environ(), "PANDA_TEST_PROCESS=descendant")
		if err := child.Start(); err != nil {
			t.Fatal(err)
		}
		deadline := time.Now().Add(10 * time.Second)
		for {
			if address, err := os.ReadFile(addressFile); err == nil && len(address) > 0 {
				return
			}
			if time.Now().After(deadline) {
				t.Fatal("descendant failed to announce its listener")
			}
			time.Sleep(50 * time.Millisecond)
		}
	case "descendant":
		listener, err := net.Listen("tcp", "127.0.0.1:0")
		if err != nil {
			t.Fatal(err)
		}
		defer listener.Close()
		if err := os.WriteFile(addressFile, []byte(listener.Addr().String()), 0600); err != nil {
			t.Fatal(err)
		}
		time.Sleep(30 * time.Second)
	}
}
