#!/bin/sh
# Publishes the built "4Leaf Admin.exe" as a GitHub release, so every 4Leaf Admin offers it
# as an update. Run ./build.sh first. Needs the gh CLI signed in with push access.
#   ./release.sh "What changed, in plain words"
set -e
cd "$(dirname "$0")"
v=$(sed -n 's/.*appVersion = "\(.*\)".*/\1/p' main.go)
sum=$(sha256sum "4Leaf Admin.exe" | cut -d' ' -f1)
notes="${1:-4Leaf Admin $v}"
id=$(gh api repos/Kottonmouthleaf/website/releases -f tag_name="admin-v$v" -f target_commitish="$(git rev-parse HEAD)" \
  -f name="4Leaf Admin $v" -f body="$notes

sha256: $sum" --jq .id)
gh api --method POST -H "Content-Type: application/octet-stream" \
  "https://uploads.github.com/repos/Kottonmouthleaf/website/releases/$id/assets?name=4Leaf.Admin.exe" \
  --input "4Leaf Admin.exe" --jq .browser_download_url
echo "Published 4Leaf Admin $v (sha256 $sum)"
