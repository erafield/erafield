param([string]$Ticket,[ValidateSet('fresh','upgrade')][string]$Mode,[string]$Kit,[switch]$Initialized)
$ErrorActionPreference = 'Stop'
if ($Ticket -cnotmatch '^est[0-9a-f]{10}$' -or [Environment]::OSVersion.Version.Build -ne 20348 -or
    [Environment]::UserName -cne $Ticket -or $PSScriptRoot -ine "C:\$Ticket") {throw 'Expected disposable player'}
$who = [Security.Principal.WindowsIdentity]::GetCurrent()
if ([Security.Principal.WindowsPrincipal]::new($who).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw 'Must be a standard account'
}
$homeDir = [Environment]::GetFolderPath('UserProfile')
if ($homeDir -ine "C:\Users\$Ticket") {throw 'Unexpected home'}

# Re-query shell folders in a fresh process with only the guest's environment.
if (!$Initialized) {
  foreach ($item in Get-ChildItem Env:) {
    if ($item.Name -notmatch '^(Path|SystemRoot|windir|SystemDrive|ProgramFiles.*|ProgramData|CommonProgramFiles.*|Public|PATHEXT|ComSpec|OS|PROCESSOR_ARCHITECTURE|ComputerName|PSModulePath|ALLUSERSPROFILE)$') {
      [Environment]::SetEnvironmentVariable($item.Name,$null,'Process')
    }
  }
  $env:USERPROFILE = $env:HOME = $homeDir
  $env:USERNAME = $Ticket
  $env:HOMEDRIVE = 'C:'
  $env:HOMEPATH = "\Users\$Ticket"
  $env:APPDATA = "$homeDir\AppData\Roaming"
  $env:LOCALAPPDATA = "$homeDir\AppData\Local"
  $env:TEMP = $env:TMP = "$env:LOCALAPPDATA\Temp"
  [void][IO.Directory]::CreateDirectory($env:TEMP)
  & "$PSHOME\pwsh.exe" -NoProfile -NonInteractive -File "$PSCommandPath" $Ticket $Mode $Kit -Initialized
  exit $LASTEXITCODE
}
foreach ($folder in 'ApplicationData','LocalApplicationData','DesktopDirectory','Programs') {
  $expected = switch ($folder) {
    'ApplicationData' {$env:APPDATA}
    'LocalApplicationData' {$env:LOCALAPPDATA}
    'DesktopDirectory' {"$homeDir\Desktop"}
    'Programs' {"$env:APPDATA\Microsoft\Windows\Start Menu\Programs"}
  }
  if ([Environment]::GetFolderPath($folder,'DoNotVerify') -ine $expected) {throw "Redirected storage $folder"}
  [void][IO.Directory]::CreateDirectory($expected)
  if ([Environment]::GetFolderPath($folder) -ine $expected) {throw "Unavailable storage $folder"}
}
$env:RUNNER_TEMP = "$homeDir\proof"
$null = New-Item -ItemType Directory -Path $env:RUNNER_TEMP
$env:RUNNER_ENVIRONMENT = 'github-hosted'
$env:GITHUB_REPOSITORY = 'erafield/erafield'
$env:GITHUB_ACTIONS = 'true'
$env:STABLE_ISOLATED = '1'
& "$PSScriptRoot\node.exe" "$PSScriptRoot\guest.mjs" "$PSScriptRoot\config.json" $Kit $Mode
exit $LASTEXITCODE
