#!/bin/bash
# Fixed app locations and per-user data. No sudo, shell profiles or recursive removal.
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
  data="$HOME/Library/Application Support"
  leaf='erafield Beta.app'
  app='Contents/MacOS/erafield'
  base="$HOME/Applications"
  shared=/Applications
  # Preserve the installed location. Never replace another user's app or
  # silently fork a second copy when an existing installation is blocked.
  [[ ! -L "$base" && ! -L "$shared" ]] || fail 'Linked Applications folder refused.'
  if [[ -e "$base/$leaf" || -L "$base/$leaf" ]]; then
    [[ ! -e "$shared/$leaf" && ! -L "$shared/$leaf" ]] || fail 'Two copies of erafield Beta found. Keep just one before updating.'
    private_dir "$base"
  elif [[ -d "$shared" && -w "$shared" && -x "$shared" && "$(cd "$shared" && pwd -P)" == "$shared" &&
          "$(stat -f '%u:%g:%Lp' "$shared")" =~ ^0:(0|80):7[57]5$ ]]; then
    base="$shared"
  else
    [[ ! -e "$shared/$leaf" && ! -L "$shared/$leaf" ]] || fail 'Cannot update the copy in /Applications with this account.'
    private_dir "$base"
  fi
else
  private_dir "$HOME/.local"
  base="$HOME/.local/opt"
  data="${XDG_CONFIG_HOME:-$HOME/.config}"
  leaf='erafield-beta'
  app='erafield'
  private_dir "$base"
fi
private_dir "$data"
target="$base/$leaf"
# On macOS keep rollback data inside this run's private staging directory.
# A second bundle in Applications is indexed as another launchable copy.
backup="$target.before-__VERSION__"
if [[ "$(uname -s)" == Darwin ]]; then backup=""; fi
[[ ! -L "$target" && ( -z "$backup" || ( ! -e "$backup" && ! -L "$backup" ) ) ]] || fail 'Preserve and inspect the previous installation.'
if [[ -e "$target" ]]; then
  private_dir "$target"
  [[ -x "$target/$app" && -f "$target/__ASAR__" && ! -L "$target/__ASAR__" ]] || fail 'Unrecognized installation.'
  case "$(hash_file "$target/__ASAR__")" in
    __PREVIOUS__) ;;
    *) fail 'This version cannot be updated in place.' ;;
  esac
fi
cache="$data/erafield-geography-cache"
parts=$(cd "$(dirname "$0")" && pwd -P)
bad_parts=0
manual=0
if [[ ! -t 0 || "${1:-}" == --offline ]]; then manual=1; fi
if [[ ! -e "$cache/__GEO__" ]]; then
  # Inventory the whole set before unpacking. A shared map may appear at two
  # installed paths. Its part is checked once and its final hash at each path.
  check_part() {
    local file="$parts/$1"
    if [[ -L "$file" || ! -f "$file" || ! -r "$file" ]]; then
      if (( manual )); then printf 'Missing or unreadable: %s\n' "$1" >&2; fi
    elif [[ "$(wc -c < "$file")" -ne "$2" ]]; then
      if (( manual )); then printf 'Wrong size: %s (expected %s bytes)\n' "$1" "$2" >&2; fi
    else
      return 0
    fi
    if (( manual )); then printf '  https://github.com/erafield/erafield/releases/download/__TAG__/%s\n' "$1" >&2; fi
    bad_parts=$((bad_parts + 1))
  }
  __PREFLIGHT__
  if (( bad_parts && manual )); then
    printf 'Setup needs %s of __COUNT__ map files. Sign in to GitHub and download the files listed above.\n' "$bad_parts" >&2
    printf 'Keep the original filenames in this folder: %s\n' "$parts" >&2
    printf 'After the downloads finish, run this in Terminal:\n  /bin/bash %q\n' "$parts/$(basename "$0")" >&2
    exit 1
  fi
fi
if [[ "$(uname -s)" == Darwin ]]; then
  printf 'Installing erafield Beta at %s\n' "$target"
  stage=$(mktemp -d "$base/erafield Setup.XXXXXXXX")
else
  stage=$(mktemp -d "$base/.erafield.XXXXXXXX")
fi
trap 'echo "Installation stopped. Inspect $stage" >&2' ERR
tail -n +__START__ "$0" > "$stage/payload.tar.gz"
[[ "$(hash_file "$stage/payload.tar.gz")" == '__PAYLOAD__' ]] || fail 'Damaged installer.'
tar -xzf "$stage/payload.tar.gz" -C "$stage"
[[ -x "$stage/image/$app" && "$(hash_file "$stage/image/__ASAR__")" == '__ARCHIVE__' ]] || fail 'Invalid application.'
if [[ "$(uname -s)" == Darwin ]]; then codesign --verify --deep --strict "$stage/image"; fi
rm "$stage/payload.tar.gz"
private_dir "$data/erafield-connected-alpha-data"
marker='{"schema":"erafield-geography-cache/1","purpose":"verified-geography-only"}'
if [[ ! -e "$cache" ]]; then
  private_dir "$cache"
  printf '%s\n' "$marker" > "$cache/.erafield-geography-cache.json"
fi
private_dir "$cache"
[[ "$(cat "$cache/.erafield-geography-cache.json")" == "$marker" ]] || fail 'Unrecognized map cache.'
geo="$cache/__GEO__"
if [[ ! -e "$geo" ]]; then
  downloads="$cache/setup-__GEO__"
  if (( bad_parts )); then
    printf 'Checking %s missing or incomplete map files for erafield __VERSION__ (up to __MB__ MB).\n' "$bad_parts"
    printf 'Setup uses GitHub only for this installation. Close this window to cancel.\n'
    # Bootstrap only from the verified application image. The heredoc is
    # literal and the launcher never reads or stores GitHub credentials.
    if ! env -i HOME="$HOME" PATH="$PATH" ELECTRON_RUN_AS_NODE=1 \
      "$stage/image/$app" --input-type=module - "$stage/image/__ASAR__" "$cache" "$parts" __VERSION__ __GEO__ <<'ERAFIELD_MAPS'
import {pathToFileURL} from "node:url";
const [archive,cache,parts,version,manifestHash]=process.argv.slice(2);
try{
 const helper=await import(pathToFileURL(archive+"/electron/erafieldSetupMaps.mjs"));
 await helper.installMaps({cache,parts,version,manifestHash});
}catch(error){
 console.error(error.code==="ENOSPC"?"Not enough disk space for the maps.":
  "Could not obtain verified map files. Check your connection and private beta access.");
 process.exitCode=1;
}
ERAFIELD_MAPS
    then
      printf 'Run this installer again to resume. For offline setup, download all matching .part files from:\n  https://github.com/erafield/erafield/releases/tag/__TAG__\n' >&2
      fail "App unchanged. Incomplete setup folder: $stage"
    fi
    private_dir "$downloads"
  fi
  part_path() {
    local file="$parts/$1"
    if (( bad_parts )) && [[ -f "$downloads/$1" ]]; then file="$downloads/$1"; fi
    [[ -f "$file" && ! -L "$file" ]] || return 1
    printf '%s' "$file"
  }
  geo=$(mktemp -d "$cache/pending-XXXXXXXX")
  __PARTS__
  mv "$geo" "$cache/__GEO__"
  if (( bad_parts )); then
    __CLEANUP__
    rmdir "$downloads" 2>/dev/null || true
  fi
  geo="$cache/__GEO__"
fi
private_dir "$geo"
__VERIFY__
if [[ "$(uname -s)" == Darwin ]]; then
  backup="$stage/previous-erafield-__VERSION__.backup"
  [[ ! -e "$backup" && ! -L "$backup" ]] || fail 'Unexpected rollback path.'
fi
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
  # Only retire the verified installation moved by this invocation. Never
  # glob historical backups or delete files if Trash is unavailable.
  if [[ -d "$backup" && ! -L "$backup" ]]; then
    if ! /usr/bin/osascript -l JavaScript - "$backup" <<'ERAFIELD_TRASH'
ObjC.import('Foundation')
function run(argv) {
  const url = $.NSURL.fileURLWithPath(argv[0])
  if (!$.NSFileManager.defaultManager.trashItemAtURLResultingItemURLError(url, null, null)) {
    throw Error('Could not move previous installation to Trash')
  }
}
ERAFIELD_TRASH
    then
      printf 'Installed at %s. Previous version kept for recovery at %s\n' "$target" "$backup" >&2
      exit 0
    fi
  fi
  printf 'Installed at %s\n' "$target"
else
  "$target/$app" >/dev/null 2>&1 &
  pid=$!
  sleep 2
  kill -0 "$pid" || rollback
fi
rmdir "$stage"
exit 0
