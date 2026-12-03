package main

import (
	"fmt"
	"os/exec"
	"strconv"
	"strings"
	"time"
)

const kscreenDoctor = "/usr/bin/kscreen-doctor"

func canWakeDisplay() bool {
	_, err := exec.LookPath(kscreenDoctor)
	return err == nil
}

func wakeDisplay() error {
	if !canWakeDisplay() {
		return errPowerUnsupported
	}
	return wakeDisplayInSession(systemCommand)
}

func wakeDisplayInSession(run func(time.Duration, string, ...string) (string, error)) error {
	const loginctl = "/usr/bin/loginctl"
	const systemdRun = "/usr/bin/systemd-run"
	session, err := run(time.Second, loginctl, "show-seat", "-p", "ActiveSession", "--value", "seat0")
	if err != nil {
		return err
	}
	if session == "" {
		return errPowerUnsupported
	}

	properties, err := run(time.Second, loginctl, "show-session", "-p", "Type", "-p", "Class", "-p", "Active", "-p", "User", "--", session)
	if err != nil {
		return err
	}
	values := make(map[string]string)
	for _, line := range strings.Split(properties, "\n") {
		if key, value, ok := strings.Cut(line, "="); ok {
			values[key] = value
		}
	}
	uid, err := strconv.ParseUint(values["User"], 10, 32)
	if err != nil || uid == 0 || values["Type"] != "wayland" || values["Class"] != "user" || values["Active"] != "yes" {
		return errPowerUnsupported
	}

	// Start the command in the user's systemd manager, which has Plasma's Wayland environment.
	// The system unit starts it as that user outside the Companion service's ProtectHome namespace.
	_, err = run(5*time.Second, systemdRun,
		"--no-ask-password", "--quiet", "--pipe", "--wait", "--collect", "--service-type=exec", "--property=RuntimeMaxSec=4s",
		fmt.Sprintf("--uid=%d", uid), fmt.Sprintf("--setenv=XDG_RUNTIME_DIR=/run/user/%d", uid),
		systemdRun, "--user", "--no-ask-password", "--quiet", "--pipe", "--wait", "--collect", "--service-type=exec",
		"--property=RuntimeMaxSec=3s", "--setenv=QT_QPA_PLATFORM=wayland", kscreenDoctor, "--dpms", "on",
	)
	return err
}
