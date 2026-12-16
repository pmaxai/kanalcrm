#!/bin/sh
# Legt die Stichtage aus dem Image in das gemeinsame Volume /shared, aus dem der Worker sie lädt.
# Ein Stichtag gilt erst mit der Datei .complete als vollständig; ältere Stichtage verschwinden.
set -eu

for source in /release/*/; do
  release="$(basename "$source")"
  if [ ! -f "/shared/$release/.complete" ]; then
    rm -rf "/shared/$release.tmp" "/shared/$release"
    cp -r "$source" "/shared/$release.tmp"
    touch "/shared/$release.tmp/.complete"
    mv "/shared/$release.tmp" "/shared/$release"
    echo "Stichtag $release bereitgelegt"
  fi
done

for target in /shared/*/; do
  [ -d "$target" ] || continue
  release="$(basename "$target")"
  [ -d "/release/$release" ] || rm -rf "/shared/$release"
done

touch /tmp/published
trap 'exit 0' TERM INT
while :; do
  sleep 3600 &
  wait $!
done
