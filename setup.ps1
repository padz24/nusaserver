<#
.SYNOPSIS
  NusaServer - Automated Setup Script for Windows (Windows 10 / 11)
.DESCRIPTION
  Memverifikasi Node.js (>= 22.5 untuk node:sqlite), membuat direktori kerja,
  memasang dependensi npm, menyiapkan .env, dan opsional mengunduh cloudflared.exe.
.PARAMETER WithCloudflared
  Unduh cloudflared.exe otomatis ke data\bin\cloudflared.exe.
.PARAMETER SkipNpmInstall
  Lewati proses npm install (berguna jika node_modules sudah terpasang).
#>
[CmdletBinding()]
param(
  [switch]$WithCloudflared,
  [switch]$SkipNpmInstall
)

$ErrorActionPreference = 'Stop'

$AppName = 'NusaServer'
$ProjectDir = Split-Path -Parent $MyInvocation.MyCommand.Path

function Write-Info($msg) { Write-Host "[NusaServer] $msg" -ForegroundColor Cyan }
function Write-Ok($msg)   { Write-Host "[OK] $msg" -ForegroundColor Green }
function Write-Warn($msg) { Write-Host "[WARN] $msg" -ForegroundColor Yellow }
function Write-Err($msg)  { Write-Host "[ERR] $msg" -ForegroundColor Red }

function Test-NodeVersion {
  $nodeCmd = Get-Command node -ErrorAction SilentlyContinue
  if (-not $nodeCmd) {
    Write-Err "Node.js tidak ditemukan di PATH."
    Write-Host "  Pasang Node.js LTS (>= 22.5) melalui winget:" -ForegroundColor Gray
    Write-Host "    winget install OpenJS.NodeJS.LTS" -ForegroundColor White
    Write-Host "  Atau unduh dari https://nodejs.org/" -ForegroundColor Gray
    exit 1
  }

  $rawVer = (& node -v).Trim()
  Write-Ok "Node.js terdeteksi: $rawVer ($($nodeCmd.Source))"

  if ($rawVer -match '^v(\d+)\.(\d+)') {
    $major = [int]$Matches[1]
    $minor = [int]$Matches[2]
    if ($major -lt 22 -or ($major -eq 22 -and $minor -lt 5)) {
      Write-Err "NusaServer membutuhkan Node.js >= v22.5.0 (untuk modul bawaan node:sqlite). Versi saat ini: $rawVer"
      Write-Host "  Perbarui Node.js via: winget upgrade OpenJS.NodeJS.LTS" -ForegroundColor Gray
      exit 1
    }
  }

  $npmCmd = Get-Command npm -ErrorAction SilentlyContinue
  if (-not $npmCmd) {
    Write-Err "npm tidak ditemukan di PATH."
    exit 1
  }
  Write-Ok "npm terdeteksi: v$((& npm -v).Trim())"
}

function Check-OptionalTools {
  $pyFound = $false
  foreach ($pyCandidate in @('python', 'python3', 'py')) {
    $cmd = Get-Command $pyCandidate -ErrorAction SilentlyContinue
    if ($cmd) {
      try {
        $ver = & $cmd.Source --version 2>&1
        if ($LASTEXITCODE -eq 0 -and $ver) {
          Write-Ok "Python terdeteksi ($ver) - Web Terminal akan menggunakan Windows ConPTY native."
          $pyFound = $true
          break
        }
      } catch {}
    }
  }
  if (-not $pyFound) {
    Write-Warn "Python 3 tidak ditemukan. Web Terminal tetap berjalan menggunakan mode windows-pipe (PowerShell/CMD)."
    Write-Host "  Opsional untuk ConPTY penuh: winget install Python.Python.3.12" -ForegroundColor Gray
  }
}

function Install-CloudflaredWindows {
  if (-not $WithCloudflared) {
    return
  }

  $binDir = Join-Path $ProjectDir 'data\bin'
  New-Item -ItemType Directory -Force -Path $binDir | Out-Null
  $dest = Join-Path $binDir 'cloudflared.exe'

  if (Test-Path $dest) {
    Write-Ok "cloudflared.exe sudah tersedia: $dest"
    return
  }

  $existing = Get-Command cloudflared -ErrorAction SilentlyContinue
  if ($existing) {
    Write-Ok "cloudflared sudah tersedia di PATH: $($existing.Source)"
    return
  }

  $arch = $env:PROCESSOR_ARCHITECTURE
  $asset = if ($arch -eq 'x86') { 'cloudflared-windows-386.exe' } else { 'cloudflared-windows-amd64.exe' }
  $url = "https://github.com/cloudflare/cloudflared/releases/latest/download/$asset"

  Write-Info "Mengunduh $asset ke $dest ..."
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  Invoke-WebRequest -Uri $url -OutFile $dest -UseBasicParsing
  Write-Ok "cloudflared.exe berhasil dipasang di $dest"
}

function Setup-App {
  Push-Location $ProjectDir
  try {
    foreach ($dir in @('instances', 'data', 'logs')) {
      New-Item -ItemType Directory -Force -Path (Join-Path $ProjectDir $dir) | Out-Null
    }
    Write-Ok "Direktori kerja (instances, data, logs) siap."

    if (-not $SkipNpmInstall) {
      Write-Info "Memasang dependensi Node.js untuk $AppName..."
      & npm install --no-audit --no-fund
      if ($LASTEXITCODE -ne 0) {
        Write-Err "npm install gagal dengan exit code $LASTEXITCODE."
        exit $LASTEXITCODE
      }
      Write-Ok "Dependensi Node.js berhasil dipasang."
    } else {
      Write-Info "Melewati npm install (-SkipNpmInstall)."
    }

    $envFile = Join-Path $ProjectDir '.env'
    $envExample = Join-Path $ProjectDir '.env.example'
    if (-not (Test-Path $envFile) -and (Test-Path $envExample)) {
      Copy-Item $envExample $envFile
      Write-Ok "File .env dibuat dari .env.example."
    }

    Write-Ok "Instalasi $AppName di Windows selesai!"
    Write-Host ""
    Write-Host "============================================================" -ForegroundColor Cyan
    Write-Host "  NusaServer siap dijalankan di Windows!" -ForegroundColor Green
    Write-Host "  1) Jalankan langsung : npm start  (atau klik dua kali start.bat)"
    Write-Host "  2) Atau via PM2      : npx pm2 start server.js --name nusaserver-panel"
    Write-Host "  3) Akses UI Panel    : http://localhost:3000"
    Write-Host "  4) Anti-Sleep Tip    : Aktifkan Keep-Awake di menu Sistem & Keamanan"
    Write-Host "============================================================" -ForegroundColor Cyan
  } finally {
    Pop-Location
  }
}

Write-Info "Menjalankan setup $AppName di Windows ($($env:PROCESSOR_ARCHITECTURE))..."
Test-NodeVersion
Check-OptionalTools
Install-CloudflaredWindows
Setup-App
