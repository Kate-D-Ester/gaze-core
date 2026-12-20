#!/bin/zsh
set -eu
cd "${0:A:h}"
set_origin() {
  [[ -n "$2" ]] || return 0
  [[ "$2" =~ '^https://[a-zA-Z0-9.-]+(:[0-9]{1,5})?$' ]] || { echo "Expected a bare HTTPS origin for $1"; exit 1; }
  plutil -insert "$1" -string "$2" "$out/Info.plist"
}
for sdk in iphonesimulator iphoneos; do
  arch=arm64-apple-ios17.0
  if [[ "$sdk" = iphonesimulator ]]; then arch="$arch-simulator"; fi
  out="../build/$sdk/GazeCore Preview.app"
  mkdir -p "$out"
  cp Info.plist "$out/"
  set_origin GazeCoreMobileOrigin "${GAZECORE_MOBILE_ORIGIN:-}"
  set_origin GazeCoreSiteOrigin "${VITE_SITE_URL:-}"
  xcrun --sdk "$sdk" swiftc -swift-version 5 -parse-as-library -target "$arch" -sdk "$(xcrun --sdk "$sdk" --show-sdk-path)" -module-cache-path ../build/cache GazeCore.swift -o "$out/GazeCore"
  if [[ "$sdk" = iphonesimulator ]]; then codesign --force -s - "$out"; fi
done
