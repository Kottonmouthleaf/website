package main

// Automatic updates (1.3.1). New versions are published as GitHub releases on the website
// repo, tagged "admin-v<version>", with "4Leaf Admin.exe" attached (see release.sh). The
// app checks at start and every few hours, and installs with one click: it downloads the
// new exe next to itself, checks its SHA-256, swaps the files and restarts.

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

var releasesURL = "https://api.github.com/repos/Kottonmouthleaf/website/releases?per_page=30"
var testDownloads = false // FOURLEAF_ADMIN_RELEASES (testing) also allows non-GitHub download links

const assetName = "4Leaf Admin.exe"

type release struct {
	Version string `json:"version"`
	Notes   string `json:"notes"`
	URL     string `json:"-"`
	SHA256  string `json:"-"`
	Size    int64  `json:"size"`
	Date    string `json:"date"`
}

var (
	updMu      sync.Mutex
	updLatest  *release
	updChecked time.Time
	updErr     string
)

// newer reports whether version a is newer than b ("1.3.10" > "1.3.9").
func newer(a, b string) bool {
	pa, pb := strings.Split(a, "."), strings.Split(b, ".")
	for i := 0; i < len(pa) || i < len(pb); i++ {
		var x, y int
		if i < len(pa) {
			x, _ = strconv.Atoi(pa[i])
		}
		if i < len(pb) {
			y, _ = strconv.Atoi(pb[i])
		}
		if x != y {
			return x > y
		}
	}
	return false
}

var shaInBody = regexp.MustCompile(`(?i)sha-?256:?\s*([0-9a-f]{64})`)
var versionTag = regexp.MustCompile(`^admin-v(\d+(\.\d+){1,3})$`)

func fetchLatest() (*release, error) {
	req, _ := http.NewRequest("GET", releasesURL, nil)
	req.Header.Set("User-Agent", userAgent)
	req.Header.Set("Accept", "application/vnd.github+json")
	c := &http.Client{Timeout: 30 * time.Second}
	res, err := c.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return nil, fmt.Errorf("GitHub answered %d", res.StatusCode)
	}
	var list []struct {
		Tag        string `json:"tag_name"`
		Body       string `json:"body"`
		Draft      bool   `json:"draft"`
		Prerelease bool   `json:"prerelease"`
		Published  string `json:"published_at"`
		Assets     []struct {
			Name   string `json:"name"`
			URL    string `json:"browser_download_url"`
			Size   int64  `json:"size"`
			Digest string `json:"digest"`
		} `json:"assets"`
	}
	if err := json.NewDecoder(io.LimitReader(res.Body, 4<<20)).Decode(&list); err != nil {
		return nil, err
	}
	var best *release
	for _, r := range list {
		m := versionTag.FindStringSubmatch(r.Tag)
		if m == nil || r.Draft || r.Prerelease {
			continue
		}
		for _, a := range r.Assets {
			if a.Name != assetName && a.Name != strings.ReplaceAll(assetName, " ", ".") {
				continue
			}
			sum := strings.TrimPrefix(strings.ToLower(a.Digest), "sha256:")
			if len(sum) != 64 {
				if s := shaInBody.FindStringSubmatch(r.Body); s != nil {
					sum = strings.ToLower(s[1])
				}
			}
			if len(sum) != 64 || (!strings.HasPrefix(a.URL, "https://github.com/") && !testDownloads) {
				continue // never install a file we can't check
			}
			notes := strings.TrimSpace(shaInBody.ReplaceAllString(r.Body, ""))
			if best == nil || newer(m[1], best.Version) {
				best = &release{Version: m[1], Notes: notes, URL: a.URL, SHA256: sum, Size: a.Size, Date: r.Published}
			}
		}
	}
	return best, nil
}

func checkUpdate(force bool) {
	updMu.Lock()
	fresh := time.Since(updChecked) < 30*time.Minute
	updMu.Unlock()
	if fresh && !force {
		return
	}
	r, err := fetchLatest()
	updMu.Lock()
	defer updMu.Unlock()
	updChecked = time.Now()
	if err != nil {
		updErr = err.Error()
		return
	}
	updErr, updLatest = "", r
}

func handleUpdateCheck(w http.ResponseWriter, r *http.Request) {
	checkUpdate(r.URL.Query().Get("force") == "1")
	updMu.Lock()
	defer updMu.Unlock()
	out := map[string]any{"current": appVersion, "available": false, "checked": updChecked.Format(time.RFC3339), "error": updErr}
	if updLatest != nil {
		out["latest"] = updLatest
		out["available"] = newer(updLatest.Version, appVersion)
	}
	writeJSON(w, 200, out)
}

// handleUpdateInstall downloads, checks and swaps in the new exe, then restarts the app.
func handleUpdateInstall(w http.ResponseWriter, r *http.Request) {
	updMu.Lock()
	rel := updLatest
	updMu.Unlock()
	if rel == nil || !newer(rel.Version, appVersion) {
		fail(w, 400, "There's no newer version to install.")
		return
	}
	exe, err := os.Executable()
	if err == nil {
		exe, err = filepath.EvalSymlinks(exe)
	}
	if err != nil {
		fail(w, 500, "Couldn't find this program's file: "+err.Error())
		return
	}
	if err := downloadAndSwap(rel, exe); err != nil {
		logActivity("App", "update", []byte(`{"version":"`+rel.Version+`"}`), 500, []byte(`{"error":`+strconv.Quote(err.Error())+`}`))
		fail(w, 500, err.Error())
		return
	}
	logActivity("App", "update", []byte(`{"from":"`+appVersion+`","version":"`+rel.Version+`"}`), 200, nil)
	writeJSON(w, 200, map[string]any{"ok": true, "version": rel.Version})
	if f, ok := w.(http.Flusher); ok {
		f.Flush()
	}
	go func() {
		time.Sleep(700 * time.Millisecond)
		cmd := exec.Command(exe)
		cmd.Dir = filepath.Dir(exe)
		if err := cmd.Start(); err != nil {
			showError("4Leaf Admin was updated, but couldn't restart. Open it again from its icon. (" + err.Error() + ")")
		}
		os.Exit(0)
	}()
}

func downloadAndSwap(rel *release, exe string) error {
	tmp := exe + ".download"
	os.Remove(tmp)
	req, _ := http.NewRequest("GET", rel.URL, nil)
	req.Header.Set("User-Agent", userAgent)
	c := &http.Client{Timeout: 10 * time.Minute}
	res, err := c.Do(req)
	if err != nil {
		return errors.New("Couldn't download the update. Check the internet connection. (" + err.Error() + ")")
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return fmt.Errorf("Couldn't download the update (GitHub answered %d).", res.StatusCode)
	}
	f, err := os.OpenFile(tmp, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o755)
	if err != nil {
		return errors.New("Couldn't save the update next to the program: " + err.Error())
	}
	h := sha256.New()
	_, err = io.Copy(io.MultiWriter(f, h), io.LimitReader(res.Body, 200<<20))
	f.Close()
	if err != nil {
		os.Remove(tmp)
		return errors.New("The download stopped part way. Try again. (" + err.Error() + ")")
	}
	if hex.EncodeToString(h.Sum(nil)) != rel.SHA256 {
		os.Remove(tmp)
		return errors.New("The downloaded file didn't match its fingerprint, so it wasn't installed. Try again later.")
	}
	// Windows lets a running program's file be renamed (not overwritten): move this one aside.
	old := exe + ".old"
	os.Remove(old)
	if err := os.Rename(exe, old); err != nil {
		os.Remove(tmp)
		return errors.New("Couldn't replace the program file: " + err.Error())
	}
	if err := os.Rename(tmp, exe); err != nil {
		os.Rename(old, exe) // put it back
		os.Remove(tmp)
		return errors.New("Couldn't replace the program file: " + err.Error())
	}
	return nil
}

// cleanupOldExe removes the previous version left behind by an update.
func cleanupOldExe() {
	exe, err := os.Executable()
	if err != nil {
		return
	}
	if exe, err = filepath.EvalSymlinks(exe); err != nil {
		return
	}
	go func() {
		for i := 0; i < 10; i++ { // the old process may still be closing
			if err := os.Remove(exe + ".old"); err == nil || os.IsNotExist(err) {
				return
			}
			time.Sleep(2 * time.Second)
		}
	}()
}
