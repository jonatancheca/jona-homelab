package main

import (
	_ "embed"
	"encoding/json"
	"regexp"
)

//go:embed VERSION
var embeddedVersion string

var counterPattern = regexp.MustCompile(`^1\.(0[0-9]|[1-9][0-9]+)$`)
var releaseVersionSuffix = regexp.MustCompile(`\(Companion (1\.[0-9]{2,})\)$`)

var platformVersions = func() map[string]string {
	var versions map[string]string
	if err := json.Unmarshal([]byte(embeddedVersion), &versions); err != nil {
		panic(err)
	}
	for _, platform := range []string{"windows-x64", "cachyos-x64"} {
		if !counterPattern.MatchString(versions[platform]) {
			panic("invalid Companion version for " + platform)
		}
	}
	return versions
}()

func companionVersion() string { return platformVersions[companionPlatform] }

// Older releases used one counter in the title. New packages carry their own counter as the asset label.
func publishedVersion(label, title string) string {
	if label == "" {
		label = title
	}
	match := releaseVersionSuffix.FindStringSubmatch(label)
	if match != nil && counterPattern.MatchString(match[1]) {
		return match[1]
	}
	return ""
}

// Canonical counters have at least two digits, then grow in length after 1.99.
func shouldInstallVersion(published, installed, installedTag string) bool {
	if len(published) != len(installed) {
		return len(published) > len(installed)
	}
	return published > installed || (published == installed && allowFirstPublishedUpdate(installedTag))
}
