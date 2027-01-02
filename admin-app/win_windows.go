package main

import (
	"os"
	"os/exec"
	"syscall"
	"unsafe"
)

var (
	crypt32  = syscall.NewLazyDLL("crypt32.dll")
	kernel32 = syscall.NewLazyDLL("kernel32.dll")
	user32   = syscall.NewLazyDLL("user32.dll")
	pProtect = crypt32.NewProc("CryptProtectData")
	pUnprot  = crypt32.NewProc("CryptUnprotectData")
	pFree    = kernel32.NewProc("LocalFree")
	pMsgBox  = user32.NewProc("MessageBoxW")
)

type blob struct {
	n uint32
	p *byte
}

func newBlob(b []byte) *blob {
	if len(b) == 0 {
		return &blob{}
	}
	return &blob{uint32(len(b)), &b[0]}
}
func (b *blob) bytes() []byte {
	out := make([]byte, b.n)
	copy(out, unsafe.Slice(b.p, b.n))
	return out
}

var entropy = []byte("4Leaf Admin")

// protect locks data with Windows DPAPI for the current Windows user.
func protect(data []byte) ([]byte, error) {
	var out blob
	r, _, err := pProtect.Call(uintptr(unsafe.Pointer(newBlob(data))), 0, uintptr(unsafe.Pointer(newBlob(entropy))), 0, 0, 0x1, uintptr(unsafe.Pointer(&out)))
	if r == 0 {
		return nil, err
	}
	defer pFree.Call(uintptr(unsafe.Pointer(out.p)))
	return out.bytes(), nil
}
func unprotect(data []byte) ([]byte, error) {
	var out blob
	r, _, err := pUnprot.Call(uintptr(unsafe.Pointer(newBlob(data))), 0, uintptr(unsafe.Pointer(newBlob(entropy))), 0, 0, 0x1, uintptr(unsafe.Pointer(&out)))
	if r == 0 {
		return nil, err
	}
	defer pFree.Call(uintptr(unsafe.Pointer(out.p)))
	return out.bytes(), nil
}

func browserPaths() []string {
	var list []string
	for _, env := range []string{"ProgramFiles(x86)", "ProgramFiles", "LocalAppData"} {
		if d := os.Getenv(env); d != "" {
			list = append(list, d+`\Microsoft\Edge\Application\msedge.exe`)
		}
	}
	for _, env := range []string{"ProgramFiles", "ProgramFiles(x86)", "LocalAppData"} {
		if d := os.Getenv(env); d != "" {
			list = append(list, d+`\Google\Chrome\Application\chrome.exe`)
		}
	}
	return list
}

func openBrowser(u string) {
	cmd := exec.Command("rundll32", "url.dll,FileProtocolHandler", u)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	cmd.Start()
}

func showError(msg string) {
	t, _ := syscall.UTF16PtrFromString("4Leaf Admin")
	m, _ := syscall.UTF16PtrFromString(msg)
	pMsgBox.Call(0, uintptr(unsafe.Pointer(m)), uintptr(unsafe.Pointer(t)), 0x10)
}

// processAlive reports whether a process with this id is running.
func processAlive(pid int) bool {
	h, err := syscall.OpenProcess(0x1000 /* PROCESS_QUERY_LIMITED_INFORMATION */, false, uint32(pid))
	if err != nil {
		return false
	}
	defer syscall.CloseHandle(h)
	var code uint32
	return syscall.GetExitCodeProcess(h, &code) == nil && code == 259 /* STILL_ACTIVE */
}

// closeOtherCopies stops every other 4Leaf Admin (Go build, any file name) and the
// Edge/Chrome window profile they share, so only this one is left on screen.
// The separate older Flutter app in "Admin Program" is left alone.
func closeOtherCopies() {
	script := `$me = ` + pidString() + `; Get-CimInstance Win32_Process | Where-Object { ` +
		`($_.Name -like '4Leaf Admin*.exe' -and $_.ProcessId -ne $me -and $_.ExecutablePath -notlike '*\Admin Program\*') -or ` +
		`($_.CommandLine -like '*4Leaf Admin\window*') } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`
	cmd := exec.Command("powershell", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: 0x08000000 /* CREATE_NO_WINDOW */}
	cmd.Run()
}
