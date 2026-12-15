$ErrorActionPreference = "Stop"
$PluginId = "agy-powertools-mods-voice-record"
$TargetDir = Join-Path $env:USERPROFILE ".gemini\config\plugins\$PluginId"

if (Test-Path $TargetDir) {
  Remove-Item -Path $TargetDir -Recurse -Force
  Write-Host "Removed $TargetDir" -ForegroundColor Green
} else {
  Write-Host "$PluginId is not installed at $TargetDir" -ForegroundColor Yellow
}

Write-Host "Restart Antigravity to complete uninstallation."
