package main

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os/exec"
	"strings"
	"time"
)

var errPowerUnsupported = errors.New("power state unavailable in logind")

func systemCommand(timeout time.Duration, binary string, args ...string) (string, error) {
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	command := exec.CommandContext(ctx, binary, args...)
	var stderr bytes.Buffer
	command.Stderr = &stderr
	out, err := command.Output()
	message := strings.TrimSpace(string(out))
	if err != nil {
		return "", fmt.Errorf("%s: %w: %.400s", binary, err, strings.TrimSpace(stderr.String()))
	}
	return message, nil
}

func changePower(verb string, force bool) error {
	policy := "--check-inhibitors=yes"
	if force {
		policy = "--check-inhibitors=no"
	}
	_, err := systemCommand(5*time.Second, "/usr/bin/systemctl", "--no-ask-password", "--no-block", policy, verb)
	return err
}

func executeShutdown(force bool) error { return changePower("poweroff", force) }

func callLogind(method string, args ...string) (string, error) {
	command := []string{"--system", "--allow-interactive-authorization=no", "call", "org.freedesktop.login1", "/org/freedesktop/login1", "org.freedesktop.login1.Manager", method}
	return systemCommand(4*time.Second, "/usr/bin/busctl", append(command, args...)...)
}

func prepareSuspend(action powerAction) (func() error, error) {
	return prepareLogindSuspend(action, callLogind)
}

func prepareLogindSuspend(action powerAction, call func(string, ...string) (string, error)) (func() error, error) {
	var capability string
	var execute func() error
	switch action {
	case powerSleep:
		capability = "CanSuspend"
		execute = func() error {
			// SD_LOGIND_ROOT_CHECK_INHIBITORS makes logind honor application locks even for root.
			_, err := call("SuspendWithFlags", "t", "1")
			return err
		}
	case powerHibernate:
		capability = "CanHibernate"
		execute = func() error { return changePower("hibernate", false) }
	default:
		return nil, errPowerUnsupported
	}
	out, err := call(capability)
	if err != nil {
		return nil, err
	}
	if out != "s \"yes\"" {
		return nil, fmt.Errorf("%w: %s returned %s", errPowerUnsupported, capability, out)
	}
	return execute, nil
}
