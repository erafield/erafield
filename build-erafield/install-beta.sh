#!/bin/bash
# Fixed, per-user paths. No sudo, downloads, shell profiles or recursive removal.
set -euo pipefail
export PATH=/usr/bin:/bin:/usr/sbin:/sbin
umask 077
fail() { printf '%s\n' "$1" >&2; exit 1; }
[[ "$EUID" != 0 && "$HOME" == /* ]] || fail 'Run as your normal desktop user.'
[[ "$(uname -s)-$(uname -m)" == '__MACHINE__' ]] || fail 'Wrong architecture.'
hash_file() { if [[ "$(uname -s)" == Darwin ]]; then shasum -a 256 "$1" | cut -d' ' -f1; else sha256sum "$1" | cut -d' ' -f1; fi; }
private_dir() {
  [[ ! -L "$1" ]] || fail "Linked directory refused."
  if [[ ! -e "$1" ]]; then mkdir "$1"; fi
  [[ -O "$1" && -d "$1" && "$(cd "$1" && pwd -P)" == "$1" ]] || fail 'Unexpected directory ownership.'
}
if [[ "$(uname -s)" == Darwin ]]; then
  base="$HOME/Applications"
  data="$HOME/Library/Application Support"
  leaf='erafield Beta.app'
  app='Contents/MacOS/erafield'
else
  private_dir "$HOME/.local"
  base="$HOME/.local/opt"
  data="${XDG_CONFIG_HOME:-$HOME/.config}"
  leaf='erafield-beta'
  app='erafield'
fi
private_dir "$base"
private_dir "$data"
target="$base/$leaf"
backup="$target.before-__VERSION__"
[[ ! -L "$target" && ! -e "$backup" && ! -L "$backup" ]] || fail 'Preserve and inspect the previous installation.'
if [[ -e "$target" ]]; then
  private_dir "$target"
  [[ -x "$target/$app" && -f "$target/__ASAR__" && ! -L "$target/__ASAR__" ]] || fail 'Unrecognized installation.'
  case "$(hash_file "$target/__ASAR__")" in
    __PREVIOUS__) ;;
    *) fail 'This version cannot be updated in place.' ;;
  esac
fi
stage=$(mktemp -d "$base/.erafield.XXXXXXXX")
trap 'echo "Installation stopped. Inspect $stage" >&2' ERR
tail -n +__START__ "$0" > "$stage/payload.tar.gz"
[[ "$(hash_file "$stage/payload.tar.gz")" == '__PAYLOAD__' ]] || fail 'Damaged installer.'
tar -xzf "$stage/payload.tar.gz" -C "$stage"
[[ -x "$stage/image/$app" && "$(hash_file "$stage/image/__ASAR__")" == '__ARCHIVE__' ]] || fail 'Invalid application.'
if [[ "$(uname -s)" == Darwin ]]; then codesign --verify --deep --strict "$stage/image"; fi
rm "$stage/payload.tar.gz"
private_dir "$data/erafield-connected-alpha-data"
cache="$data/erafield-geography-cache"
marker='{"schema":"erafield-geography-cache/1","purpose":"verified-geography-only"}'
if [[ ! -e "$cache" ]]; then
  private_dir "$cache"
  printf '%s\n' "$marker" > "$cache/.erafield-geography-cache.json"
fi
private_dir "$cache"
[[ "$(cat "$cache/.erafield-geography-cache.json")" == "$marker" ]] || fail 'Unrecognized map cache.'
geo="$cache/__GEO__"
if [[ ! -e "$geo" ]]; then
  geo=$(mktemp -d "$cache/pending-XXXXXXXX")
  parts=$(cd "$(dirname "$0")" && pwd -P)
  __PARTS__
  mv "$geo" "$cache/__GEO__"
  geo="$cache/__GEO__"
fi
private_dir "$geo"
__VERIFY__
if [[ -d "$target" ]]; then mv "$target" "$backup"; fi
rollback() {
  if [[ -d "$target" && ! -d "$stage/image" ]]; then mv "$target" "$stage/image"; fi
  if [[ -d "$backup" && ! -e "$target" ]]; then mv "$backup" "$target"; fi
  fail 'Update failed. The previous installation was preserved.'
}
mv "$stage/image" "$target" || rollback
[[ "$(hash_file "$target/__ASAR__")" == '__ARCHIVE__' ]] || rollback
if [[ "$(uname -s)" == Darwin ]]; then
  open "$target" || rollback
else
  "$target/$app" >/dev/null 2>&1 &
  pid=$!
  sleep 2
  kill -0 "$pid" || rollback
fi
rmdir "$stage"
exit 0
