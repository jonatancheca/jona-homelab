package main

import (
	"regexp"
	"testing"
)

func TestPublishedPlatformVersion(t *testing.T) {
	const oldTitle = "Jona Homelab main-000000000001 (Companion 1.05)"
	for _, tc := range []struct{ label, title, want string }{
		{"", oldTitle, "1.05"},
		{"Windows x64 (Companion 1.09)", oldTitle, "1.09"},
		{"CachyOS x86_64 (Companion 1.100)", "", "1.100"},
		{"invalid", oldTitle, ""},
		{"Windows x64 (Companion 1.009)", "", ""},
		{"", "unnumbered release", ""},
	} {
		if got := publishedVersion(tc.label, tc.title); got != tc.want {
			t.Errorf("publishedVersion(%q, %q) = %q, want %q", tc.label, tc.title, got, tc.want)
		}
	}
}

func TestUpdateOnlyForNewerPlatformCounterOrExplicitLocalActivation(t *testing.T) {
	const official = "main-111111111111"
	for _, tc := range []struct {
		published, installed, tag string
		want                      bool
	}{
		{"1.05", "1.05", official, false},
		{"1.100", "1.99", official, true},
		{"1.99", "1.100", official, false},
		{"1.07", "1.06", official, true},
		{"1.06", "1.07", "local-cachyos", false},
		{"1.06", "1.06", "local-cachyos", companionPlatform == "cachyos-x64"},
	} {
		if got := shouldInstallVersion(tc.published, tc.installed, tc.tag); got != tc.want {
			t.Errorf("shouldInstallVersion(%q, %q, %q) = %t, want %t", tc.published, tc.installed, tc.tag, got, tc.want)
		}
	}
}

func TestCompanionVersionFormat(t *testing.T) {
	if !regexp.MustCompile(`^1\.(0[0-9]|[1-9][0-9]+)$`).MatchString(companionVersion()) {
		t.Fatalf("VERSION must contain 1.00, 1.01, ..., 1.100: %q", companionVersion())
	}
}
