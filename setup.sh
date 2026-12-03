#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# NusaServer — Automated Setup Script (Termux + proot-distro Debian)
# ==============================================================================

APP_NAME="NusaServer"
PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WITH_CLOUDFLARED=false

for arg in "$@"; do
  case "$arg" in
    --with-cloudflared)
      WITH_CLOUDFLARED=true
      ;;
  esac
done

log_info()  { printf "\033[1;34m[NusaServer]\033[0m %s\n" "$*"; }
log_ok()    { printf "\033[1;32m[OK]\033[0m %s\n" "$*"; }
log_warn()  { printf "\033[1;33m[WARN]\033[0m %s\n" "$*"; }
log_err()   { printf "\033[1;31m[ERR]\033[0m %s\n" "$*" >&2; }

detect_environment() {
  if [ -n "${TERMUX_VERSION:-}" ] && [ ! -f /etc/debian_version ]; then
    echo "termux"
  elif [ -f /etc/debian_version ] || grep -qi "debian" /etc/os-release 2>/dev/null; then
    echo "debian"
  elif [[ "$(uname -s 2>/dev/null || echo '')" =~ ^(MINGW|MSYS|CYGWIN) ]]; then
    echo "windows"
  else
    echo "linux"
  fi
}

setup_termux_host() {
  log_info "Terdeteksi berjalan di Termux Android (Non-Root)."

  if command -v termux-wake-lock >/dev/null 2>&1; then
    termux-wake-lock || true
    log_ok "termux-wake-lock diaktifkan untuk mencegah proses berhenti saat layar mati."
  else
    log_warn "termux-wake-lock belum tersedia. Jalankan 'pkg install termux-api' atau aktifkan dari notifikasi Termux."
  fi

  log_info "Memperbarui paket Termux & memasang proot-distro..."
  pkg update -y && pkg upgrade -y
  pkg install -y proot-distro curl git

  if ! proot-distro list 2>/dev/null | grep -qE "debian.*installed"; then
    log_info "Menginstal Debian via proot-distro..."
    proot-distro install debian
  else
    log_ok "Distro Debian sudah terpasang di proot-distro."
  fi

  log_info "Masuk ke proot-distro Debian untuk melanjutkan instalasi $APP_NAME..."
  proot-distro login debian --shared-tmp -- bash -lc "cd '$PROJECT_DIR' && bash setup.sh $*"
  exit 0
}

install_debian_packages() {
  log_info "Memasang paket esensial Debian (nodejs, npm, git, curl, procps, python3, build-essential)..."
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -y
  apt-get install -y --no-install-recommends \
    ca-certificates \
    nodejs \
    npm \
    git \
    curl \
    procps \
    python3 \
    build-essential

  log_ok "Paket sistem berhasil dipastikan terpasang."
}

install_cloudflared_optional() {
  if [ "$WITH_CLOUDFLARED" != true ]; then
    return 0
  fi

  if command -v cloudflared >/dev/null 2>&1; then
    log_ok "cloudflared sudah tersedia: $(command -v cloudflared)"
    return 0
  fi

  local kernel_os
  kernel_os="$(uname -s 2>/dev/null || echo '')"
  if [[ "$kernel_os" =~ ^(MINGW|MSYS|CYGWIN) ]]; then
    local win_bin_dir="$PROJECT_DIR/data/bin"
    mkdir -p "$win_bin_dir"
    local win_dest="$win_bin_dir/cloudflared.exe"
    if [ -f "$win_dest" ]; then
      log_ok "cloudflared.exe sudah tersedia: $win_dest"
      return 0
    fi
    local win_url="https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe"
    log_info "Mengunduh cloudflared.exe ke $win_dest..."
    curl -fsSL "$win_url" -o "$win_dest"
    log_ok "cloudflared.exe berhasil dipasang."
    return 0
  fi

  local arch
  arch="$(uname -m)"
  local dl_url=""
  case "$arch" in
    aarch64|arm64)
      dl_url="https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-arm64"
      ;;
    armv7l|armhf)
      dl_url="https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-arm"
      ;;
    x86_64|amd64)
      dl_url="https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64"
      ;;
    *)
      log_warn "Arsitektur $arch belum memiliki binary otomatis cloudflared."
      return 0
      ;;
  esac

  log_info "Mengunduh cloudflared ($arch) ke /usr/local/bin/cloudflared..."
  curl -fsSL "$dl_url" -o /usr/local/bin/cloudflared
  chmod +x /usr/local/bin/cloudflared
  log_ok "cloudflared berhasil dipasang."
}

setup_nusaserver_app() {
  cd "$PROJECT_DIR"
  mkdir -p instances data logs

  if [ ! -f "$PROJECT_DIR/package.json" ]; then
    log_info "Menginisialisasi proyek Node.js (nusaserver)..."
    npm init -y
  fi

  log_info "Memasang dependensi Node.js untuk $APP_NAME..."
  npm install express ejs express-ejs-layouts socket.io systeminformation pm2 express-session bcryptjs multer @xterm/xterm @xterm/addon-fit chart.js --no-audit --no-fund

  if [ ! -f "$PROJECT_DIR/.env" ] && [ -f "$PROJECT_DIR/.env.example" ]; then
    cp "$PROJECT_DIR/.env.example" "$PROJECT_DIR/.env"
    log_ok "File .env dibuat dari .env.example."
  fi

  log_ok "Instalasi $APP_NAME selesai!"
  echo ""
  echo "============================================================"
  echo "  NusaServer siap dijalankan!"
  echo "  1) Jalankan langsung : cd $PROJECT_DIR && npm start"
  echo "  2) Atau via PM2      : npx pm2 start server.js --name nusaserver-panel"
  echo "  3) Akses UI Panel    : http://localhost:3000"
  echo "  4) Android Tip       : Jalankan 'termux-wake-lock' di Termux"
  echo "============================================================"
}

main() {
  local env_type
  env_type="$(detect_environment)"

  if [ "$env_type" = "termux" ]; then
    setup_termux_host "$@"
  fi

  log_info "Menjalankan setup $APP_NAME di lingkungan: $env_type ($(uname -m))"
  if [ "$env_type" = "windows" ]; then
    log_info "Terdeteksi Windows (Git Bash/MSYS). Untuk installer PowerShell native, Anda juga dapat menjalankan: powershell -ExecutionPolicy Bypass -File setup.ps1"
  elif [ "${EUID:-1}" -eq 0 ] && command -v apt-get >/dev/null 2>&1; then
    install_debian_packages
  else
    log_warn "Bukan user root Debian atau apt-get tidak tersedia; melewati instalasi paket apt."
  fi

  install_cloudflared_optional
  setup_nusaserver_app
}

main "$@"
