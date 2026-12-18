#!/usr/bin/env bash
# Build, Tests und Auslieferung der Techniker-App (ADR 0016).
#
#   scripts/xcode.sh generate   Xcode-Projekt aus project.yml erzeugen
#   scripts/xcode.sh open       erzeugen und in Xcode öffnen
#   scripts/xcode.sh resolve    Paketversionen neu auflösen und in Package.resolved festhalten
#   scripts/xcode.sh build      für den Simulator bauen (Typprüfung)
#   scripts/xcode.sh test       Tests im iOS-Simulator
#   scripts/xcode.sh export     archivieren und signieren, ohne hochzuladen (CI bei PRs)
#   scripts/xcode.sh upload     archivieren, signieren und zu App Store Connect hochladen (CI)
#
# Für export und upload: APPLE_TEAM_ID, ASC_ISSUER_ID, ASC_KEY_ID, ASC_PRIVATE_KEY, BUILD_NUMBER.
set -euo pipefail

cd "$(dirname "$0")/.."

command="${1:-}"
case "$command" in
  generate | open | resolve | build | test | export | upload) ;;
  *)
    echo "Aufruf: scripts/xcode.sh generate|open|resolve|build|test|export|upload" >&2
    exit 2
    ;;
esac

if [[ "$(uname -s)" != "Darwin" ]]; then
  if [[ "$command" == build || "$command" == test ]]; then
    echo "Techniker-App: '$command' braucht macOS mit Xcode. "'In der CI prüft das der Job „Techniker-App“.'
    exit 0
  fi
  echo "Techniker-App: '$command' braucht macOS mit Xcode." >&2
  exit 1
fi

project="KanalCRM.xcodeproj"
resolved="Package.resolved"
workspace_resolved="$project/project.xcworkspace/xcshareddata/swiftpm/Package.resolved"
simulator="${IOS_SIMULATOR:-iPhone 17}"

xcodebuild_common=(
  -project "$project"
  -scheme KanalCRM
  -derivedDataPath build/DerivedData
  # Der Generator aus dem Vertrag läuft als Plugin beim Build.
  -skipPackagePluginValidation
  -skipMacroValidation
)
# Mit Package.resolved baut Xcode genau die festgehaltenen Paketversionen.
if [[ -f "$resolved" && "$command" != resolve ]]; then
  xcodebuild_common+=(-onlyUsePackageVersionsFromResolvedFile)
fi

generate() {
  if ! command -v xcodegen >/dev/null; then
    echo "XcodeGen fehlt: scripts/install-xcodegen.sh ausführen." >&2
    exit 1
  fi
  xcodegen generate --spec project.yml --quiet
  # Die festgehaltenen Paketversionen gelten auch im erzeugten Projekt.
  if [[ -f "$resolved" ]]; then
    mkdir -p "$(dirname "$workspace_resolved")"
    cp "$resolved" "$workspace_resolved"
  fi
}

keep_resolved() {
  if [[ ! -f "$resolved" && -f "$workspace_resolved" ]]; then
    cp "$workspace_resolved" "$resolved"
    echo "apps/ios/Package.resolved angelegt, bitte einchecken:"
    cat "$resolved"
  fi
}

run_xcodebuild() {
  if [[ -n "${GITHUB_ACTIONS:-}" ]] && command -v xcbeautify >/dev/null; then
    xcodebuild "$@" | xcbeautify --renderer github-actions
  else
    xcodebuild "$@"
  fi
}

case "$command" in
  generate)
    generate
    ;;
  open)
    generate
    open "$project"
    ;;
  resolve)
    rm -f "$resolved"
    generate
    rm -f "$workspace_resolved"
    xcodebuild -resolvePackageDependencies "${xcodebuild_common[@]}"
    keep_resolved
    ;;
  build)
    generate
    run_xcodebuild build "${xcodebuild_common[@]}" -destination "generic/platform=iOS Simulator"
    keep_resolved
    ;;
  test)
    generate
    run_xcodebuild test "${xcodebuild_common[@]}" -destination "platform=iOS Simulator,name=$simulator"
    keep_resolved
    ;;
  export | upload)
    : "${APPLE_TEAM_ID:?fehlt}" "${ASC_ISSUER_ID:?fehlt}" "${ASC_KEY_ID:?fehlt}"
    : "${ASC_PRIVATE_KEY:?fehlt}" "${BUILD_NUMBER:?fehlt}"

    work="$(mktemp -d)"
    trap 'rm -rf "$work"' EXIT
    key="$work/AuthKey_$ASC_KEY_ID.p8"
    (
      umask 077
      # Der Schlüssel steht als .p8-Inhalt oder Base64-kodiert im Secret.
      if [[ "$ASC_PRIVATE_KEY" == *"-----BEGIN"* ]]; then
        printf '%s\n' "$ASC_PRIVATE_KEY" >"$key"
      else
        printf '%s' "$ASC_PRIVATE_KEY" | base64 --decode >"$key"
      fi
    )

    generate
    archive="$work/KanalCRM.xcarchive"
    # Unsigniert archivieren; die Signatur kommt beim Export aus dem Cloud-Zertifikat.
    run_xcodebuild archive "${xcodebuild_common[@]}" \
      -configuration Release \
      -destination "generic/platform=iOS" \
      -archivePath "$archive" \
      DEVELOPMENT_TEAM="$APPLE_TEAM_ID" \
      CURRENT_PROJECT_VERSION="$BUILD_NUMBER" \
      CODE_SIGNING_ALLOWED=NO

    # App Store Connect lehnt eine Build-Nummer ab, die es schon gibt. Deshalb vor dem Signieren prüfen.
    info="$archive/Products/Applications/KanalCRM.app/Info.plist"
    version="$(plutil -extract CFBundleShortVersionString raw "$info")"
    build="$(plutil -extract CFBundleVersion raw "$info")"
    expected_version="$(sed -n 's/^ *MARKETING_VERSION: *//p' project.yml)"
    if [[ "$build" != "$BUILD_NUMBER" || "$version" != "$expected_version" ]]; then
      echo "Archiv hat Version $version ($build), erwartet $expected_version ($BUILD_NUMBER)." >&2
      exit 1
    fi
    echo "Archiv: Version $version ($build)"

    # Unsigniert fehlen im Archiv die Berechtigungen aus project.yml (Push-to-Talk, Push), und der
    # Export übernimmt nur, was in der Signatur steht. Eine Ad-hoc-Signatur trägt sie ein.
    app="$archive/Products/Applications/KanalCRM.app"
    for framework in "$app"/Frameworks/*.framework; do
      [[ -e "$framework" ]] || continue
      codesign --force --sign - --timestamp=none "$framework"
    done
    codesign --force --sign - --timestamp=none --entitlements build/KanalCRM.entitlements "$app"

    cat >"$work/ExportOptions.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>method</key>
	<string>app-store-connect</string>
	<key>destination</key>
	<string>$command</string>
	<key>teamID</key>
	<string>$APPLE_TEAM_ID</string>
	<key>signingStyle</key>
	<string>automatic</string>
	<key>manageAppVersionAndBuildNumber</key>
	<false/>
	<key>uploadSymbols</key>
	<true/>
</dict>
</plist>
EOF

    xcodebuild -exportArchive \
      -archivePath "$archive" \
      -exportOptionsPlist "$work/ExportOptions.plist" \
      -exportPath build/export \
      -allowProvisioningUpdates \
      -authenticationKeyPath "$key" \
      -authenticationKeyID "$ASC_KEY_ID" \
      -authenticationKeyIssuerID "$ASC_ISSUER_ID"
    if [[ "$command" == upload ]]; then
      echo "Build $BUILD_NUMBER ist zu App Store Connect hochgeladen."
    else
      # Ohne die Berechtigung für Push-to-Talk startet der Funk auf dem iPhone nicht.
      unzip -q -o build/export/*.ipa -d "$work/ipa"
      codesign --display --entitlements - "$work"/ipa/Payload/KanalCRM.app >"$work/entitlements.txt" 2>&1
      cat "$work/entitlements.txt"
      for entitlement in com.apple.developer.push-to-talk aps-environment; do
        if ! grep -q "$entitlement" "$work/entitlements.txt"; then
          echo "Signierte App ohne Berechtigung $entitlement." >&2
          exit 1
        fi
      done
      echo "Build $BUILD_NUMBER ist signiert: build/export"
    fi
    ;;
esac
