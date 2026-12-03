# NusaServer

**NusaServer** adalah web panel *Self-Hosted Mini-VPS & Process Manager* lintas platform yang berjalan di atas **Android tanpa akses root (Termux + `proot-distro` Debian)**, **Linux**, serta **Windows (Windows 10 / 11)** dengan antarmuka **Material Design 3 (MD3) + Modern Glassmorphism**.

## Fitur Utama

- **System Monitor Real-Time (Socket.io 2 detik):** Memantau CPU, RAM, penyimpanan, load average / core, uptime sistem & panel, serta grafik live `Chart.js`. Mendukung telemetri native `/system/bin/top` di Android PRoot maupun telemetri cepat native `os` + `fs.statfsSync` di Windows.
- **Virtual Instances / Mini-VPS Manager (PM2 Engine):** Isolasi folder di `instances/<nama-instance>`, alokasi port otomatis, editor `.env`, starter template (`Node.js Web`, `Node.js Bot`, `Python 3 Web`, `Static Site`, `Telegram Bot MTProto`, `Bash`, dan `PowerShell`), start/stop/restart/auto-restart, serta live log console.
- **Web File Manager:** Jelajahi folder, buat file/folder, editor teks di browser (termasuk `.sh`, `.ps1`, `.bat`, `.cmd`, `.js`, `.py`, `.env`), unggah/unduh file, rename, dan hapus dengan proteksi *path-traversal sandbox* (case-insensitive safe di Windows & symlink-safe di Linux).
- **Web Terminal Interaktif (`xterm.js`):** Terminal bergaya kaca transparan (*frosted glass*):
  - **Android (Termux / Debian proot-distro) & Linux:** PTY bridge (`python3 pty` + fallback `child_process` `/bin/bash`).
  - **Windows 10 / 11:** Native **Windows ConPTY** (`CreatePseudoConsole` via Python bridge) dengan pilihan shell **PowerShell**, **Command Prompt (`cmd`)**, atau **Git Bash** (jika terpasang), plus fallback otomatis `windows-pipe` jika Python belum terpasang.
- **Public Tunneling:** Integrasi `cloudflared` (Quick Tunnel / Token) dan `ngrok` CLI untuk mengekspos layanan lokal ke internet tanpa *port forwarding* router — mendukung instalasi otomatis binary Linux (`arm64`/`arm`/`amd64`) maupun Windows (`cloudflared-windows-amd64.exe` / `386.exe`).
- **Integrasi Telegram Bot Full-Feature (MTProto 2.0 + TL-Schema Layer 225 & HTTP Bot API):**
  - **Engine MTProto 2.0 Native (Pure Node.js):** Implementasi lengkap Diffie-Hellman Auth Key 2048-bit (`RSA_PAD`, AES-256-IGE, MTProto 2.0 KDF, verifikasi `msg_key`), 7 mode transport (`Abridged`, `Intermediate`, `Padded Intermediate`, `Full CRC32`, `Obfuscated2 AES-CTR` + MTProxy, `HTTPS`), migrasi DC1–DC5 & Test DC otomatis, `auth.importBotAuthorization`, sinkronisasi `bad_server_salt` / clock, upload & download file chunked hingga **2 GB**, Peer Database cache, serta **HTTP Bot API / Webhook** bridge.
  - **Complete Official TL-Schema (Layer 225):** Bundel penuh seluruh **783 API methods** & **1.573 constructors** dari `https://core.telegram.org/schema` + MTProto schema dengan **TL-Schema Explorer & Live RPC Console** interaktif dan sinkronisasi live dari `core.telegram.org/schema/json`.
  - **Kontrol Mini-VPS via Telegram & Alerting:** Kontrol instances PM2, telemetri real-time, file manager (`/files`, `/cat`, `/download`), public tunnels, Wake-Lock Android / Windows Keep-Awake, `/exec` shell lintas OS (opsional), `/rpc` langsung dari Telegram, aturan otomasi kustom, alert CPU/RAM/Disk otomatis, serta developer tools (Dialog ID Converter, Entity Parser HTML/MarkdownV2, dan Validator HMAC Mini App `initData`).
- **Keamanan & Optimasi Host:** Autentikasi sesi (`express-session` + SQLite `node:sqlite` + `bcryptjs`), kontrol `termux-wake-lock` + checklist anti-sleep Android + generator skrip `Termux:Boot`, serta **Windows Keep-Awake** (`SetThreadExecutionState`) + generator skrip Windows Task Scheduler.

## Instalasi & Menjalankan

### 1. Android (Termux + `proot-distro` Debian) & Linux

```bash
# 1. Dari Termux (otomatis menyiapkan proot-distro Debian) atau langsung di Debian
bash setup.sh

# Opsional: pasang cloudflared sekalian
bash setup.sh --with-cloudflared

# 2. Jalankan NusaServer
npm start

# Atau jalankan via PM2
npx pm2 start server.js --name nusaserver-panel
```

### 2. Windows 10 / 11

Prasyarat: **Node.js v22.5+** (disarankan Node.js LTS terbaru, sudah menyertakan `node:sqlite`). Python 3 bersifat opsional (direkomendasikan untuk Web Terminal ConPTY penuh; tanpa Python tetap berjalan otomatis dengan mode `windows-pipe`).

```powershell
# 1. Jalankan setup otomatis di PowerShell (atau klik dua kali setup.bat)
powershell -ExecutionPolicy Bypass -File setup.ps1

# Opsional: pasang cloudflared.exe otomatis ke data\bin\cloudflared.exe
powershell -ExecutionPolicy Bypass -File setup.ps1 -WithCloudflared

# 2. Jalankan NusaServer (atau klik dua kali start.bat)
npm start

# Atau jalankan via PM2 di Windows
npx pm2 start server.js --name nusaserver-panel
```

> Catatan: Pengguna Git Bash di Windows juga tetap dapat menjalankan `bash setup.sh`.

## Akses Panel

Buka browser ke `http://localhost:3000`.
Kredensial awal bawaan:
- **Username:** `admin`
- **Password:** `nusaserver123` (segera ubah melalui halaman **Android & Keamanan** / **Sistem & Keamanan**).
