# Deploys the latest main branch to this Windows bot (paper), in one run.
#
#   powershell -ExecutionPolicy Bypass -File ops\deploy\deploy-local.ps1            asks before changing the scanners
#   powershell -ExecutionPolicy Bypass -File ops\deploy\deploy-local.ps1 -Yes       no questions
#   ... -SkipWilly                                                           code only, scanners untouched
#   ... -Branch NAME                                                         deploy another branch
#
# Steps: stop the "VNEdge Server" task and the server on port 8787, pull the branch (fast-forward only),
# install packages, build the dashboard, put the Willy scanners on paper (decision 367: dry run shown
# first, config backed up), start the task again and wait for the API.
# data\config.json, the database and logs are never committed or overwritten by git.
param([switch]$Yes, [switch]$SkipWilly, [string]$Branch = 'main', [string]$Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path)

$ErrorActionPreference = 'Stop'
$env:Path = 'C:\Program Files\nodejs;C:\Program Files\Git\cmd;' + $env:Path
$TaskName = 'VNEdge Server'
$Port = 8787
Set-Location $Root
New-Item -ItemType Directory -Force (Join-Path $Root 'data\logs') | Out-Null
$log = Join-Path $Root 'data\logs\deploy.log'
function Say([string]$msg) { Write-Host $msg; Add-Content -Path $log -Value ("{0}  {1}" -f (Get-Date -Format o), $msg) -Encoding utf8 }
function Run([string]$what, [scriptblock]$cmd) {
  Say "-- $what"
  # git and npm write progress to stderr; only the exit code decides success
  $ErrorActionPreference = 'Continue'
  $global:LASTEXITCODE = 0
  & $cmd
  if ($LASTEXITCODE -ne 0) { throw "$what failed (exit $LASTEXITCODE)" }
}
function Listening { Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue }

# 0. checks before anything stops
$branch = (git rev-parse --abbrev-ref HEAD 2>$null).Trim()
if ($branch -ne $Branch) { throw "this checkout is on '$branch', not $Branch; switch first (git checkout $Branch)" }
$dirty = git status --porcelain --untracked-files=no
if ($dirty) { throw "uncommitted changes in tracked files; commit or stash them first:`n$dirty" }
Run "fetch $Branch" { git fetch origin $Branch }
$behind = (git rev-list --count "HEAD..origin/$Branch").Trim()
Say "$Branch is $behind commit(s) behind origin"

# 1. stop the server: the task first, or its wrapper restarts the server 15 s later
$task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
if ($task) { Say "-- stopping task '$TaskName'"; Stop-ScheduledTask -TaskName $TaskName }
foreach ($c in @(Listening)) {
  Say ("-- stopping server process {0} on port {1}" -f $c.OwningProcess, $Port)
  Stop-Process -Id $c.OwningProcess -Force -ErrorAction SilentlyContinue
}
$deadline = (Get-Date).AddSeconds(30)
while ((Listening) -and (Get-Date) -lt $deadline) { Start-Sleep -Seconds 1 }
if (Listening) { throw "port $Port is still in use after 30 s; stop that process by hand" }

$started = $false
try {
  # 2. code, packages, dashboard
  Run "pull $Branch" { git pull --ff-only origin $Branch }
  # the service wrapper lives in ops\deploy; older tasks still point at data\run-server.ps1
  $wrapper = Join-Path $Root 'ops\deploy\run-server.ps1'
  if ($task -and ($task.Actions | Where-Object { $_.Arguments -and $_.Arguments -notlike "*$wrapper*" })) {
    Say "-- pointing task '$TaskName' at $wrapper"
    $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$wrapper`""
    try { Set-ScheduledTask -TaskName $TaskName -Action $action | Out-Null }
    catch { Say "could not update the task ($($_.Exception.Message)); run this script once from an administrator PowerShell"; throw }
  }
  # exactly the lock file: npm install could rewrite it and leave the checkout dirty for the next deploy
  Run 'install packages' { npm ci --no-audit --no-fund }
  Run 'build dashboard' { npm run build }

  # 3. scanners (paper only; the script refuses anything else)
  if (-not $SkipWilly) {
    Run 'Willy scanners: dry run' { node --no-warnings=ExperimentalWarning ops\config\enable-willy-all-paper.ts }
    $go = $Yes
    if (-not $go) { $go = (Read-Host 'Apply these scanner changes to data\config.json? (y/n)') -match '^(y|yes)$' }
    if ($go) { Run 'Willy scanners: apply' { node --no-warnings=ExperimentalWarning ops\config\enable-willy-all-paper.ts --apply } }
    else { Say 'scanner changes skipped' }
  }
} finally {
  # 4. start again, whatever happened above
  if ($task) { Say "-- starting task '$TaskName'"; Start-ScheduledTask -TaskName $TaskName }
  else { Say '-- no scheduled task; starting ops\deploy\run-server.ps1 in a new window'; Start-Process powershell -ArgumentList '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $Root 'ops\deploy\run-server.ps1') }
  $deadline = (Get-Date).AddMinutes(3)
  while (-not (Listening) -and (Get-Date) -lt $deadline) { Start-Sleep -Seconds 2 }
  $started = [bool](Listening)
}
if (-not $started) { throw "the server did not come up on port $Port within 3 minutes; see data\logs\service-console.log" }
$status = Invoke-RestMethod "http://127.0.0.1:$Port/api/auth/status" -TimeoutSec 10
Say ("deployed {0}; API up (configured: {1})" -f (git rev-parse --short HEAD).Trim(), $status.configured)
Say "open http://127.0.0.1:$Port/chart ; the scanner warm-up takes a few minutes"
