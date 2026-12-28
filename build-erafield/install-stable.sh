#!/bin/bash
# Install stable or upgrade its approved predecessor. Keep both channel profiles intact.
set -euo pipefail
export PATH=/usr/bin:/bin:/usr/sbin:/sbin
unset CDPATH
umask 077
fail() { printf '%s\n' "$1" >&2; exit 1; }
[[ "$EUID" != 0 && "$HOME" == /* ]] || fail 'Run as your normal desktop user.'
machine=$(uname -s)-$(uname -m)
[[ "$machine" == '__MACHINE__' ]] || fail 'Wrong architecture.'

if [[ "$machine" == Darwin-* ]]; then
  data="$HOME/Library/Application Support"
  base="$HOME/Applications"
  leaf='erafield.app'
  app='Contents/MacOS/erafield'
  [[ ! -e "/Applications/$leaf" && ! -L "/Applications/$leaf" ]] || fail 'A stable installation already exists in /Applications.'
  hash_file() { shasum -a 256 "$1" | cut -d' ' -f1; }
  link_count() { stat -f '%l' "$1"; }
else
  data="${XDG_CONFIG_HOME:-$HOME/.config}"
  base="$HOME/.local/opt"
  leaf='erafield'
  app='erafield'
  hash_file() { sha256sum "$1" | cut -d' ' -f1; }
  link_count() { stat -c '%h' "$1"; }
fi
[[ "$data" == /* ]] || fail 'The application data path must be absolute.'

owned_dir() {
  [[ -O "$1" && -d "$1" && ! -L "$1" && "$(cd "$1" && pwd -P)" == "$1" ]] || fail "Unexpected directory: $1"
}
private_dir() {
  if [[ ! -e "$1" && ! -L "$1" ]]; then mkdir "$1"; fi
  owned_dir "$1"
}
regular_file() { [[ -f "$1" && ! -L "$1" && "$(link_count "$1")" == 1 ]]; }
target="$base/$leaf"
previous='__PREVIOUS__'
verify_previous() {
  local installed="$1" archive="$1/__ASAR__"
  [[ -n "$previous" ]] || fail 'A stable installation already exists. This setup is for a first install.'
  owned_dir "$installed"
  owned_dir "$(dirname "$archive")"
  regular_file "$installed/$app" && [[ -O "$installed/$app" && -x "$installed/$app" ]] || fail 'Invalid installed program.'
  regular_file "$archive" && [[ -O "$archive" && "$(hash_file "$archive")" == "$previous" ]] ||
    fail 'The installed app does not match the previous stable release.'
  if [[ "$machine" == Darwin-* ]]; then codesign --verify --deep --strict "$installed"; fi
}
upgrade=0
if [[ -e "$target" || -L "$target" ]]; then
  owned_dir "$base"
  verify_previous "$target"
  upgrade=1
fi
cache="$data/erafield-geography-cache"
geo="$cache/__GEO__"
parts=$(cd "$(dirname "$0")" && pwd -P)
marker='{"schema":"erafield-geography-cache/1","purpose":"verified-geography-only"}'

verify_file() {
  local file="$geo/$1"
  regular_file "$file" && [[ "$(wc -c < "$file")" -eq "$2" && "$(hash_file "$file")" == "$3" ]] ||
    fail "Invalid geography file: $1"
}
verify_geo() {
  owned_dir "$geo"
  __VERIFYDIRS__
  [[ "$(find "$geo" -mindepth 1 -exec printf x \; | wc -c)" -eq __GEOCOUNT__ ]] || fail 'Unexpected geography cache contents.'
  __VERIFYFILES__
}
verify_cache() {
  local marker_file="$cache/.erafield-geography-cache.json"
  owned_dir "$cache"
  regular_file "$marker_file" && [[ "$(wc -c < "$marker_file")" -eq $((${#marker}+1)) && "$(cat "$marker_file")" == "$marker" ]] ||
    fail 'Unrecognized geography cache.'
}
if [[ -e "$cache" || -L "$cache" ]]; then verify_cache; fi
if [[ -e "$geo" || -L "$geo" ]]; then
  verify_geo
else
  bad_parts=0
  part_names=()
  check_part() {
    local file="$parts/$1"
    if regular_file "$file" && [[ "$(wc -c < "$file")" -eq "$2" ]]; then
      part_names+=("$1")
      return 0
    fi
    printf 'Missing or invalid: %s\n  https://github.com/erafield/erafield/releases/download/__TAG__/%s\n' "$1" "$1" >&2
    bad_parts=$((bad_parts + 1))
  }
  __PREFLIGHT__
  if (( bad_parts )); then
    printf 'Keep the original map part filenames beside this installer in %s.\n' "$parts" >&2
    fail 'Get the listed map parts and run setup again.'
  fi
  # The renderer lists each unique map's parts together, in assembly order.
  # Verify the full stream before creating any cache. Still verify the written
  # files below in case the media changes during installation.
  verify_parts() {
    local digest
    digest=$(cat "${files[@]}" | hash_file -) && [[ "$digest" == "$expected" ]] ||
      fail "Invalid geography parts: erafield-geo-$expected"
  }
  expected=''
  for name in "${part_names[@]}"; do
    hash=${name#erafield-geo-}
    hash=${hash%-*.part}
    if [[ "$hash" != "$expected" ]]; then
      if [[ -n "$expected" ]]; then verify_parts; fi
      expected=$hash
      files=()
    fi
    files+=("$parts/$name")
  done
  verify_parts
  private_dir "$data"
  if [[ ! -e "$cache" && ! -L "$cache" ]]; then
    mkdir "$cache"
    (set -o noclobber; printf '%s\n' "$marker" > "$cache/.erafield-geography-cache.json")
  fi
  verify_cache
  pending=$(mktemp -d "$cache/pending-XXXXXXXX")
  geo="$pending/__GEO__"
  mkdir "$geo"
  __MAKEDIRS__
  __PARTS__
  verify_geo
  # With the exact leaf name and -n, a concurrent cache wins without merging trees.
  mv -n "$geo" "$cache/"
  [[ ! -e "$geo" ]] || fail "Another installer supplied geography. Inspect $pending before retrying."
  rmdir "$pending"
fi

if [[ "$machine" == Linux-* ]]; then private_dir "$HOME/.local"; fi
private_dir "$base"
private_dir "$data"
stage=$(mktemp -d "$base/.erafield-setup-XXXXXXXX")
trap 'printf "Installation stopped. Inspect %s\n" "$stage" >&2' ERR
tail -n +__START__ "$0" > "$stage/payload.tar.gz"
[[ "$(hash_file "$stage/payload.tar.gz")" == '__PAYLOAD__' ]] || fail 'Damaged installer payload.'
tar -xzf "$stage/payload.tar.gz" -C "$stage"
[[ -x "$stage/image/$app" && "$(hash_file "$stage/image/__ASAR__")" == '__ARCHIVE__' ]] || fail 'Invalid application archive.'
if [[ "$machine" == Darwin-* ]]; then codesign --verify --deep --strict "$stage/image"; fi
private_dir "$data/erafield-connected-stable-data"
rm "$stage/payload.tar.gz"
mv "$stage/image" "$stage/$leaf"
if (( upgrade )); then
  # Stage fully before touching the old app. Never overwrite another install or
  # remove the backup, including when a second process wins the final rename.
  backup=$(mktemp -d "$base/.erafield-backup-XXXXXXXX")
  restore_previous() {
    if [[ -d "$backup/$leaf" && ! -L "$backup/$leaf" && ! -e "$target" && ! -L "$target" ]]; then
      mv -n "$backup/$leaf" "$base/" || printf 'Recover the previous app from %s\n' "$backup" >&2
    fi
  }
  verify_previous "$target"
  trap restore_previous EXIT
  mv -n "$target" "$backup/"
  verify_previous "$backup/$leaf"
  printf 'Previous erafield installation retained at %s\n' "$backup/$leaf"
fi
mv -n "$stage/$leaf" "$base/"
[[ ! -e "$stage/$leaf" ]] || fail "A stable installation already exists. Inspect $stage."
trap - EXIT
rmdir "$stage"
printf 'Installed erafield __VERSION__ at %s\n' "$target"
exit 0
