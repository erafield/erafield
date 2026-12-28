param([Parameter(Mandatory)][ValidateSet('fresh','upgrade')][string]$Mode)
$ErrorActionPreference='Stop'
if ($env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or
    $env:GITHUB_EVENT_NAME -cne 'workflow_dispatch' -or $env:GITHUB_REPOSITORY -cne 'erafield/erafield' -or
    $env:GITHUB_REPOSITORY_ID -ne '1481630439' -or $env:GITHUB_REF -cne 'refs/heads/main' -or
    $env:GITHUB_WORKFLOW_REF -cne 'erafield/erafield/.github/workflows/erafield-stable-release.yml@refs/heads/main' -or
    $env:RUNNER_OS -cne 'Windows' -or [Environment]::OSVersion.Version.Build -ne 20348) {
  throw 'Requires a disposable hosted Windows Server 2022 release job'
}
$dir = Join-Path $env:RUNNER_TEMP 'native-test'
$kit = Join-Path $env:RUNNER_TEMP 'maps'
$config = Get-Content -LiteralPath "$dir\config.json" -Raw | ConvertFrom-Json
$ticket = 'est'+[guid]::NewGuid().ToString('N').Substring(0,10)
$share = "C:\$ticket"
$profilePath = "C:\Users\$ticket"
if ((Test-Path -LiteralPath $share) -or (Test-Path -LiteralPath $profilePath)) {throw 'Expected fresh account'}
$null = New-Item -ItemType Directory -Path $share
foreach ($file in 'standard.ps1','checks.mjs','guest.mjs','launch.mjs') {
  [IO.File]::Copy("$PSScriptRoot\$file","$share\$file",$false)
}
[IO.File]::Copy("$dir\config.json","$share\config.json",$false)
[IO.File]::Copy((Get-Command node.exe).Source,"$share\node.exe",$false)

# Do not open the checkout or the rest of the runner's temp directory to the guest.
# The same read-only kit is used for both tests so map parts only occupy disk once.
if ((Get-Service MpsSvc).Status -ne 'Running') {throw 'Firewall service stopped'}
$profiles = @(Get-NetFirewallProfile -PolicyStore ActiveStore)
if (($profiles.Name | Sort-Object) -join ',' -ne 'Domain,Private,Public') {throw 'Missing firewall profiles'}
$needed = @($profiles | Where-Object Enabled -ne 'True' | ForEach-Object Name)
$rules = @()
try {
  if ($needed.Count) {Set-NetFirewallProfile -Profile $needed -Enabled True}
  $profiles = @(Get-NetFirewallProfile -PolicyStore ActiveStore)
  if ($profiles.Count -ne 3 -or @($profiles | Where-Object {
      $_.Enabled -ne 'True' -or $_.AllowLocalFirewallRules -eq 'False'
    }).Count) {throw 'Local firewall rules disabled'}
  $app = "$profilePath\AppData\Local\Programs\erafield"
  $programs = @("$share\node.exe","$app\erafield.exe","$app\uninstall.exe",
    "$app\resources\erafield-connected-admission\verify-profile-acl.exe")
  foreach ($stage in $config.current,$config.previous) {
    if (!$stage) {continue}
    if ($stage.installer.path -cnotmatch '^erafield-stable-\d+\.\d+\.\d+-setup\.exe$') {throw 'Invalid installer name'}
    $programs += Join-Path $kit $stage.installer.path
  }
  foreach ($program in $programs) {
    $id = "$ticket-$($rules.Count)"
    $null = New-NetFirewallRule -Name $id -DisplayName $id -Direction Outbound -Action Block -Profile Any -Enabled True -Program $program -RemoteAddress @(
      '0.0.0.1-126.255.255.255','128.0.0.0-255.255.255.254','::2-ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff')
    $rules += $id
    $rule = Get-NetFirewallRule -Name $id -PolicyStore ActiveStore
    $filter = $rule | Get-NetFirewallApplicationFilter
    if ($rule.Action -ne 'Block' -or $rule.Enabled -ne 'True' -or $rule.Direction -ne 'Outbound' -or
        $rule.Profile -ne 'Any' -or $filter.Program -ine $program) {throw 'Missing program egress block'}
  }
  $password = ConvertTo-SecureString (([Convert]::ToBase64String([Security.Cryptography.RandomNumberGenerator]::GetBytes(36)))+'-Fq3!') -AsPlainText -Force
  $account = New-LocalUser -Name $ticket -Password $password -AccountExpires (Get-Date).AddHours(1) -Description 'Disposable hosted offline QA'
  try {
    $members = Get-LocalGroupMember -SID 'S-1-5-32-545'
    if (!($members | Where-Object SID -eq $account.SID)) {Add-LocalGroupMember -SID 'S-1-5-32-545' -Member $account}
    $name = "$env:COMPUTERNAME\$ticket"
    foreach ($folder in $share,$kit) {
      icacls.exe $folder /grant ($name+':(OI)(CI)RX') | Out-Null
      if ($LASTEXITCODE) {throw 'Cannot grant guest read access'}
    }
    $cred = [PSCredential]::new($name,$password)
    $arguments = "-NoProfile -NonInteractive -File $share\standard.ps1 $ticket $Mode " + [char]34 + $kit + [char]34
    $p = Start-Process -FilePath "$PSHOME\pwsh.exe" -ArgumentList $arguments -WorkingDirectory $share -LoadUserProfile -Credential $cred -WindowStyle Hidden -PassThru -Wait -RedirectStandardOutput "$dir\$Mode.out" -RedirectStandardError "$dir\$Mode.err"
    if ($p.ExitCode -ne 0) {
      # Report a fixed milestone without forwarding any guest error logs or paths.
      $steps = @('installer-hash','install','installed-image','geography-cache','launch','beta-profile',
        'owned-renderer','campaign-HUD','campaign-save-and-disk-match','saved-after-quit','reopened-in-library')
      $last = 'account'
      foreach ($line in Get-Content -LiteralPath "$dir\$Mode.out" -Tail 150) {
        if ($line -cmatch '^Stable native QA ([a-zA-Z-]+)$' -and $steps -ccontains $Matches[1]) {$last = $Matches[1]}
      }
      throw "Standard user $Mode test failed near $last (exit $($p.ExitCode))"
    }
    [IO.File]::WriteAllText("$dir\$Mode.account",$ticket)
  } finally {
    Remove-LocalUser -SID $account.SID
    $password.Dispose()
  }
} finally {
  foreach ($id in $rules) {Remove-NetFirewallRule -Name $id}
  if ($needed.Count) {Set-NetFirewallProfile -Profile $needed -Enabled False}
}
