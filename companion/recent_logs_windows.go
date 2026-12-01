//go:build windows

package main

import (
	"bytes"
	"errors"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"golang.org/x/sys/windows"
)

const recentLogCount = 100

// Keep the service free to append or rotate while a viewer holds a snapshot.
func readLogTail(path string, count int) ([]string, os.FileInfo, error) {
	name, err := windows.UTF16PtrFromString(path)
	if err != nil {
		return nil, nil, err
	}
	handle, err := windows.CreateFile(name, windows.GENERIC_READ,
		windows.FILE_SHARE_READ|windows.FILE_SHARE_WRITE|windows.FILE_SHARE_DELETE,
		nil, windows.OPEN_EXISTING, windows.FILE_ATTRIBUTE_NORMAL, 0)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil, nil
	}
	if err != nil {
		return nil, nil, err
	}
	file := os.NewFile(uintptr(handle), path)
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		return nil, nil, err
	}
	// The writer rotates at logMaxBytes. Bound reads even for a damaged file.
	start := max(int64(0), info.Size()-logMaxBytes)
	data, err := io.ReadAll(io.NewSectionReader(file, start, info.Size()-start))
	if err != nil {
		return nil, nil, err
	}
	if start != 0 {
		_, data, _ = bytes.Cut(data, []byte{'\n'})
	}
	var lines []string
	for len(lines) < count {
		data = bytes.TrimRight(data, "\r\n")
		if len(data) == 0 {
			break
		}
		lineStart := bytes.LastIndexByte(data, '\n') + 1
		lines = append(lines, string(data[lineStart:]))
		data = data[:lineStart]
	}
	slices.Reverse(lines)
	return lines, info, nil
}

func recentServiceLogs(directory string) (string, error) {
	path := filepath.Join(directory, "service.log")
	current, currentInfo, err := readLogTail(path, recentLogCount)
	if err != nil || len(current) == recentLogCount {
		return strings.Join(current, "\n"), err
	}
	previous, previousInfo, err := readLogTail(path+".1", recentLogCount-len(current))
	if err != nil {
		return "", err
	}
	// If rotation happened between the two opens, the old snapshot is already
	// present in current. It was the latest data at the first open.
	if currentInfo != nil && previousInfo != nil && os.SameFile(currentInfo, previousInfo) {
		return strings.Join(current, "\n"), nil
	}
	return strings.Join(append(previous, current...), "\n"), nil
}

func readLocalServiceLogs() (string, error) {
	// Both the ordinary and elevated viewer resolve the fixed system location.
	root, err := windows.KnownFolderPath(windows.FOLDERID_ProgramData, 0)
	if err != nil {
		return "", err
	}
	return recentServiceLogs(filepath.Join(root, dataDirectoryName))
}

func logBody(text string, err error) string {
	if err != nil {
		return "Could not read the service log.\n" + err.Error()
	}
	if text == "" {
		return "No service log entries yet."
	}
	return text
}

func recentLogsDialog(text string, err error) dialogContent {
	return dialogContent{
		title: "Recent service logs", body: logBody(text, err),
		refreshBody: func() string { return logBody(readLocalServiceLogs()) },
	}
}

func (t *trayApplication) openRecentLogs() {
	text, err := readLocalServiceLogs()
	if !errors.Is(err, os.ErrPermission) {
		t.showDialog(recentLogsDialog(text, err))
		return
	}
	executable, err := os.Executable()
	if err == nil {
		launch := shellExecuteInfo{Mask: 0x100 | 0x400, Window: t.hwnd, Verb: utf16("runas"),
			File: utf16(executable), Parameters: utf16("--logs"), Directory: utf16(filepath.Dir(executable)), Show: swShow}
		err = startShellProcess(&launch)
	}
	if errors.Is(err, windows.ERROR_CANCELLED) {
		t.showDialog(dialogContent{title: "Logs unavailable", body: "Administrator permission was not granted.", tone: dialogWarning})
	} else if err != nil {
		t.showDialog(dialogContent{title: "Could not open service logs", body: err.Error(), tone: dialogError})
	}
}
