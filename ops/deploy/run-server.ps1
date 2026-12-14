# Keeps the VNEdge server running: started by the "VNEdge Server" scheduled task at logon.
# If the server exits (crash or kill), it is restarted after 15 s. If something already listens on
# port 8787 (for example a server started by hand), it waits instead of starting a second copy.
$ErrorActionPreference = 'Continue'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
New-Item -ItemType Directory -Force (Join-Path $root 'data\logs') | Out-Null
$log = Join-Path $root 'data\logs\service.log'
$env:Path = 'C:\Program Files\nodejs;C:\Program Files\Git\cmd;' + $env:Path
Set-Location $root
function Write-ServiceLog([string]$msg) { Add-Content -Path $log -Value ("{0}  {1}" -f (Get-Date -Format o), $msg) -Encoding utf8 }
Write-ServiceLog 'service wrapper started'
while ($true) {
  $busy = Get-NetTCPConnection -LocalPort 8787 -State Listen -ErrorAction SilentlyContinue
  if ($busy) { Start-Sleep -Seconds 60; continue }
  Write-ServiceLog 'starting server'
  & 'C:\Program Files\nodejs\npm.cmd' start *>> (Join-Path $root 'data\logs\service-console.log')
  Write-ServiceLog ("server exited with code {0}; restarting in 15 s" -f $LASTEXITCODE)
  Start-Sleep -Seconds 15
}
