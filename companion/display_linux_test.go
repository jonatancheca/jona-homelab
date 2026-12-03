package main

import (
	"errors"
	"slices"
	"testing"
	"time"
)

func TestWakeDisplayRunsInActiveWaylandUserSession(t *testing.T) {
	var calls [][]string
	commandError := errors.New("test command failure")
	err := wakeDisplayInSession(func(_ time.Duration, executable string, args ...string) (string, error) {
		calls = append(calls, append([]string{executable}, args...))
		switch len(calls) {
		case 1:
			return "4", nil
		case 2:
			return "User=1001\nClass=user\nActive=yes\nType=wayland", nil
		default:
			return "", commandError
		}
	})
	if !errors.Is(err, commandError) || len(calls) != 3 {
		t.Fatalf("display request returned %v with calls %v", err, calls)
	}
	command := calls[2]
	if command[0] != "/usr/bin/systemd-run" || !slices.Contains(command, "--uid=1001") || !slices.Contains(command, "--setenv=XDG_RUNTIME_DIR=/run/user/1001") || !slices.Contains(command, "--user") || !slices.Equal(command[len(command)-3:], []string{kscreenDoctor, "--dpms", "on"}) {
		t.Fatalf("display command did not target the active user session: %v", command)
	}
}

func TestWakeDisplayRejectsUnavailableSessions(t *testing.T) {
	for _, properties := range []string{
		"User=1001\nClass=user\nActive=yes\nType=x11",
		"User=1001\nClass=user\nActive=no\nType=wayland",
		"User=1001\nClass=greeter\nActive=yes\nType=wayland",
		"User=0\nClass=user\nActive=yes\nType=wayland",
	} {
		calls := 0
		err := wakeDisplayInSession(func(_ time.Duration, _ string, _ ...string) (string, error) {
			calls++
			if calls == 1 {
				return "4", nil
			}
			return properties, nil
		})
		if !errors.Is(err, errPowerUnsupported) || calls != 2 {
			t.Errorf("unexpected result for %q: %v, %d commands", properties, err, calls)
		}
	}
}
