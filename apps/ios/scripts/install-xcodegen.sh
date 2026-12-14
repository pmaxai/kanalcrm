#!/usr/bin/env bash
# Installiert XcodeGen in einer festen Version und prüft die Prüfsumme (ADR 0016).
# Aufruf: scripts/install-xcodegen.sh [Zielverzeichnis]
# In GitHub Actions kommt das Programm danach automatisch in den PATH.
set -euo pipefail

version="2.46.0"
sha256="4d9e34b62172d645eed6457cac13fc222569974098ef4ee9c3368bedf0196806"
prefix="${1:-${RUNNER_TEMP:-$HOME/.cache}/xcodegen-$version}"

if [[ -x "$prefix/bin/xcodegen" ]]; then
  echo "XcodeGen $version liegt bereits in $prefix."
else
  work="$(mktemp -d)"
  trap 'rm -rf "$work"' EXIT
  curl -fsSL -o "$work/xcodegen.zip" \
    "https://github.com/yonaskolb/XcodeGen/releases/download/$version/xcodegen.zip"
  echo "$sha256  $work/xcodegen.zip" | shasum -a 256 -c -
  unzip -q "$work/xcodegen.zip" -d "$work"
  mkdir -p "$prefix"
  cp -R "$work/xcodegen/bin" "$work/xcodegen/share" "$prefix/"
  echo "XcodeGen $version installiert in $prefix."
fi

if [[ -n "${GITHUB_PATH:-}" ]]; then
  echo "$prefix/bin" >>"$GITHUB_PATH"
else
  echo "Für diese Shell: export PATH=\"$prefix/bin:\$PATH\""
fi
