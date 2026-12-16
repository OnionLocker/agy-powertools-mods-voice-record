<#
.SYNOPSIS
  Install or update Voice Recorder for Gemini (agy-powertools-mods-voice-record) on Windows.
  Supports both local directory execution and one-line remote execution via `irm ... | iex`.
#>
param(
  [switch]$SkipShortcutPatch,
  [string]$Branch = "main"
)

$ErrorActionPreference = "Stop"
$PluginId = "agy-powertools-mods-voice-record"
$RepoUrl = "https://github.com/OnionLocker/$PluginId"
$TargetDir = Join-Path $env:USERPROFILE ".gemini\config\plugins\$PluginId"

function Ensure-DebugFlagOnShortcut {
  param([string]$LnkPath)
  if (-not (Test-Path $LnkPath)) { return $false }
  try {
    $shell = New-Object -ComObject WScript.Shell
    $sc = $shell.CreateShortcut($LnkPath)
    if ($sc.TargetPath -notmatch 'Antigravity\.exe$') { return $false }
    if ($sc.Arguments -match '--remote-debugging-port') { return $false }
    $sc.Arguments = ($sc.Arguments + " --remote-debugging-port=0").Trim()
    $sc.Save()
    return $true
  } catch {
    return $false
  }
}

$SourceDir = $null
$TempDir = $null

if ($PSScriptRoot -and (Test-Path (Join-Path $PSScriptRoot "plugin.json"))) {
  $SourceDir = $PSScriptRoot
} else {
  $TempDir = Join-Path ([System.IO.Path]::GetTempPath()) "$PluginId-install-$([System.Guid]::NewGuid().ToString('N').Substring(0,8))"
  New-Item -ItemType Directory -Force -Path $TempDir | Out-Null
  $ZipPath = Join-Path $TempDir "repo.zip"
  $ZipUrl = "$RepoUrl/archive/refs/heads/$Branch.zip"
  Write-Host "Downloading $PluginId from $ZipUrl ..." -ForegroundColor Cyan
  Invoke-WebRequest -Uri $ZipUrl -OutFile $ZipPath -UseBasicParsing
  Expand-Archive -Path $ZipPath -DestinationPath $TempDir -Force
  $Extracted = Get-ChildItem -Path $TempDir -Directory | Where-Object { Test-Path (Join-Path $_.FullName "plugin.json") } | Select-Object -First 1
  if (-not $Extracted) {
    throw "Failed to locate plugin.json in downloaded archive."
  }
  $SourceDir = $Extracted.FullName
}

try {
  Write-Host "Installing $PluginId to $TargetDir ..." -ForegroundColor Cyan
  New-Item -ItemType Directory -Force -Path $TargetDir | Out-Null

  $CopyItems = @("plugin.json", "hooks.json", "README.md", "README_EN.md", "LICENSE", "assets", "rules", "scripts", "sidecars")
  foreach ($item in $CopyItems) {
    $srcItem = Join-Path $SourceDir $item
    if (Test-Path $srcItem) {
      Copy-Item -Path $srcItem -Destination $TargetDir -Recurse -Force
    }
  }

  if (-not $SkipShortcutPatch) {
    $shortcuts = @(
      (Join-Path $env:USERPROFILE "Desktop\Antigravity.lnk"),
      (Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\Antigravity.lnk"),
      (Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\Antigravity\Antigravity.lnk")
    )
    $patched = @()
    foreach ($lnk in $shortcuts) {
      if (Ensure-DebugFlagOnShortcut -LnkPath $lnk) {
        $patched += $lnk
      }
    }
    if ($patched.Count -gt 0) {
      Write-Host "Added --remote-debugging-port=0 to Antigravity shortcut(s):" -ForegroundColor Green
      $patched | ForEach-Object { Write-Host "  - $_" }
    }
  }

  Write-Host ""
  Write-Host "Installed $PluginId successfully!" -ForegroundColor Green
  Write-Host "Please restart Antigravity (via shortcut or agy-powertools) for the sidecar to load." -ForegroundColor Yellow
} finally {
  if ($TempDir -and (Test-Path $TempDir)) {
    Remove-Item -Path $TempDir -Recurse -Force -ErrorAction SilentlyContinue
  }
}
