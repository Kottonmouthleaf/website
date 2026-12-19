package main

// Added in 1.3.0: the activity log, the Desktop safety check and the LIVE Stats connection.

import (
	"bufio"
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

// ---------- activity log ----------
// Every change made from this app is written to %APPDATA%\4Leaf Admin\activity.log, one
// JSON line each, so the owner can see later what was done and when. Secrets are never written.

type activity struct {
	At     string `json:"at"`
	Area   string `json:"area"`
	Action string `json:"action"`
	Detail string `json:"detail,omitempty"`
	OK     bool   `json:"ok"`
	Error  string `json:"error,omitempty"`
}

func activityPath() string { return filepath.Join(filepath.Dir(settingsPath()), "activity.log") }

var secretField = regexp.MustCompile(`(?i)secret|password|token|pin|envelope|sig`)

// summarize turns a request body into a short, secret-free description.
func summarize(body []byte) string {
	var m map[string]any
	if json.Unmarshal(body, &m) != nil {
		return ""
	}
	if d, ok := m["data"].(map[string]any); ok { // Leafious calls wrap their data
		m = d
	}
	var parts []string
	for k, v := range m {
		if k == "action" || secretField.MatchString(k) {
			continue
		}
		s := ""
		switch x := v.(type) {
		case string:
			s = x
		case float64, bool:
			b, _ := json.Marshal(x)
			s = string(b)
		default:
			continue
		}
		if s == "" {
			continue
		}
		if len(s) > 60 {
			s = s[:60] + "…"
		}
		parts = append(parts, k+"="+s)
	}
	sortStrings(parts)
	return strings.Join(parts, ", ")
}

func sortStrings(a []string) {
	for i := 1; i < len(a); i++ {
		for j := i; j > 0 && a[j] < a[j-1]; j-- {
			a[j], a[j-1] = a[j-1], a[j]
		}
	}
}

var logMu = make(chan struct{}, 1)

func logActivity(area, action string, body []byte, status int, out []byte) {
	a := activity{At: time.Now().Format(time.RFC3339), Area: area, Action: action, Detail: summarize(body), OK: status >= 200 && status < 300}
	if !a.OK {
		var j struct {
			Error, Message string
		}
		json.Unmarshal(out, &j)
		a.Error = j.Message
		if a.Error == "" {
			a.Error = j.Error
		}
		if a.Error == "" && status == 0 {
			a.Error = "no connection"
		}
	}
	line, _ := json.Marshal(a)
	logMu <- struct{}{}
	defer func() { <-logMu }()
	os.MkdirAll(filepath.Dir(activityPath()), 0o700)
	f, err := os.OpenFile(activityPath(), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		return
	}
	defer f.Close()
	f.Write(append(line, '\n'))
}

func handleActivity(w http.ResponseWriter, r *http.Request) {
	f, err := os.Open(activityPath())
	list := []activity{}
	if err == nil {
		defer f.Close()
		sc := bufio.NewScanner(f)
		sc.Buffer(make([]byte, 64*1024), 1<<20)
		for sc.Scan() {
			var a activity
			if json.Unmarshal(sc.Bytes(), &a) == nil {
				list = append(list, a)
			}
		}
	}
	if len(list) > 1000 {
		list = list[len(list)-1000:]
	}
	for i, j := 0, len(list)-1; i < j; i, j = i+1, j-1 { // newest first
		list[i], list[j] = list[j], list[i]
	}
	writeJSON(w, 200, map[string]any{"entries": list, "file": activityPath()})
}

// readOnly says whether a call only reads (those aren't logged).
func readOnly(action string) bool {
	a := strings.ToLower(action)
	for _, p := range []string{"get", "list", "overview"} {
		if strings.HasPrefix(a, p) {
			return true
		}
	}
	return false
}

// ---------- Desktop safety check ----------
// Looks (by file name only, never reading the files) for keys, passwords and secrets left
// on the Desktop, where they're easy to lose, sync to the cloud or share by mistake.

var riskyName = regexp.MustCompile(`(?i)(signing[-_ ]?key|private[-_ ]?key|owner[-_ ]?key|secret|password|passwd|credential|\.pem$|\.key$|key[-_ ]?backup|recovery[-_ ]?code)`)

type risky struct {
	Path string `json:"path"`
	Name string `json:"name"`
	Dir  bool   `json:"dir"`
}

func desktopDirs() []string {
	home := os.Getenv("USERPROFILE")
	if home == "" {
		home, _ = os.UserHomeDir()
	}
	var out []string
	for _, d := range []string{filepath.Join(home, "Desktop"), filepath.Join(home, "OneDrive", "Desktop")} {
		if st, err := os.Stat(d); err == nil && st.IsDir() {
			out = append(out, d)
		}
	}
	return out
}

func handleSafety(w http.ResponseWriter, r *http.Request) {
	found := []risky{}
	seen := map[string]bool{}
	add := func(p string, dir bool) {
		if !seen[p] {
			seen[p] = true
			found = append(found, risky{p, filepath.Base(p), dir})
		}
	}
	for _, d := range desktopDirs() {
		entries, _ := os.ReadDir(d)
		for _, e := range entries {
			p := filepath.Join(d, e.Name())
			if riskyName.MatchString(e.Name()) {
				add(p, e.IsDir())
				continue
			}
			if e.IsDir() { // one level down, e.g. a handoff folder with a secrets file in it
				sub, _ := os.ReadDir(p)
				for _, s := range sub {
					if riskyName.MatchString(s.Name()) {
						add(filepath.Join(p, s.Name()), s.IsDir())
					}
				}
			}
		}
	}
	writeJSON(w, 200, map[string]any{"found": found, "checked": desktopDirs()})
}

// ---------- LIVE Stats (its own Cloudflare Worker, signed in with its ADMIN_TOKEN) ----------

func liveStats() (string, string) {
	mu.Lock()
	u, enc := settings.LiveStatsURL, settings.LiveStatsToken
	mu.Unlock()
	if u == "" || enc == "" {
		return "", ""
	}
	t, err := unprotectB64(enc)
	if err != nil {
		return "", ""
	}
	return u, string(t)
}

func liveStatsDo(base, tok, method, path string, body []byte) (int, []byte, error) {
	req, _ := http.NewRequest(method, base+path, bytes.NewReader(body))
	req.Header.Set("Authorization", "Bearer "+tok)
	req.Header.Set("User-Agent", userAgent)
	if len(body) > 0 {
		req.Header.Set("Content-Type", "application/json")
	}
	c := &http.Client{Timeout: 2 * time.Minute}
	res, err := c.Do(req)
	if err != nil {
		return 0, nil, err
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(io.LimitReader(res.Body, 8<<20))
	return res.StatusCode, b, nil
}

func cleanBase(s string) (string, bool) {
	u, err := url.Parse(strings.TrimSpace(s))
	if err != nil || u.Scheme != "https" || u.Host == "" {
		return "", false
	}
	return "https://" + u.Host, true
}

func handleLiveStatsSetup(w http.ResponseWriter, r *http.Request) {
	var in struct{ URL, Token string }
	if readBody(r, &in) != nil {
		fail(w, 400, "Bad request")
		return
	}
	base, ok := cleanBase(in.URL)
	if !ok || strings.TrimSpace(in.Token) == "" {
		fail(w, 400, "Paste the LIVE Stats web address (https://…) and your sign-in code.")
		return
	}
	st, _, err := liveStatsDo(base, strings.TrimSpace(in.Token), "GET", "/admin/roster", nil)
	if err != nil {
		fail(w, 502, "Couldn't reach "+base+". ("+err.Error()+")")
		return
	}
	if st == 401 || st == 403 {
		fail(w, 401, "LIVE Stats didn't accept that sign-in code.")
		return
	}
	if st >= 500 || st == 404 {
		fail(w, 502, "That address doesn't look like LIVE Stats (it answered "+http.StatusText(st)+").")
		return
	}
	enc, err := protectB64([]byte(strings.TrimSpace(in.Token)))
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	mu.Lock()
	settings.LiveStatsURL, settings.LiveStatsToken = base, enc
	saveSettings()
	mu.Unlock()
	logActivity("LIVE Stats", "connect", []byte(`{"url":"`+base+`"}`), 200, nil)
	writeJSON(w, 200, map[string]any{"ok": true, "url": base})
}

var liveStatsPath = regexp.MustCompile(`^/(admin/[a-z]+|health)(\?[a-z=&0-9]*)?$`)

func handleLiveStatsCall(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Method string `json:"method"`
		Path   string `json:"path"`
	}
	if readBody(r, &in) != nil || !liveStatsPath.MatchString(in.Path) || (in.Method != "GET" && in.Method != "POST") {
		fail(w, 400, "Bad request")
		return
	}
	base, tok := liveStats()
	if base == "" {
		fail(w, 401, "needlivestats")
		return
	}
	st, out, err := liveStatsDo(base, tok, in.Method, in.Path, nil)
	if in.Method == "POST" {
		logActivity("LIVE Stats", strings.TrimPrefix(in.Path, "/admin/"), nil, st, out)
	}
	if err != nil {
		fail(w, 502, "Couldn't reach LIVE Stats. ("+err.Error()+")")
		return
	}
	if st == 401 {
		fail(w, 401, "needlivestats")
		return
	}
	ct := "application/json"
	if !json.Valid(out) { // e.g. /health answering plain text
		b, _ := json.Marshal(map[string]any{"text": string(out), "status": st})
		out, st = b, 200
	}
	w.Header().Set("Content-Type", ct)
	w.WriteHeader(st)
	w.Write(out)
}
