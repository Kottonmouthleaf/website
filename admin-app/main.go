// 4Leaf Admin: the owner's control panel for every 4Leaf program, as one Windows app.
//
// How it works: this program runs a tiny private web server on this PC only
// (127.0.0.1) and opens it in its own Edge app window. Everything the window does goes
// through this program, which:
//   - signs in to the 4leafsoftware.com store with the owner password, and
//   - signs Leafious owner requests with the owner key,
//
// so the password and key are entered once and then remembered on this PC, locked
// with Windows' own encryption (DPAPI) for this Windows user only. Nothing secret
// is stored in the website or in this code.
package main

import (
	"bytes"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/subtle"
	"crypto/x509"
	"embed"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
)

const (
	appVersion = "1.4.3"
	userAgent  = "4LeafAdmin/" + appVersion
)

var site = "https://4leafsoftware.com"

//go:embed ui
var uiFiles embed.FS

var (
	secret   string // random per run; the window must send it with every request
	client   = &http.Client{Timeout: 10 * time.Minute}
	mu       sync.Mutex
	settings Settings
	storeTok string             // store admin token (12 h), memory only
	ownerKey ed25519.PrivateKey // Leafious owner key, memory only (saved encrypted)
	lastPing = time.Now()
)

// Settings is saved in %APPDATA%\4Leaf Admin\settings.json. Both secrets are
// DPAPI-encrypted: only this Windows user on this PC can open them.
type Settings struct {
	StorePassword string `json:"storePassword,omitempty"`
	OwnerKey      string `json:"ownerKey,omitempty"`
	// LIVE Stats (1.3.0): its web address and its ADMIN_TOKEN (DPAPI-encrypted).
	LiveStatsURL   string `json:"liveStatsUrl,omitempty"`
	LiveStatsToken string `json:"liveStatsToken,omitempty"`
	// Ringside (1.3.2): its own master key, the Cloudflare secret RINGSIDE_ADMIN_PASSWORD
	// (DPAPI-encrypted). Never the store's password.
	RingsideKey string `json:"ringsideKey,omitempty"`
	// Statdrop (1.4.0): its master key (the Statdrop admin code), DPAPI-encrypted.
	StatdropKey string `json:"statdropKey,omitempty"`
}

func settingsPath() string {
	dir, err := os.UserConfigDir()
	if err != nil {
		dir = "."
	}
	return filepath.Join(dir, "4Leaf Admin", "settings.json")
}
func loadSettings() {
	b, err := os.ReadFile(settingsPath())
	if err == nil {
		json.Unmarshal(b, &settings)
	}
	if settings.OwnerKey != "" {
		if seed, err := unprotectB64(settings.OwnerKey); err == nil && len(seed) == 32 {
			ownerKey = ed25519.NewKeyFromSeed(seed)
		}
	}
	// The older Leafious admin program kept the owner key here; use it if it's there.
	if ownerKey == nil {
		if home := os.Getenv("USERPROFILE"); home != "" {
			if b, err := os.ReadFile(filepath.Join(home, "4Leaf Admin Data", "keys", "owner-signing-key.json")); err == nil {
				if l := keyCandidates(string(b)); len(l) > 0 {
					ownerKey = ed25519.NewKeyFromSeed(l[0].seed)
				}
			}
		}
	}
}
func saveSettings() error {
	p := settingsPath()
	os.MkdirAll(filepath.Dir(p), 0o700)
	b, _ := json.MarshalIndent(settings, "", "  ")
	return os.WriteFile(p, b, 0o600)
}
func protectB64(b []byte) (string, error) {
	x, err := protect(b)
	return base64.StdEncoding.EncodeToString(x), err
}
func unprotectB64(s string) ([]byte, error) {
	x, err := base64.StdEncoding.DecodeString(s)
	if err != nil {
		return nil, err
	}
	return unprotect(x)
}

// ---------- helpers ----------

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(v)
}
func fail(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}
func readBody(r *http.Request, v any) error {
	return json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(v)
}
func netErr(err error) string {
	return "Couldn't reach 4leafsoftware.com. Check the internet connection. (" + err.Error() + ")"
}

// ---------- store (Gearleaf etc., taxes, free downloads) ----------

func storeLogin(password string) (string, int, string) {
	b, _ := json.Marshal(map[string]string{"password": password})
	req, _ := http.NewRequest("POST", site+"/api/admin/login", bytes.NewReader(b))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("User-Agent", userAgent)
	res, err := client.Do(req)
	if err != nil {
		return "", 502, netErr(err)
	}
	defer res.Body.Close()
	var j struct {
		Token string `json:"admin_token"`
		Error string `json:"error"`
	}
	json.NewDecoder(res.Body).Decode(&j)
	if res.StatusCode != 200 || j.Token == "" {
		if j.Error == "" {
			j.Error = fmt.Sprintf("Sign-in failed (%d).", res.StatusCode)
		}
		return "", res.StatusCode, j.Error
	}
	return j.Token, 200, ""
}

// token returns a store token, signing in again with the remembered password if needed.
func token(renew bool) (string, int, string) {
	mu.Lock()
	t, enc := storeTok, settings.StorePassword
	mu.Unlock()
	if t != "" && !renew {
		return t, 200, ""
	}
	if enc == "" {
		return "", 401, "needlogin"
	}
	pw, err := unprotectB64(enc)
	if err != nil {
		return "", 401, "needlogin"
	}
	t, st, msg := storeLogin(string(pw))
	if st == 401 {
		return "", 401, "needlogin"
	}
	if t != "" {
		mu.Lock()
		storeTok = t
		mu.Unlock()
	}
	return t, st, msg
}

func handleStoreLogin(w http.ResponseWriter, r *http.Request) {
	var in struct{ Password string }
	if readBody(r, &in) != nil || in.Password == "" {
		fail(w, 400, "Type the owner password.")
		return
	}
	t, st, msg := storeLogin(in.Password)
	if t == "" {
		fail(w, st, msg)
		return
	}
	enc, err := protectB64([]byte(in.Password))
	mu.Lock()
	storeTok = t
	if err == nil {
		settings.StorePassword = enc
		saveSettings()
	}
	mu.Unlock()
	writeJSON(w, 200, map[string]bool{"ok": true})
}

// handleStoreProxy sends /local/store/<path> to 4leafsoftware.com/api/<path> with the token.
func handleStoreProxy(w http.ResponseWriter, r *http.Request) {
	path := strings.TrimPrefix(r.URL.Path, "/local/store")
	if !strings.HasPrefix(path, "/admin/") {
		fail(w, 404, "Not found")
		return
	}
	var body []byte
	if r.Method != "GET" {
		var err error
		if body, err = io.ReadAll(io.LimitReader(r.Body, 2<<30)); err != nil {
			fail(w, 400, err.Error())
			return
		}
	}
	for attempt := 0; attempt < 2; attempt++ {
		t, st, msg := token(attempt > 0)
		if t == "" {
			fail(w, st, msg)
			return
		}
		u := site + "/api" + path
		if r.URL.RawQuery != "" {
			u += "?" + r.URL.RawQuery
		}
		req, _ := http.NewRequest(r.Method, u, bytes.NewReader(body))
		req.Header.Set("Authorization", "Bearer "+t)
		req.Header.Set("User-Agent", userAgent)
		if ct := r.Header.Get("Content-Type"); ct != "" {
			req.Header.Set("Content-Type", ct)
		}
		res, err := client.Do(req)
		if err != nil {
			fail(w, 502, netErr(err))
			return
		}
		if res.StatusCode == 401 && attempt == 0 {
			res.Body.Close()
			continue
		}
		defer res.Body.Close()
		if r.Method != "GET" {
			out, _ := io.ReadAll(res.Body)
			detail := body
			if r.Method == "PUT" { // a file upload: log its name and version, not the file
				q := r.URL.Query()
				detail, _ = json.Marshal(map[string]string{"product": q.Get("product"), "version": q.Get("version"), "file": q.Get("filename")})
			}
			logActivity("Store", strings.TrimPrefix(path, "/admin/"), detail, res.StatusCode, out)
			for _, h := range []string{"Content-Type", "Content-Disposition"} {
				if v := res.Header.Get(h); v != "" {
					w.Header().Set(h, v)
				}
			}
			w.Header().Set("Cache-Control", "no-store")
			w.WriteHeader(res.StatusCode)
			w.Write(out)
			return
		}
		for _, h := range []string{"Content-Type", "Content-Disposition"} {
			if v := res.Header.Get(h); v != "" {
				w.Header().Set(h, v)
			}
		}
		w.Header().Set("Cache-Control", "no-store")
		w.WriteHeader(res.StatusCode)
		io.Copy(w, res.Body)
		return
	}
}

// ---------- Leafious (owner key) ----------

func isoNow() string { return time.Now().UTC().Format("2006-01-02T15:04:05.000Z") }

func leafiousCall(key ed25519.PrivateKey, action string, data json.RawMessage) (int, []byte, error) {
	if len(data) == 0 {
		data = json.RawMessage("{}")
	}
	raw, _ := json.Marshal(struct {
		Action string          `json:"action"`
		Ts     string          `json:"ts"`
		Data   json.RawMessage `json:"data"`
	}{action, isoNow(), data})
	req, _ := http.NewRequest("POST", site+"/api/leafious/admin", bytes.NewReader(raw))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("User-Agent", userAgent)
	req.Header.Set("X-Signature", base64.StdEncoding.EncodeToString(ed25519.Sign(key, raw)))
	res, err := client.Do(req)
	if err != nil {
		return 0, nil, err
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(res.Body)
	return res.StatusCode, b, nil
}

var hexRe = regexp.MustCompile(`^[0-9a-fA-F]+$`)

func decodeAny(s string) []byte {
	s = strings.TrimSpace(s)
	if strings.HasPrefix(s, "-----BEGIN") {
		s = regexp.MustCompile(`-----[^-]+-----`).ReplaceAllString(s, "")
	}
	s = strings.Join(strings.Fields(s), "")
	if hexRe.MatchString(s) && (len(s) == 64 || len(s) == 96 || len(s) == 128) {
		b, _ := hex.DecodeString(s)
		return b
	}
	t := strings.NewReplacer("-", "+", "_", "/").Replace(strings.TrimRight(s, "="))
	b, err := base64.RawStdEncoding.DecodeString(t)
	if err != nil {
		return nil
	}
	return b
}
func toSeed(b []byte) []byte {
	switch {
	case len(b) == 32:
		return b
	case len(b) == 64:
		return b[:32]
	case len(b) >= 48 && b[0] == 0x30:
		if k, err := x509.ParsePKCS8PrivateKey(b); err == nil {
			if ek, ok := k.(ed25519.PrivateKey); ok {
				return ek.Seed()
			}
		}
		return b[16:48]
	}
	return nil
}

type cand struct {
	name string
	seed []byte
}

// keyCandidates finds every possible key in a key file (plain text, PEM or JSON with
// several keys). Owner-looking names first; the server decides which one is right.
func keyCandidates(text string) []cand {
	var list []cand
	var v any
	if json.Unmarshal([]byte(text), &v) == nil {
		var walk func(v any, name string)
		walk = func(v any, name string) {
			switch x := v.(type) {
			case string:
				if s := toSeed(decodeAny(x)); s != nil {
					list = append(list, cand{name, s})
				}
			case map[string]any:
				for k, y := range x {
					walk(y, name+"."+k)
				}
			case []any:
				for i, y := range x {
					walk(y, fmt.Sprintf("%s.%d", name, i))
				}
			}
		}
		walk(v, "")
		score := func(c cand) int {
			n := strings.ToLower(c.name)
			s := 0
			if strings.Contains(n, "owner") {
				s -= 2
			}
			if strings.Contains(n, "public") {
				s += 2
			}
			return s
		}
		sort.SliceStable(list, func(i, j int) bool { return score(list[i]) < score(list[j]) })
		return list
	}
	lines := append([]string{text}, strings.Split(strings.ReplaceAll(text, "\r", ""), "\n")...)
	for _, l := range lines {
		if i := strings.LastIndexAny(l, ":="); i >= 0 && !regexp.MustCompile(`^[A-Za-z0-9+/]+=*$`).MatchString(strings.TrimSpace(l)) {
			l = l[i+1:]
		}
		if s := toSeed(decodeAny(l)); s != nil {
			list = append(list, cand{"", s})
		}
	}
	return list
}

func handleLeafiousKey(w http.ResponseWriter, r *http.Request) {
	var in struct{ Text string }
	if readBody(r, &in) != nil || strings.TrimSpace(in.Text) == "" {
		fail(w, 400, "Pick your key file or paste the key first.")
		return
	}
	list := keyCandidates(in.Text)
	if len(list) == 0 {
		fail(w, 400, "Couldn't find a key in that. Pick the owner key file from your key backup.")
		return
	}
	for _, c := range list {
		k := ed25519.NewKeyFromSeed(c.seed)
		st, body, err := leafiousCall(k, "getState", nil)
		if err != nil {
			fail(w, 502, netErr(err))
			return
		}
		if st == 401 || st == 403 {
			continue
		}
		if st != 200 {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(st)
			w.Write(body)
			return
		}
		enc, err := protectB64(c.seed)
		mu.Lock()
		ownerKey = k
		if err == nil {
			settings.OwnerKey = enc
			saveSettings()
		}
		mu.Unlock()
		writeJSON(w, 200, map[string]bool{"ok": true})
		return
	}
	fail(w, 401, "That isn't the Leafious owner key (the server didn't accept it). Try the other key file in your backup.")
}

func currentKey() ed25519.PrivateKey {
	mu.Lock()
	defer mu.Unlock()
	return ownerKey
}

func handleLeafiousCall(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Action string          `json:"action"`
		Data   json.RawMessage `json:"data"`
	}
	if readBody(r, &in) != nil || in.Action == "" {
		fail(w, 400, "Bad request")
		return
	}
	k := currentKey()
	if k == nil {
		fail(w, 401, "needkey")
		return
	}
	st, body, err := leafiousCall(k, in.Action, in.Data)
	if !readOnly(in.Action) {
		raw, _ := json.Marshal(map[string]json.RawMessage{"data": in.Data})
		logActivity("Leafious", in.Action, raw, st, body)
	}
	if err != nil {
		fail(w, 502, netErr(err))
		return
	}
	if st == 401 && in.Action == "getState" { // the key isn't (or is no longer) right: ask for it
		mu.Lock()
		ownerKey, settings.OwnerKey = nil, ""
		saveSettings()
		mu.Unlock()
		fail(w, 401, "needkey")
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(st)
	w.Write(body)
}

// handleLeafiousPublish signs new app settings with the owner key and publishes them.
func handleLeafiousPublish(w http.ResponseWriter, r *http.Request) {
	payload, err := io.ReadAll(io.LimitReader(r.Body, 1<<20))
	if err != nil || !json.Valid(payload) {
		fail(w, 400, "Bad settings")
		return
	}
	k := currentKey()
	if k == nil {
		fail(w, 401, "needkey")
		return
	}
	env, _ := json.Marshal(map[string]string{
		"payload": base64.StdEncoding.EncodeToString(payload),
		"sig":     base64.StdEncoding.EncodeToString(ed25519.Sign(k, payload)),
	})
	data, _ := json.Marshal(map[string]string{"envelope": string(env)})
	st, body, err := leafiousCall(k, "publishConfig", data)
	logActivity("Leafious", "save settings", summaryOfConfig(payload), st, body)
	if err != nil {
		fail(w, 502, netErr(err))
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(st)
	w.Write(body)
}

// ---------- Ringside (master key = Cloudflare secret RINGSIDE_ADMIN_PASSWORD) ----------
// Ringside is kept apart from the store: it has its own master key, asked for once
// (or read from ringside-secrets.txt) and saved DPAPI-encrypted. The store password is never sent.

func ringsideCall(key string, body []byte) (int, []byte, error) {
	req, _ := http.NewRequest("POST", site+"/api/ringside/admin", bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("User-Agent", userAgent)
	req.Header.Set("X-Ringside-Master-Key", key)
	res, err := client.Do(req)
	if err != nil {
		return 0, nil, err
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(res.Body)
	return res.StatusCode, b, nil
}

func handleRingsideCall(w http.ResponseWriter, r *http.Request) {
	body, err := io.ReadAll(io.LimitReader(r.Body, 1<<20))
	if err != nil || !json.Valid(body) {
		fail(w, 400, "Bad request")
		return
	}
	mu.Lock()
	enc := settings.RingsideKey
	mu.Unlock()
	key, err := unprotectB64(enc)
	if enc == "" || err != nil {
		fail(w, 401, "needringside")
		return
	}
	st, out, err := ringsideCall(string(key), body)
	var act struct{ Action string }
	json.Unmarshal(body, &act)
	if !readOnly(act.Action) {
		logActivity("Ringside", act.Action, body, st, out)
	}
	if err != nil {
		fail(w, 502, netErr(err))
		return
	}
	if st == 401 { // master key changed on Cloudflare: ask again (the store sign-in is left alone)
		mu.Lock()
		settings.RingsideKey = ""
		saveSettings()
		mu.Unlock()
		fail(w, 401, "needringside")
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(st)
	w.Write(out)
}

// ringsideKeyFromFile looks for RINGSIDE_ADMIN_PASSWORD in ringside-secrets.txt
// (the file the Ringside setup script used) on the Desktop.
func ringsideKeyFromFile() string {
	home := os.Getenv("USERPROFILE")
	var dirs []string
	for _, d := range []string{filepath.Join(home, "Desktop"), filepath.Join(os.Getenv("OneDrive"), "Desktop"), filepath.Join(home, "OneDrive", "Desktop")} {
		dirs = append(dirs, filepath.Join(d, "ringside-handoff"), filepath.Join(d, "Ringside Passwords"), d)
	}
	for _, d := range dirs {
		b, err := os.ReadFile(filepath.Join(d, "ringside-secrets.txt"))
		if err != nil {
			continue
		}
		lines := strings.Split(strings.ReplaceAll(string(b), "\r", ""), "\n")
		for i, l := range lines {
			if strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(l), "NAME:")) == "RINGSIDE_ADMIN_PASSWORD" && i+1 < len(lines) {
				v := strings.TrimSpace(lines[i+1])
				if strings.HasPrefix(v, "VALUE:") {
					if v = strings.TrimSpace(strings.TrimPrefix(v, "VALUE:")); v != "" {
						return v
					}
				}
			}
		}
	}
	return ""
}

// handleRingsideKey checks the master key with the server, then saves it.
// Empty key: read it from ringside-secrets.txt.
func handleRingsideKey(w http.ResponseWriter, r *http.Request) {
	var in struct{ Key string }
	readBody(r, &in)
	key := strings.TrimSpace(in.Key)
	if key == "" {
		if key = ringsideKeyFromFile(); key == "" {
			fail(w, 404, "ringside-secrets.txt wasn't found on the Desktop. Paste the key instead.")
			return
		}
	}
	st, out, err := ringsideCall(key, []byte(`{"action":"login"}`))
	if err != nil {
		fail(w, 502, netErr(err))
		return
	}
	if st != 200 {
		var e struct{ Message string }
		json.Unmarshal(out, &e)
		if e.Message == "" {
			e.Message = fmt.Sprintf("Ringside said %d.", st)
		}
		fail(w, 400, e.Message)
		return
	}
	enc, err := protectB64([]byte(key))
	if err != nil {
		fail(w, 500, "Couldn't save the key on this PC.")
		return
	}
	mu.Lock()
	settings.RingsideKey = enc
	saveSettings()
	mu.Unlock()
	writeJSON(w, 200, map[string]bool{"ok": true})
}

// ---------- the rest ----------

func handleState(w http.ResponseWriter, r *http.Request) {
	mu.Lock()
	defer mu.Unlock()
	writeJSON(w, 200, map[string]any{"store": settings.StorePassword != "", "leafious": ownerKey != nil, "livestats": settings.LiveStatsURL != "", "ringside": settings.RingsideKey != "", "statdrop": settings.StatdropKey != "", "livestatsUrl": settings.LiveStatsURL, "version": appVersion})
}
func handleForget(w http.ResponseWriter, r *http.Request) {
	var in struct{ What string }
	readBody(r, &in)
	mu.Lock()
	if in.What == "store" || in.What == "all" {
		settings.StorePassword, storeTok = "", ""
	}
	if in.What == "leafious" || in.What == "all" {
		settings.OwnerKey, ownerKey = "", nil
	}
	if in.What == "livestats" || in.What == "all" {
		settings.LiveStatsURL, settings.LiveStatsToken = "", ""
	}
	if in.What == "ringside" || in.What == "all" {
		settings.RingsideKey = ""
	}
	if in.What == "statdrop" || in.What == "all" {
		settings.StatdropKey = ""
	}
	saveSettings()
	mu.Unlock()
	writeJSON(w, 200, map[string]bool{"ok": true})
}

// handleSite reads public files from the website (products.js, config.js).
func handleSite(w http.ResponseWriter, r *http.Request) {
	p := strings.TrimPrefix(r.URL.Path, "/local/site/")
	if p != "products.js" && p != "config.js" {
		fail(w, 404, "Not found")
		return
	}
	req, _ := http.NewRequest("GET", site+"/"+p+"?t="+fmt.Sprint(time.Now().Unix()), nil)
	req.Header.Set("User-Agent", userAgent)
	res, err := client.Do(req)
	if err != nil {
		fail(w, 502, netErr(err))
		return
	}
	defer res.Body.Close()
	w.Header().Set("Content-Type", "text/javascript")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(res.StatusCode)
	io.Copy(w, res.Body)
}

func handleOpen(w http.ResponseWriter, r *http.Request) {
	var in struct{ URL string }
	readBody(r, &in)
	u, err := url.Parse(in.URL)
	if err != nil || u.Scheme != "https" {
		fail(w, 400, "Only web links can be opened.")
		return
	}
	openBrowser(u.String())
	writeJSON(w, 200, map[string]bool{"ok": true})
}

func main() {
	if len(os.Args) > 1 && os.Args[1] == "--selftest" {
		selftest()
		return
	}
	if v := os.Getenv("FOURLEAF_ADMIN_SITE"); v != "" { // for testing only
		site = v
	}
	loadSettings()
	if os.Getenv("FOURLEAF_ADMIN_NOWINDOW") == "" { // one copy at a time (not in tests)
		if !singleInstance() {
			return
		}
		defer clearRunning()
		go func() {
			time.Sleep(4 * time.Second) // let the copies just closed let go of their files
			if gone := removeExtraCopies(); len(gone) > 0 {
				b, _ := json.Marshal(map[string]any{"files": strings.Join(gone, "; ")})
				logActivity("4Leaf Admin", "removed extra copies", b, 200, nil)
			}
		}()
	}
	cleanupOldExe()
	go checkUpdate(false)
	b := make([]byte, 24)
	rand.Read(b)
	secret = hex.EncodeToString(b)

	ui, _ := fs.Sub(uiFiles, "ui")
	files := http.FileServer(http.FS(ui))
	mux := http.NewServeMux()
	api := func(path string, method string, h http.HandlerFunc) {
		mux.HandleFunc(path, func(w http.ResponseWriter, r *http.Request) {
			if subtle.ConstantTimeCompare([]byte(r.Header.Get("X-4Leaf")), []byte(secret)) != 1 {
				fail(w, 403, "Forbidden")
				return
			}
			if method != "" && r.Method != method {
				fail(w, 405, "Method not allowed")
				return
			}
			lastPing = time.Now()
			h(w, r)
		})
	}
	api("/local/state", "GET", handleState)
	api("/local/ping", "", func(w http.ResponseWriter, r *http.Request) { writeJSON(w, 200, map[string]bool{"ok": true}) })
	api("/local/forget", "POST", handleForget)
	api("/local/open", "POST", handleOpen)
	api("/local/site/", "GET", handleSite)
	api("/local/store-login", "POST", handleStoreLogin)
	api("/local/store/", "", handleStoreProxy)
	api("/local/leafious/key", "POST", handleLeafiousKey)
	api("/local/leafious/call", "POST", handleLeafiousCall)
	api("/local/leafious/publish", "POST", handleLeafiousPublish)
	api("/local/ringside/call", "POST", handleRingsideCall)
	api("/local/ringside/key", "POST", handleRingsideKey)
	api("/local/activity", "GET", handleActivity)
	api("/local/update/check", "GET", handleUpdateCheck)
	api("/local/update/install", "POST", handleUpdateInstall)
	api("/local/safety", "GET", handleSafety)
	api("/local/livestats/setup", "POST", handleLiveStatsSetup)
	api("/local/livestats/call", "POST", handleLiveStatsCall)
	api("/local/statdrop/key", "POST", handleStatdropKey)
	api("/local/statdrop/call", "POST", handleStatdropCall)
	api("/local/statdrop/listener", "GET", handleStatdropListener)
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		// The window opens /?s=<secret> once; a cookie lets it reload after that.
		if s := r.URL.Query().Get("s"); s != "" {
			if subtle.ConstantTimeCompare([]byte(s), []byte(secret)) == 1 {
				http.SetCookie(w, &http.Cookie{Name: "s", Value: secret, Path: "/", HttpOnly: true, SameSite: http.SameSiteStrictMode})
				http.Redirect(w, r, "/", http.StatusFound)
				return
			}
		}
		c, err := r.Cookie("s")
		if err != nil || subtle.ConstantTimeCompare([]byte(c.Value), []byte(secret)) != 1 {
			http.Error(w, "Open 4Leaf Admin from its desktop icon.", 403)
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		if r.URL.Path == "/" {
			page, _ := fs.ReadFile(ui, "index.html")
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			w.Write(bytes.Replace(page, []byte("{{SECRET}}"), []byte(secret), 1))
			return
		}
		files.ServeHTTP(w, r)
	})

	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		showError("4Leaf Admin couldn't start: " + err.Error())
		return
	}
	addr := "http://" + ln.Addr().String() + "/?s=" + secret
	go http.Serve(ln, mux)
	if os.Getenv("FOURLEAF_ADMIN_NOWINDOW") != "" { // for testing
		fmt.Println(addr)
		select {}
	}
	started := time.Now()
	done, own := openWindow(addr)
	// Quit when our own window closes. Only when there is no window of our own (the browser
	// handed it to one that was already open, or the normal browser was used) do the page's
	// check-ins decide. (1.4.3: before, a minimized or covered window could pause its timers
	// for over 2 minutes, this program quit behind it, and every tab then said "Failed to
	// fetch" until the app was restarted.)
	for {
		select {
		case <-done:
			if time.Since(started) > 10*time.Second {
				return
			}
			done, own = nil, false
		case <-time.After(15 * time.Second):
			if !own && time.Since(lastPing) > 2*time.Minute {
				return
			}
		}
	}
}

// openWindow opens the panel in its own Edge (or Chrome) app window with its own
// profile, so closing the window closes the app. own is false when no such window could
// be started and the normal browser was used instead.
func openWindow(addr string) (done <-chan struct{}, own bool) {
	closed := make(chan struct{})
	dir, _ := os.UserConfigDir()
	profile := filepath.Join(dir, "4Leaf Admin", "window")
	for _, exe := range browserPaths() {
		if _, err := os.Stat(exe); err != nil {
			continue
		}
		cmd := exec.Command(exe, "--app="+addr, "--user-data-dir="+profile, "--no-first-run", "--no-default-browser-check", "--window-size=1280,860", "--disable-features=Translate",
			// Keep the page's timers running when the window is minimized or covered.
			"--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows")
		if err := cmd.Start(); err == nil {
			go func() { cmd.Wait(); close(closed) }()
			return closed, true
		}
	}
	openBrowser(addr) // last resort: the normal browser; the heartbeat ends the app
	return closed, false
}

var errNoDPAPI = errors.New("not on Windows")

// summaryOfConfig describes saved Leafious settings for the activity log (no secrets in them).
func summaryOfConfig(payload []byte) []byte {
	var c struct {
		Mode  string `json:"mode"`
		Env   string `json:"env"`
		Plans []struct {
			Name     string `json:"name"`
			Price    string `json:"price"`
			Interval string `json:"interval"`
		} `json:"plans"`
	}
	json.Unmarshal(payload, &c)
	prices := []string{}
	for _, p := range c.Plans {
		prices = append(prices, p.Name+" $"+p.Price+"/"+p.Interval)
	}
	b, _ := json.Marshal(map[string]string{"mode": c.Mode, "payments": c.Env, "prices": strings.Join(prices, "; ")})
	return b
}
