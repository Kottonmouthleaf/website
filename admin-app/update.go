package main

// Automatic updates (1.3.1). New versions are uploaded privately to the 4Leaf store from
// this app ("Publish an update" in the sidebar, product 'admin-app'). The app asks the store
// for them with the owner sign-in, at start and every few hours, and installs with one click:
// it downloads the new exe next to itself, checks its SHA-256, swaps the files and restarts.
// Nothing is public: without the owner password there's nothing to see or download.

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

const appProduct = "admin-app"

type release struct {
	Version string `json:"version"`
	Notes   string `json:"notes"`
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

// storeGet calls a store admin route with the owner sign-in (signing in again if needed).
func storeGet(path string) (*http.Response, error) {
	for attempt := 0; attempt < 2; attempt++ {
		t, _, msg := token(attempt > 0)
		if t == "" {
			return nil, errors.New(msg)
		}
		req, _ := http.NewRequest("GET", site+"/api"+path, nil)
		req.Header.Set("Authorization", "Bearer "+t)
		req.Header.Set("User-Agent", userAgent)
		c := &http.Client{Timeout: 10 * time.Minute}
		res, err := c.Do(req)
		if err != nil {
			return nil, err
		}
		if res.StatusCode == 401 && attempt == 0 {
			res.Body.Close()
			continue
		}
		return res, nil
	}
	return nil, errors.New("needlogin")
}

var shaRe = regexp.MustCompile(`^[0-9a-f]{64}$`)

func fetchLatest() (*release, error) {
	res, err := storeGet("/admin/app-update")
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return nil, fmt.Errorf("the store answered %d", res.StatusCode)
	}
	var out struct {
		Versions []struct {
			Version  string `json:"version"`
			Size     int64  `json:"size"`
			SHA256   string `json:"sha256"`
			Notes    string `json:"notes"`
			Released string `json:"released_at"`
		} `json:"versions"`
	}
	if err := json.NewDecoder(io.LimitReader(res.Body, 1<<20)).Decode(&out); err != nil {
		return nil, err
	}
	var best *release
	for _, v := range out.Versions {
		if !shaRe.MatchString(v.SHA256) { // never install a file we can't check
			continue
		}
		if best == nil || newer(v.Version, best.Version) {
			best = &release{Version: v.Version, Notes: v.Notes, SHA256: v.SHA256, Size: v.Size, Date: v.Released}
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
	res, err := storeGet("/admin/app-update/download?version=" + url.QueryEscape(rel.Version))
	if err != nil {
		return errors.New("Couldn't download the update. Check the internet connection. (" + err.Error() + ")")
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return fmt.Errorf("Couldn't download the update (the store answered %d).", res.StatusCode)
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
