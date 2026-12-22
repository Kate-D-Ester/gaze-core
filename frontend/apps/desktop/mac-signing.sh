#!/bin/bash
# Only the disposable GitHub Mac runner trusts this development certificate.
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted && $RUNNER_OS == macOS ]]
umask 077
dir=$(mktemp -d "$RUNNER_TEMP/gazecore.XXXXXXXX")
trap 'rm -rf "$dir"' EXIT
keychain="$RUNNER_TEMP/gazecore.keychain-db"
password=$(openssl rand -hex 32)
printf '%s' "$MAC_CERTIFICATE" | base64 -D > "$dir/identity.p12"
openssl="$(brew --prefix openssl@3)/bin/openssl"
"$openssl" pkcs12 -in "$dir/identity.p12" -passin env:MAC_PASSWORD -nokeys -clcerts -out "$dir/cert.pem"
"$openssl" pkcs12 -in "$dir/identity.p12" -passin env:MAC_PASSWORD -nocerts -nodes |
  "$openssl" rsa -traditional -out "$dir/key.pem"
security create-keychain -p "$password" "$keychain"
security set-keychain-settings -lut 7200 "$keychain"
security unlock-keychain -p "$password" "$keychain"
security import "$dir/cert.pem" -t cert -f openssl -k "$keychain"
security import "$dir/key.pem" -T /usr/bin/codesign -t priv -f openssl -k "$keychain"
sudo security add-trusted-cert -d -r trustRoot -p codeSign -k "$keychain" "$dir/cert.pem"
security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$password" "$keychain" >/dev/null
security list-keychains -d user -s "$keychain" login.keychain-db
security find-identity -v -p codesigning "$keychain" | grep -F '"GazeCore Development"'
echo "APPLE_SIGNING_IDENTITY=GazeCore Development" >> "$GITHUB_ENV"
"$openssl" x509 -in "$dir/cert.pem" -outform DER -out "$RUNNER_TEMP/gazecore.der"
