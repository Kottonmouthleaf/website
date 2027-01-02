package main

// One 4Leaf Admin at a time (1.4.1). Older builds didn't check for each other, and they
// all share one window profile, so opening two left two panels on screen. Now, at start:
//   1. If a NEWER 4Leaf Admin is already open, this (older) one says so and quits.
//   2. Otherwise any other 4Leaf Admin and its window are closed, then this one opens.
//   3. When this copy is "4Leaf Admin.exe", the extra numbered copies Claude saved next to it
//      ("4Leaf Admin 1.3.2.exe" and the like) on the Desktop are deleted, so only one is left.

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
)

type runningInfo struct {
	PID     int    `json:"pid"`
	Version string `json:"version"`
	Exe     string `json:"exe"`
}

func runningPath() string {
	dir, _ := os.UserConfigDir()
	return filepath.Join(dir, "4Leaf Admin", "running.json")
}

// singleInstance returns false when a newer copy is already open (this one should quit).
func singleInstance() bool {
	var other runningInfo
	if b, err := os.ReadFile(runningPath()); err == nil && json.Unmarshal(b, &other) == nil &&
		other.PID != os.Getpid() && processAlive(other.PID) && newer(other.Version, appVersion) {
		showError("A newer 4Leaf Admin (version " + other.Version + ") is already open. Use that one.\n\nThis copy (" + appVersion + ") is out of date and can be deleted.")
		return false
	}
	closeOtherCopies()
	me, _ := os.Executable()
	b, _ := json.Marshal(runningInfo{PID: os.Getpid(), Version: appVersion, Exe: me})
	os.MkdirAll(filepath.Dir(runningPath()), 0o700)
	os.WriteFile(runningPath(), b, 0o600)
	return true
}

func clearRunning() {
	var r runningInfo
	if b, err := os.ReadFile(runningPath()); err == nil && json.Unmarshal(b, &r) == nil && r.PID == os.Getpid() {
		os.Remove(runningPath())
	}
}

var extraCopy = regexp.MustCompile(`(?i)^4Leaf Admin [^\\/]*\.exe$`)

// removeExtraCopies deletes numbered copies of this app on the Desktop folders when this
// copy is the main "4Leaf Admin.exe". It only touches files that really are this app.
func removeExtraCopies() []string {
	me, err := os.Executable()
	if err != nil || !strings.EqualFold(filepath.Base(me), "4Leaf Admin.exe") {
		return nil
	}
	var gone []string
	for _, d := range desktopDirs() {
		ents, _ := os.ReadDir(d)
		for _, e := range ents {
			p := filepath.Join(d, e.Name())
			if e.IsDir() || !extraCopy.MatchString(e.Name()) || strings.EqualFold(p, me) || !isThisApp(p) {
				continue
			}
			if os.Remove(p) == nil {
				gone = append(gone, p)
			}
		}
	}
	return gone
}

// isThisApp checks for text only the 4Leaf Admin (Go) builds contain.
func isThisApp(p string) bool {
	st, err := os.Stat(p)
	if err != nil || st.Size() < 3<<20 || st.Size() > 40<<20 {
		return false
	}
	b, err := os.ReadFile(p)
	return err == nil && bytes.Contains(b, []byte("4Leaf Admin Data")) && bytes.Contains(b, []byte("Open 4Leaf Admin from its desktop icon."))
}

func pidString() string { return strconv.Itoa(os.Getpid()) }
