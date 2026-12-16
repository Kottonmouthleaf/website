#!/bin/sh
# Builds "4Leaf Admin.exe" (Windows, no console window). Needs Go 1.22+. No other downloads.
# rsrc_windows_amd64.syso holds the app icon (made from ui/logo.png with github.com/akavel/rsrc).
cd "$(dirname "$0")" && GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -trimpath -ldflags "-H windowsgui -s -w" -o "4Leaf Admin.exe" .
