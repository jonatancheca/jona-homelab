//go:build windows

package main

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestMain(m *testing.M) {
	directory, err := os.MkdirTemp("", "companion-tests-")
	if err != nil {
		panic(err)
	}
	_ = os.Setenv("ProgramData", directory)
	pipeName = fmt.Sprintf(`\\.\pipe\JonaHomelabCompanion-test-%d`, os.Getpid())
	instance := os.Getenv("COMPANION_TEST_INSTANCE")
	if instance == "" {
		instance = fmt.Sprint(os.Getpid())
	}
	windowClassName += "-test-" + instance
	trayMutexName += "-test-" + instance
	code := m.Run()
	_ = os.RemoveAll(directory)
	os.Exit(code)
}

func TestRecentServiceLogsAcrossRotation(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "service.log")
	if err := os.WriteFile(filepath.Join(dir, "install.log"), []byte("installer only"), 0600); err != nil {
		t.Fatal(err)
	}
	if got, err := recentServiceLogs(dir); err != nil || got != "" {
		t.Fatalf("empty log: %q, %v", got, err)
	}
	var entries []string
	for i := 1; i <= 105; i++ {
		entries = append(entries, fmt.Sprintf("event %d", i))
	}
	if err := os.WriteFile(path+".1", []byte(strings.Join(entries[:100], "\r\n")+"\r\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(strings.Join(entries[100:], "\n")), 0600); err != nil {
		t.Fatal(err)
	}
	if got, err := recentServiceLogs(dir); err != nil || got != strings.Join(entries[5:], "\n") {
		t.Fatalf("expected latest 100 in order across both files: %v, %q", err, got)
	}
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	if got, err := recentServiceLogs(dir); err != nil || got != strings.Join(entries[:100], "\n") {
		t.Fatalf("missing active file during rotation: %v, %q", err, got)
	}
}

func TestLogRotationBoundsDiskUsage(t *testing.T) {
	path := filepath.Join(t.TempDir(), "service.log")
	for i := 0; i < 10; i++ {
		if err := appendLog(path, []byte(strings.Repeat("x", 32)), 64); err != nil {
			t.Fatal(err)
		}
	}
	for _, file := range []string{path, path + ".1"} {
		info, err := os.Stat(file)
		if err != nil || info.Size() > 64 {
			t.Fatalf("unbounded log: %v", err)
		}
	}
}
