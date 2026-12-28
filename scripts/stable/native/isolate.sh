#!/bin/bash
# Keep the runner and artifact transfer outside the guest's egress restrictions.
set -euo pipefail
umask 077
[[ "$GITHUB_ACTIONS" == true && "$RUNNER_ENVIRONMENT" == github-hosted && "$GITHUB_EVENT_NAME" == workflow_dispatch ]]
[[ "$GITHUB_REPOSITORY" == erafield/erafield && "$GITHUB_REPOSITORY_ID" == 1481630439 ]]
[[ "$GITHUB_REF" == refs/heads/main && "$GITHUB_WORKFLOW_REF" == erafield/erafield/.github/workflows/erafield-stable-release.yml@refs/heads/main ]]
[[ "$GITHUB_RUN_ID" =~ ^[0-9]+$ && "$(id -u)" != 0 && "$(id -un)" == runner ]]
[[ "$#" == 1 && ( "$1" == fresh || "$1" == upgrade ) ]]
tmp="$(cd "$RUNNER_TEMP" && pwd -P)"
dir="$(mktemp -d "$tmp/native.XXXXXX")"
mkdir "$dir/home"
guest=(/usr/bin/env -i HOME="$dir/home" USER=runner LOGNAME=runner PATH="$PATH" LANG=en_US.UTF-8 SHELL=/bin/bash
  TMPDIR="$dir" RUNNER_TEMP="$tmp" GITHUB_ACTIONS=true GITHUB_REPOSITORY=erafield/erafield
  RUNNER_ENVIRONMENT=github-hosted STABLE_ISOLATED=1)
cmd=(node "$PWD/scripts/stable/native/guest.mjs" "$tmp/native-test/config.json" "$tmp/maps" "$1")

if [[ "$RUNNER_OS" == Linux ]]; then
  exec sudo -n /usr/bin/unshare --net -- /bin/bash -ec '
    /usr/sbin/ip link set lo up
    uid="$1"; gid="$2"; shift 2
    exec /usr/bin/setpriv --reuid "$uid" --regid "$gid" --init-groups "$@"
  ' -- "$(id -u)" "$(id -g)" "${guest[@]}" xvfb-run -a -s '-screen 0 1600x1000x24' "${cmd[@]}"
fi

# Block the macOS guest by its effective group. Preserve Apple's anchor and
# release just our PF activation reference when the test ends.
[[ "$RUNNER_OS" == macOS && "$(id -g)" != 12 && "$(id -Gn)" == *everyone* && "$(id -G)" == *12* ]]
pf(){ sudo -n /sbin/pfctl "$@"; }
anchor="com.apple/stable-$GITHUB_RUN_ID-$1"
pf -sr | grep -F 'anchor "com.apple/*"'
[[ -z "$(pf -a "$anchor" -sr)" ]]
rule='block return out quick on ! lo0 proto { tcp udp } from any to any group 12'
printf '%s\n' "$rule" | pf -a "$anchor" -nf -
ref="$(pf -E 2>&1 | awk '/Token/ {print $NF}')"
[[ "$ref" =~ ^[0-9]+$ ]]
cleanup(){
  pf -a "$anchor" -F rules
  pf -X "$ref"
}
trap cleanup EXIT
printf '%s\n' "$rule" | pf -a "$anchor" -f -
pf -s info 2>&1 | grep 'Status: Enabled'
pf -a "$anchor" -sr | grep 'block'
as_guest(){ sudo -n -u runner -g everyone "${guest[@]}" "$@"; }
[[ "$(as_guest /usr/bin/id -g)" == 12 && "$(as_guest /usr/bin/id -u)" == "$(id -u)" ]]
# Only documentation addresses. Require positive block counters before running setup.
as_guest /usr/bin/python3 - <<'PY'
import socket
for typ in (socket.SOCK_STREAM, socket.SOCK_DGRAM):
    with socket.socket(socket.AF_INET,typ) as s:
        s.settimeout(1)
        try:
            s.connect(('192.0.2.1',9))
            if typ == socket.SOCK_DGRAM:
                s.send(b'x')
        except OSError:
            pass
PY
pf -a "$anchor" -vvs rules | awk '/Packets:/ { for(i=1;i<=NF;i++) if($i=="Packets:"&&$(i+1)+0>0) n++ } END{ print "Blocked test protocols:",n; exit(n<2) }'
as_guest "${cmd[@]}"
