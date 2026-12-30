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
  offline=0
  case "${1:-}" in
    --offline) offline=1 ;;
    '') ;;
    *) fail 'Use --offline for a local installation.' ;;
  esac
  bad_parts=0
  part_number=0
  part_names=()
  part_files=()
  downloads="$data/erafield-stable-map-downloads"
  matches_part() {
    regular_file "$1" && [[ -r "$1" && "$(wc -c < "$1")" -eq "$2" && "$(hash_file "$1")" == "$3" ]]
  }
  download_part() {
    local name="$1" size="$2" digest="$3" attempt status
    local output="$downloads/$1" partial="$downloads/$1.partial"
    private_dir "$data"
    private_dir "$downloads"
    if [[ "$machine" == Darwin-* ]]; then
      [[ "$(stat -f '%Lp' "$downloads")" == 700 ]] || fail 'Unsafe map download directory.'
    else
      [[ "$(stat -c '%a' "$downloads")" == 700 ]] || fail 'Unsafe map download directory.'
    fi
    if [[ -e "$output" || -L "$output" ]]; then
      regular_file "$output" && [[ -O "$output" ]] || fail 'Unsafe downloaded map file.'
      if matches_part "$output" "$size" "$digest"; then return; fi
      rm "$output"
    fi
    command -v curl >/dev/null || fail 'Install curl or save all map files beside the installer and run with --offline.'
    printf 'Downloading map file %s of __COUNT__ (%s MB).\n' "$part_number" "$(((size + 999999) / 1000000))"
    for attempt in 1 2 3; do
      if [[ ! -e "$partial" && ! -L "$partial" ]]; then
        (set -o noclobber; : > "$partial")
      fi
      regular_file "$partial" && [[ -O "$partial" ]] || fail 'Unsafe partial map download.'
      status=0
      if [[ "$(wc -c < "$partial")" -lt "$size" ]]; then
        curl -q --fail --location --proto '=https' --proto-redir '=https' --max-redirs 3 \
          --connect-timeout 30 --speed-limit 1 --speed-time 60 --max-filesize "$size" \
          --progress-bar --continue-at - --output "$partial" \
          "https://github.com/erafield/erafield/releases/download/__TAG__/$name" || status=$?
      fi
      if matches_part "$partial" "$size" "$digest"; then
        mv -n "$partial" "$output"
        [[ ! -e "$partial" ]] && matches_part "$output" "$size" "$digest" || fail 'Another installer is using the maps.'
        return
      fi
      # Keep a short prefix across interruptions. Restart only a corrupt or unresumable transfer.
      regular_file "$partial" && [[ -O "$partial" ]] || fail 'Unsafe partial map download.'
      if [[ "$(wc -c < "$partial")" -ge "$size" || "$status" == 33 ]]; then rm "$partial"; fi
      if (( attempt < 3 )); then sleep "$attempt"; fi
    done
    fail 'Map download failed. Reopen Setup to resume or place matching files beside the installer and use --offline.'
  }
  check_part() {
    local file="$parts/$1"
    part_number=$((part_number + 1))
    if ! matches_part "$file" "$2" "$3"; then
      if (( offline )); then
        printf 'Missing or invalid: %s\n  https://github.com/erafield/erafield/releases/download/__TAG__/%s\n' "$1" "$1" >&2
        bad_parts=$((bad_parts + 1))
        return 0
      fi
      download_part "$1" "$2" "$3"
      file="$downloads/$1"
    fi
    part_names+=("$1")
    part_files+=("$file")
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
  for index in "${!part_names[@]}"; do
    name="${part_names[index]}"
    hash=${name#erafield-geo-}
    hash=${hash%-*.part}
    if [[ "$hash" != "$expected" ]]; then
      if [[ -n "$expected" ]]; then verify_parts; fi
      expected=$hash
      files=()
    fi
    files+=("${part_files[index]}")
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
  # Only discard our own verified scratch files after the complete cache is in place.
  for file in "${part_files[@]}"; do
    if [[ "$file" == "$downloads/"* && ! -L "$downloads" ]] && regular_file "$file"; then
      rm "$file" || printf 'Could not remove temporary map file %s.\n' "$file" >&2
    fi
  done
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
