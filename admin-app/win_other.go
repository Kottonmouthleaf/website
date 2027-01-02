//go:build !windows

package main

import (
	"fmt"
	"os"
	"os/exec"
	"syscall"
)

// Only for testing on other systems: no encryption here.
func protect(b []byte) ([]byte, error)   { return append([]byte(nil), b...), nil }
func unprotect(b []byte) ([]byte, error) { return append([]byte(nil), b...), nil }
func browserPaths() []string             { return []string{"/usr/bin/chromium"} }
func openBrowser(u string)               { exec.Command("xdg-open", u).Start() }
func showError(msg string)               { fmt.Println(msg) }

func processAlive(pid int) bool {
	p, err := os.FindProcess(pid)
	return err == nil && p.Signal(syscall.Signal(0)) == nil
}
func closeOtherCopies() {}
