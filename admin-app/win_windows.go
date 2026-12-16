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
