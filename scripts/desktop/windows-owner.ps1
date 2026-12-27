# The hosted administrator can create files owned by its group. The private
# profile requires the user SID. Limit this to the install step's process tree.
$ErrorActionPreference = 'Stop'
if ($env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or $env:RUNNER_OS -cne 'Windows' -or
    $env:GITHUB_REPOSITORY_ID -cne '1481630439' -or $env:GITHUB_REF -cne 'refs/heads/beta' -or
    $env:GITHUB_REPOSITORY -cnotin @('erafield/erafield', 'erafield/erafield-internal') -or $env:GH_TOKEN -or $env:ACTIONS_ID_TOKEN_REQUEST_TOKEN) {
    throw 'Expected a hosted Windows smoke step without release credentials'
}

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Security.Principal;

public static class WindowsSmokeOwner {
    // TOKEN_OWNER contains one pointer to the owner's SID.
    private const int TokenOwner = 4;
    [DllImport("advapi32.dll", SetLastError = true)]
    private static extern bool SetTokenInformation(IntPtr token, int kind, ref IntPtr owner, int size);

    public static void UseCurrentUser() {
        using (var id = WindowsIdentity.GetCurrent(TokenAccessLevels.Query | TokenAccessLevels.AdjustDefault)) {
            if (id.User.Equals(id.Owner)) return;
            var bytes = new byte[id.User.BinaryLength];
            id.User.GetBinaryForm(bytes, 0);
            var pin = GCHandle.Alloc(bytes, GCHandleType.Pinned);
            try {
                var sid = pin.AddrOfPinnedObject();
                if (!SetTokenInformation(id.Token, TokenOwner, ref sid, IntPtr.Size))
                    throw new InvalidOperationException("Cannot set Windows smoke owner: " + Marshal.GetLastWin32Error());
            } finally { pin.Free(); }
        }
    }
}
'@
[WindowsSmokeOwner]::UseCurrentUser()
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
try {
    if (-not $identity.User.Equals($identity.Owner)) { throw 'Windows smoke owner mismatch' }
} finally { $identity.Dispose() }
