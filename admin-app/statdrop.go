package main

// Statdrop master control (1.4.0). Statdrop's API takes "Authorization: Bearer <master key>".
// The master key is asked for once, checked with GET /me (role must be "admin"), and saved
// DPAPI-encrypted for this Windows user. It is never logged, shown or sent anywhere else.

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"regexp"
	"strings"
	"time"
)

func statdropBase() string {
	if b := os.Getenv("FOURLEAF_STATDROP_API"); b != "" { // test harness only
		return strings.TrimRight(b, "/")
	}
	return "https://live.4leafsoftware.com/api"
}

const statdropListener = "https://livestats-listener.onrender.com/health"

func statdropDo(key, method, path string, body []byte) (int, []byte, error) {
	req, _ := http.NewRequest(method, statdropBase()+path, bytes.NewReader(body))
	req.Header.Set("Authorization", "Bearer "+key)
	req.Header.Set("User-Agent", userAgent)
	req.Header.Set("Accept", "application/json")
	if len(body) > 0 {
		req.Header.Set("Content-Type", "application/json")
	}
	c := &http.Client{Timeout: 90 * time.Second}
	res, err := c.Do(req)
	if err != nil {
		return 0, nil, err
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(io.LimitReader(res.Body, 8<<20))
	return res.StatusCode, b, nil
}

func statdropKey() string {
	mu.Lock()
	enc := settings.StatdropKey
	mu.Unlock()
	if enc == "" {
		return ""
	}
	k, err := unprotectB64(enc)
	if err != nil {
		return ""
	}
	return string(k)
}

// handleStatdropKey checks a master key with GET /me and saves it (encrypted).
func handleStatdropKey(w http.ResponseWriter, r *http.Request) {
	var in struct{ Key string }
	if readBody(r, &in) != nil {
		fail(w, 400, "Bad request")
		return
	}
	key := strings.TrimSpace(in.Key)
	if key == "" {
		fail(w, 400, "Paste your Statdrop master key.")
		return
	}
	st, out, err := statdropDo(key, "GET", "/me", nil)
	if err != nil {
		fail(w, 502, "Couldn't reach Statdrop. "+netErr(err))
		return
	}
	var me struct {
		Role  string `json:"role"`
		Error string `json:"error"`
	}
	json.Unmarshal(out, &me)
	if st == 401 || st == 403 {
		fail(w, 400, "Statdrop didn't accept that key.")
		return
	}
	if st != 200 {
		if me.Error == "" {
			me.Error = "Statdrop answered " + http.StatusText(st) + "."
		}
		fail(w, 400, me.Error)
		return
	}
	if me.Role != "admin" {
		fail(w, 400, "That key works, but it's a manager's key, not the master key. Paste your Statdrop admin code.")
		return
	}
	enc, err := protectB64([]byte(key))
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	mu.Lock()
	settings.StatdropKey = enc
	saveSettings()
	mu.Unlock()
	logActivity("Statdrop", "master key saved", nil, 200, nil)
	writeJSON(w, 200, map[string]bool{"ok": true})
}

// Only these Statdrop routes can be called from the window. Nothing here can wipe the database.
var statdropPaths = []struct {
	re      *regexp.Regexp
	methods string
}{
	{regexp.MustCompile(`^/(me|status|alerts)$`), "GET"},
	{regexp.MustCompile(`^/managers$`), "GET POST"},
	{regexp.MustCompile(`^/managers/\d{1,9}$`), "PATCH"},
	{regexp.MustCompile(`^/managers/\d{1,9}(\?moveTo=\d{1,9})?$`), "DELETE"},
	{regexp.MustCompile(`^/managers/\d{1,9}/link$`), "GET POST"},
	{regexp.MustCompile(`^/creators$`), "GET POST"},
	{regexp.MustCompile(`^/creators/[A-Za-z0-9._-]{1,40}$`), "PATCH DELETE"},
	{regexp.MustCompile(`^/creators/[A-Za-z0-9._-]{1,40}/(pause|resume|notify)$`), "POST"},
	{regexp.MustCompile(`^/creators/[A-Za-z0-9._-]{1,40}/link$`), "GET POST"},
	{regexp.MustCompile(`^/creators/[A-Za-z0-9._-]{1,40}/(report|history)$`), "GET"},
}

func statdropAllowed(method, path string) bool {
	for _, p := range statdropPaths {
		if p.re.MatchString(path) && strings.Contains(" "+p.methods+" ", " "+method+" ") {
			return true
		}
	}
	return false
}

func handleStatdropCall(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Method string          `json:"method"`
		Path   string          `json:"path"`
		Body   json.RawMessage `json:"body"`
	}
	if readBody(r, &in) != nil || !statdropAllowed(in.Method, in.Path) {
		fail(w, 400, "Bad request")
		return
	}
	key := statdropKey()
	if key == "" {
		fail(w, 401, "needstatdrop")
		return
	}
	var body []byte
	if len(in.Body) > 0 && string(in.Body) != "null" {
		body = in.Body
	}
	st, out, err := statdropDo(key, in.Method, in.Path, body)
	if in.Method != "GET" {
		logActivity("Statdrop", strings.ToLower(in.Method)+" "+in.Path, body, st, out)
	}
	if err != nil {
		fail(w, 502, "Couldn't reach Statdrop. "+netErr(err))
		return
	}
	if st == 401 { // master key changed: ask again
		mu.Lock()
		settings.StatdropKey = ""
		saveSettings()
		mu.Unlock()
		fail(w, 401, "needstatdrop")
		return
	}
	if !json.Valid(out) {
		b, _ := json.Marshal(map[string]any{"error": "Statdrop answered " + http.StatusText(st) + "."})
		out = b
		if st < 400 {
			st = 502
		}
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(st)
	w.Write(out)
}

// handleStatdropListener reads the free listener's public health page (no key).
func handleStatdropListener(w http.ResponseWriter, r *http.Request) {
	c := &http.Client{Timeout: 40 * time.Second} // free hosting can take a while to wake up
	req, _ := http.NewRequest("GET", statdropListener, nil)
	req.Header.Set("User-Agent", userAgent)
	res, err := c.Do(req)
	if err != nil {
		fail(w, 502, netErr(err))
		return
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	if !json.Valid(b) {
		b, _ = json.Marshal(map[string]any{"text": string(b)})
	}
	writeJSON(w, 200, map[string]any{"status": res.StatusCode, "health": json.RawMessage(b)})
}
