#!/bin/bash
set -euo pipefail
dir=$(mktemp -d "$RUNNER_TEMP/gazecore.XXXXXXXX")
trap 'if mount | grep -Fq " on $dir/image "; then hdiutil detach "$dir/image"; fi; rm -rf "$dir"' EXIT
hdiutil attach -readonly -nobrowse -mountpoint "$dir/image" artifacts/*.dmg
tar -xzf artifacts/*.app.tar.gz -C "$dir"
for app in "$dir/image/GazeCore.app" "$dir/GazeCore.app"; do
  codesign --verify --deep --strict --verbose=2 "$app"
  codesign -d --entitlements - "$app" > "$dir/rights.plist"
  [[ $(/usr/libexec/PlistBuddy -c 'Print :com.apple.security.device.camera' "$dir/rights.plist") == true ]]
  [[ -n $(plutil -extract NSCameraUsageDescription raw "$app/Contents/Info.plist") ]]
  codesign -d --extract-certificates="$dir/cert" "$app"
  cmp "$dir/cert0" "$RUNNER_TEMP/gazecore.der"
  [[ $(plutil -extract CFBundleIdentifier raw "$app/Contents/Info.plist") == app.gazecore.desktop ]]
  [[ $(plutil -extract CFBundleShortVersionString raw "$app/Contents/Info.plist") == "$VERSION" ]]
  lipo "$app/Contents/MacOS/gazecore-preview" -verify_arch "$([[ $TARGET == aarch64-* ]] && echo arm64 || echo x86_64)"
done
diff -qr "$dir/image/GazeCore.app" "$dir/GazeCore.app"
