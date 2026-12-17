#!/usr/bin/env bash
# Cross-package the JS-only desktop client on Linux or macOS.
set -euo pipefail
cd "$(dirname "$0")/.."
electron=45.8.0
version=$(awk '/CFBundleShortVersionString/ { getline; gsub(/[^0-9.]/, ""); print; exit }' build.sh)
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
cache=.build/electron
out=.build/desktop
mkdir -p "$cache" "$out"

package() {
  local platform=$1 target=$2 digest=$3
  local zip="$cache/$platform.zip" name="TokenBar-$target-x64"
  local root="$out/$name" app="$out/$name/resources/app"
  if ! echo "$digest  $zip" | shasum -a 256 --check --status 2>/dev/null; then
    curl --fail --location --retry 3 -o "$zip" \
      "https://github.com/electron/electron/releases/download/v$electron/electron-v$electron-$platform.zip"
    echo "$digest  $zip" | shasum -a 256 --check
  fi
  rm -rf "$root"
  unzip -q "$zip" -d "$root"
  rm "$root/resources/default_app.asar"
  mkdir -p "$app/Desktop" "$app/docs" "$app/Sources/TokenBarCore/Resources"
  cp Desktop/*.{js,html,css} "$app/Desktop/"
  cp docs/app-icon.png "$app/docs/"
  cp Sources/TokenBarCore/Resources/{model-pricing.json,MODELS_DEV_LICENSE} "$app/Sources/TokenBarCore/Resources/"
  cp LICENSE "$app/"
  printf '{"name":"token-bar","productName":"Token Bar","version":"%s","main":"Desktop/main.js"}\n' "$version" > "$app/package.json"
  if [[ $target == linux ]]; then
    mv "$root/electron" "$root/token-bar"
    tar -czf "$out/$name.tar.gz" -C "$out" "$name"
  else
    mv "$root/electron.exe" "$root/TokenBar.exe"
    rm -f "$out/$name.zip"
    (cd "$out" && zip -qr "$name.zip" "$name")
  fi
}

# Pinned from the Electron release's SHASUMS256.txt.
package linux-x64 linux 3cd5f5ac6fceb1a79f4ec6c581ae533f254303836680a9a4144a1fafe889a9e3
package win32-x64 windows 5fb3a836730c6252f53240e0ba40d0d4bfad652760e8c2975331f4d3329aa025
(cd "$out" && shasum -a 256 TokenBar-linux-x64.tar.gz TokenBar-windows-x64.zip > SHA256SUMS)
