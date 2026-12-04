# NusaServer

<p align="center">
  <strong>Self-Hosted Mini-VPS &amp; Process Manager Panel Lintas Platform</strong><br />
  Android Non-Root (Termux + <code>proot-distro</code> Debian) &bull; Linux &bull; Windows 10 / 11
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Node.js-%3E%3D22.5-339933?style=flat-square&logo=node.js&logoColor=white" alt="Node.js >= 22.5" />
  <img src="https://img.shields.io/badge/Express-5.x-000000?style=flat-square&logo=express&logoColor=white" alt="Express 5" />
  <img src="https://img.shields.io/badge/SQLite-node%3Asqlite%20(WAL)-003B57?style=flat-square&logo=sqlite&logoColor=white" alt="SQLite node:sqlite" />
  <img src="https://img.shields.io/badge/Process%20Manager-PM2%207.x-2B037A?style=flat-square&logo=pm2&logoColor=white" alt="PM2" />
  <img src="https://img.shields.io/badge/Telegram-MTProto%202.0%20Layer%20225-26A5E4?style=flat-square&logo=telegram&logoColor=white" alt="Telegram MTProto 2.0 Layer 225" />
  <img src="https://img.shields.io/badge/UI-Aurora%20Glassmorphism-1856FF?style=flat-square" alt="Aurora Glassmorphism UI" />
  <img src="https://img.shields.io/badge/License-MIT-07CA6B?style=flat-square" alt="MIT License" />
</p>

---

## Daftar Isi

1. [Pengertian & Gambaran Umum](#1-pengertian--gambaran-umum)
2. [Dukungan Lintas Platform](#2-dukungan-lintas-platform)
3. [Arsitektur & Tech Stack](#3-arsitektur--tech-stack)
4. [Fitur Lengkap](#4-fitur-lengkap)
5. [Prasyarat Sistem](#5-prasyarat-sistem)
6. [Panduan Instalasi](#6-panduan-instalasi)
7. [Konfigurasi & Setup Awal](#7-konfigurasi--setup-awal)
8. [Panduan Penggunaan Fitur](#8-panduan-penggunaan-fitur)
9. [Struktur Direktori Proyek](#9-struktur-direktori-proyek)
10. [Skema Database SQLite](#10-skema-database-sqlite)
11. [Referensi API & Socket.IO](#11-referensi-api--socketio)
12. [Pengujian (Testing)](#12-pengujian-testing)
13. [Keamanan & Best Practices](#13-keamanan--best-practices)
14. [Pemecahan Masalah (Troubleshooting)](#14-pemecahan-masalah-troubleshooting)
15. [Dokumentasi Terkait & Lisensi](#15-dokumentasi-terkait--lisensi)

---

## 1. Pengertian & Gambaran Umum

**NusaServer** adalah panel web *Self-Hosted Mini-VPS & Process Manager* lintas platform berbasis **Node.js** yang dirancang untuk mengubah perangkat **Android tanpa akses root (Termux + `proot-distro` Debian)**, server/desktop **Linux**, maupun PC **Windows 10 / 11** menjadi lingkungan hosting aplikasi pribadi yang terisolasi, ringan, dan mudah dikelola.

Dengan antarmuka **Aurora Glassmorphism** (*Aurora Light* & *Aurora Dark* yang responsif dan memenuhi standar aksesibilitas **WCAG 2.2 AA**), NusaServer menyatukan seluruh kebutuhan operasional server mikro ke dalam satu panel terpadu:

- **Manajemen Virtual Instance (Mini-VPS)** berbasis **PM2** dengan isolasi direktori kerja per proyek, alokasi port otomatis, editor `.env`, batas memori, dan starter template siap jalan.
- **Pemantauan Telemetri Real-Time** (CPU, RAM, Disk, Load Average, Uptime, dan grafik live `Chart.js` via Socket.IO setiap 2 detik).
- **Web File Manager** berbasis browser dengan proteksi *sandbox* (anti *path-traversal* & *symlink escape*), editor kode built-in, serta unggah/unduh file.
- **Web Terminal Interaktif (`xterm.js`)** dengan PTY native (`python3 pty` di Linux/Android dan **Windows ConPTY** di Windows) lengkap dengan tombol pintas sentuh untuk layar ponsel.
- **Public Tunneling** (`cloudflared` & `ngrok`) untuk mengekspos layanan lokal ke internet HTTPS tanpa perlu konfigurasi *port forwarding* router atau IP publik statis.
- **Integrasi Telegram Bot Full-Feature** yang mencakup engine **MTProto 2.0 Native (Pure Node.js)** dengan **Official TL-Schema Layer 225** penuh (2.403 definisi), dukungan **HTTP Bot API / Webhook**, kontrol server dari Telegram, transfer file hingga **2 GB**, *server alerting* otomatis, dan *automation rules*.
- **Optimasi Host Anti-Sleep** (`termux-wake-lock` & skrip `Termux:Boot` di Android; **Windows Keep-Awake** `SetThreadExecutionState` & skrip Task Scheduler di Windows).

> **Zero External Database & Offline-Ready Assets:** NusaServer menggunakan modul bawaan **`node:sqlite`** (mode WAL) sehingga tidak memerlukan instalasi MySQL/PostgreSQL/Redis terpisah, serta menyajikan aset vendor (`@xterm/xterm`, `@xterm/addon-fit`, `Chart.js`) secara lokal dari server sendiri.

---

## 2. Dukungan Lintas Platform

NusaServer secara otomatis mendeteksi lingkungan host (`config/platform.js`) dan menyesuaikan telemetri, shell terminal, binary tunneling, serta kontrol anti-sleep:

| Aspek | Android (Termux + `proot-distro` Debian) | Linux (Debian / Ubuntu / Lainnya) | Windows 10 / 11 |
| :--- | :--- | :--- | :--- |
| **Skrip Instalasi** | `bash setup.sh` (otomatis pasang & login `proot-distro` Debian) | `bash setup.sh` | `setup.ps1` / `setup.bat` (atau `bash setup.sh` di Git Bash) |
| **Skrip Jalankan Cepat** | `npm start` / PM2 | `npm start` / PM2 | `start.bat` / `npm start` / PM2 |
| **Telemetri CPU & Disk** | Streaming native `/system/bin/top` + `systeminformation` | `systeminformation` + delta `/proc/stat` | Native `os.cpus()` delta + `fs.statfsSync` (fallback `systeminformation`) |
| **Web Terminal (`xterm.js`)** | `python3` PTY bridge (`/bin/bash`) + fallback `pipe-fallback` | `python3` PTY bridge (`/bin/bash`) + fallback `pipe-fallback` | **Windows ConPTY** (`CreatePseudoConsole` via Python `ctypes`) untuk PowerShell, CMD, Git Bash + fallback `windows-pipe` |
| **Runtime Instance PM2** | `node`, `python`, `bash`, `static`, `powershell` (`pwsh` jika ada) | `node`, `python`, `bash`, `static`, `powershell` (`pwsh` jika ada) | `node`, `python`, `powershell`, `cmd`, `bash` (Git Bash), `static` |
| **Anti-Sleep / Wake-Lock** | `termux-wake-lock` (via `termux-am` socket / `am` direct / binary) | Informasi host Linux | Native Win32 `SetThreadExecutionState` (`ES_CONTINUOUS \| ES_SYSTEM_REQUIRED`) |
| **Autostart Generator** | Skrip `Termux:Boot` (`~/.termux/boot/start-nusaserver.sh`) | PM2 / systemd | PowerShell `Register-ScheduledTask` (Windows Task Scheduler) |
| **Auto-Install `cloudflared`** | `/usr/local/bin/cloudflared` (`arm64` / `arm` / `amd64`) | `/usr/local/bin/cloudflared` (`arm64` / `arm` / `amd64`) | `data\bin\cloudflared.exe` (`amd64` / `386`) |

---

## 3. Arsitektur & Tech Stack

### Diagram Arsitektur

```mermaid
flowchart TB
    Client["Browser Web UI — Aurora Glassmorphism (EJS · Chart.js · xterm.js)"]
    TgUser["Admin / Pengguna Telegram (MTProto 2.0 & HTTP Bot API)"]

    subgraph Core["NusaServer Core (server.js — Node.js >= 22.5)"]
        Express["Express 5 HTTP Server — Auth Session · REST API · EJS Views"]
        SocketIO["Socket.IO Hub — Metrics 2s · Logs 500ms · Terminal · Tunnels · Telegram"]
        Controllers["Controllers & Validation Middleware"]
        Services["Core Services — Instance · PM2 · FileSandbox · Terminal · Monitor · Tunnel · Host"]
        TgEngine["Telegram Engine — MTProto 2.0 Layer 225 · Bot API · Rules · Alerts"]
    end

    subgraph Runtime["Penyimpanan & Runtime Host"]
        SQLite[("SQLite WAL — data/nusaserver.db (11 Tabel)")]
        PM2["PM2 Daemon (nusa-*)"]
        Sandbox["Workspace Terisolasi (instances/)"]
        HostOS["Host OS (Termux PRoot · Linux · Windows ConPTY)"]
        Tunnels["Tunnel Binary (cloudflared · ngrok)"]
    end

    Client <-->|"HTTP + Cookie Session"| Express
    Client <-->|"WebSocket (Authenticated)"| SocketIO
    TgUser <-->|"TCP / Obfuscated2 / HTTPS / Webhook"| TgEngine

    Express --> Controllers
    SocketIO --> Services
    Controllers --> Services
    Controllers --> TgEngine
    Services <--> TgEngine

    Services --> SQLite
    TgEngine --> SQLite
    Services --> PM2
    PM2 --> Sandbox
    Services --> Sandbox
    Services --> HostOS
    Services --> Tunnels
```

### Tech Stack

| Komponen | Teknologi / Paket | Versi | Peran |
| :--- | :--- | :--- | :--- |
| **Runtime** | Node.js + `node:sqlite` | `>= 22.5.0` | Runtime utama & penyimpanan SQLite sinkron bawaan (WAL mode) |
| **Web Framework** | `express` | `^5.3.0` | Routing halaman, REST API, middleware, static vendor serving |
| **Template Engine** | `ejs` + `express-ejs-layouts` | `^7.0.2` / `^2.5.1` | Server-side rendering halaman panel modular |
| **Real-Time** | `socket.io` | `^4.8.4` | Streaming telemetri sistem, live logs instance, terminal PTY, status tunnel & bot |
| **Process Manager** | `pm2` | `^7.1.3` | Orkestrasi daemon proses instance (`nusa-*`), auto-restart, limit memori |
| **Telemetri Sistem** | `systeminformation` + native OS | `^5.33.31` | Pengumpulan metrik CPU, RAM, disk, dan spesifikasi perangkat |
| **Autentikasi & Sesi** | `express-session` + `bcryptjs` | `^1.19.0` / `^3.0.3` | Hashing password & *custom* `SQLiteSessionStore` persisten 7 hari |
| **Upload Handler** | `multer` | `^2.5.0` | Upload multi-file File Manager (50 MB/file) & media Telegram (hingga 2 GB) |
| **Web Terminal** | `@xterm/xterm` + `@xterm/addon-fit` | `^6.0.0` / `^0.11.0` | Emulator terminal interaktif berlatar kaca transparan |
| **Visualisasi Grafik** | `chart.js` | `^4.6.2` | Grafik riwayat CPU & RAM real-time yang sinkron dengan tema aktif |

---

## 4. Fitur Lengkap

### 4.1 Dashboard & System Monitor Real-Time (`/`)
- Pembaruan telemetri otomatis via Socket.IO setiap **2 detik** (`system:metrics`) dengan riwayat **30 titik waktu** untuk grafik live **CPU & RAM** (`Chart.js`).
- Menampilkan persentase CPU, jumlah core, model prosesor, load average, top process (saat menggunakan `/system/bin/top`), penggunaan RAM, kapasitas disk, uptime OS & uptime panel, alamat IP LAN, ringkasan status instance, serta log aktivitas terbaru.
- Secara otomatis memicu pemeriksaan *threshold* **Telegram Server Alerting** setiap siklus telemetri.

### 4.2 Virtual Instances / Mini-VPS Manager (`/instances`, `/instances/:name`)
- Setiap instance berjalan dalam folder terisolasi `instances/<nama-instance>/` dan didaftarkan ke PM2 dengan prefix `nusa-<nama-instance>`.
- **Alokasi Port Otomatis:** Secara otomatis mencari port kosong mulai dari `4000` (dalam rentang userspace non-root `1024–65535`) untuk template web/static, serta mencegah konflik port antar-instance.
- **Konfigurasi Fleksibel:** Ubah nama tampilan, deskripsi, runtime, entry script, argumen CLI, port, batas memori PM2 (`32–4096 MB`, default `256 MB`), auto-restart, dan isi file `.env` khusus per instance langsung dari browser.
- **Live Log Console:** Streaming log `stdout` dan `stderr` (`instances/<nama>/.nusaserver/logs/out.log` & `err.log`) setiap **500 ms** via Socket.IO, lengkap dengan tombol bersihkan log.
- **7 Starter Templates Siap Pakai** & **6 Runtime** (`node`, `python`, `bash`, `powershell`, `cmd`, `static`) termasuk *built-in static web server* (`services/staticRunner.js`) dan *cross-platform shell runner* (`services/shellRunner.js`).

### 4.3 Web File Manager (`/files`)
- Jelajahi isi folder per instance, buat file atau direktori baru, ubah nama (*rename*), hapus, unggah banyak file sekaligus (**maks. 20 file, hingga 50 MB per file**), dan unduh file langsung.
- **Browser Code Editor:** Edit file teks hingga **2 MB** secara langsung (`.js`, `.mjs`, `.cjs`, `.ts`, `.jsx`, `.tsx`, `.json`, `.ejs`, `.html`, `.css`, `.scss`, `.md`, `.txt`, `.log`, `.env`, `.yml`, `.yaml`, `.toml`, `.ini`, `.conf`, `.sh`, `.bash`, `.ps1`, `.bat`, `.cmd`, `.py`, `.sql`, `.xml`, `.svg`, `.csv`, `Dockerfile`, `Makefile`, dll.).
- **Keamanan Sandbox Ketat:** Validasi *canonical path* dengan `fs.realpathSync()` untuk mencegah *path traversal* (`../`), *null-byte injection*, dan *symlink escape* di luar folder instance (termasuk pengecekan *case-insensitive* di Windows). Folder internal `.nusaserver` disembunyikan dan dilindungi dari modifikasi/penghapusan.

### 4.4 Web Terminal Interaktif (`/terminal`)
- Terintegrasi dengan `@xterm/xterm` & `@xterm/addon-fit` dengan tampilan kaca transparan yang otomatis mengikuti tema **Aurora Light** / **Aurora Dark**.
- Dapat dibuka pada **Root Workspace** maupun langsung masuk ke direktori kerja suatu **Instance**.
- **Mode Engine Otomatis:**
  - **Linux / Android PRoot:** `python-pty` (full PTY dengan dukungan resize `TIOCSWINSZ`, warna `xterm-256color`/`truecolor`) dengan fallback otomatis `pipe-fallback`.
  - **Windows 10 / 11:** `windows-conpty` (native Win32 `CreatePseudoConsole` via Python `ctypes` bridge) dengan pemilih shell **PowerShell**, **Command Prompt (`cmd`)**, atau **Git Bash** (jika terpasang), plus fallback otomatis `windows-pipe` jika Python belum terpasang.
- **Tombol Pintas Layar Sentuh:** Dilengkapi tombol cepat `Esc`, `Tab`, `^C`, `^D`, `^L`, panah atas/bawah, `|`, `/`, dan `-` untuk kenyamanan pengguna Android/tablet.

### 4.5 Public Tunneling (`/tunnels`)
- Mendukung dua penyedia tunnel populer:
  - **`cloudflared` (Cloudflare Tunnel):** Mode **Quick Tunnel** (tanpa akun, menghasilkan URL HTTPS `*.trycloudflare.com` secara instan) dan mode **Named / Token Tunnel** (terhubung ke domain kustom Cloudflare Zero Trust).
  - **`ngrok`:** HTTP tunnel dengan dukungan opsional `--authtoken`.
- **Instalasi 1-Klik `cloudflared`:** Panel dapat mengunduh binary resmi terbaru sesuai OS & arsitektur secara otomatis (`linux-arm64`, `linux-arm`, `linux-amd64`, `windows-amd64.exe`, `windows-386.exe`).
- Menangkap URL publik secara otomatis dari output proses, menayangkannya secara live via Socket.IO (`tunnel:update`), dan mengirimkan notifikasi ke Telegram bila fitur alert diaktifkan.

### 4.6 Integrasi Telegram Bot Full-Feature (`/telegram`)
Workspace Telegram dibagi menjadi **5 tab terpadu** (*Bot & Koneksi*, *Studio & Admin*, *TL-Schema & RPC*, *Updates, Peers & Rules*, serta *Alerts & Tools*):

1. **Multi-Bot Engine (MTProto 2.0 Native + HTTP Bot API):**
   - Implementasi **MTProto 2.0 murni Node.js** tanpa library pihak ketiga: pertukaran Auth Key Diffie-Hellman 2048-bit (`RSA_PAD`), enkripsi AES-256-IGE, KDF MTProto 2.0 + verifikasi `msg_key`, sinkronisasi `bad_server_salt` & offset waktu, `auth.importBotAuthorization`, migrasi otomatis antar **DC1–DC5** (Production) & **Test DC1–DC3**, serta penyimpanan sesi & Peer Cache di SQLite.
   - **7 Mode Transport MTProto:** `abridged`, `intermediate`, `padded_intermediate`, `full`, `obfuscated_intermediate` (AES-256-CTR + dukungan MTProxy secret), `obfuscated_padded`, dan `https`.
   - **HTTP Bot API Bridge:** Mendukung mode *Long Polling* maupun **Webhook** (`/api/telegram/webhook/:id` dengan verifikasi header `X-Telegram-Bot-Api-Secret-Token`) serta kustomisasi `api_base_url` (mendukung Local Bot API Server).
   - **Transfer File Chunked hingga 2 GB:** Mendukung `upload.saveFilePart` / `upload.saveBigFilePart` dan pengunduhan file instance langsung ke chat Telegram.
2. **Official TL-Schema Layer 225 & Live RPC Console:**
   - Dibundel penuh dengan **783 API methods**, **1.573 API constructors**, **10 MTProto methods**, dan **37 MTProto constructors** (**total 2.403 definisi** dalam **26 namespace**).
   - Pencarian skema interaktif, generator parameter JSON otomatis, **Live RPC Console** untuk memanggil method TL apa pun langsung dari browser, dan tombol **Sinkronisasi Live** dari `https://core.telegram.org/schema/json`.
3. **Studio & Admin Telegram:**
   - Kirim pesan (HTML / MarkdownV2 / plain), unggah media hingga 2 GB, elemen interaktif (Poll, Checklist, Invoice, Reaksi, Typing/AI Draft), manajemen perintah bot (`setMyCommands`), profil bot, administrasi grup/channel/forum, fitur Telegram Stars, serta manajemen Webhook.
4. **Kontrol Mini-VPS via Telegram & Automation Rules:**
   - Kendalikan seluruh NusaServer dari chat Telegram menggunakan menu tombol interaktif, perintah slash (`/status`, `/instances`, `/logs`, `/tunnels`, `/files`, `/cat`, `/download`, `/wakelock`, `/exec`, `/rpc`, dll.), dan *Inline Query*.
   - **Automation Rules Engine** berbasis trigger (`command`, `keyword`, `regex`, `callback`, `join_request`) dan aksi (`reply_text`, `reply_keyboard`, `approve_join`, `forward_webhook`, `run_rpc`).
5. **Server Alerting & Developer Tools:**
   - Notifikasi otomatis ke chat admin saat CPU (`85%`), RAM (`85%`), atau Disk (`90%`) melewati ambang batas (dengan cooldown default `300` detik), saat instance crash/berhenti mendadak, saat URL Public Tunnel aktif, dan saat terjadi kegagalan login panel.
   - Utilitas developer bawaan: **Dialog ID Converter** (Bot API ↔ MTProto), **Entity Parser** (HTML/MarkdownV2), dan **Validator HMAC Telegram Mini App (`initData`) / Login Widget**.

### 4.7 Host Optimization, Anti-Sleep & Keamanan (`/system`)
- **Android Host:** Tombol aktifkan/lepaskan `termux-wake-lock` (menggunakan jalur cepat `termux-am` Unix socket ~100 ms, fallback `am` langsung, atau wrapper binary), checklist optimasi baterai Android, dan generator skrip `Termux:Boot`.
- **Windows Host:** Tombol aktifkan/lepaskan **Windows Keep-Awake** berbasis Win32 `SetThreadExecutionState`, checklist pengaturan *Power & Sleep* serta *Windows Defender Firewall*, dan generator skrip PowerShell **Task Scheduler**.
- **Manajemen Akun & Audit Log:** Pengubahan username dan password admin (`bcryptjs`) serta tabel riwayat aktivitas panel (*audit trail*).

### 4.8 Antarmuka Aurora Glassmorphism
- Dua mode tema bawaan: **Aurora Light** (default) dan **Aurora Dark** (`[data-theme="slate"]`) yang tersimpan di `localStorage` (`nusaserver_theme`) dan langsung menyinkronkan warna grafik `Chart.js` serta tema ANSI `xterm.js`.
- Dibangun di atas hierarki **5 lapisan kaca mengambang**, kontras teks teruji **WCAG 2.2 AA** di atas latar gradien cerah, fallback otomatis saat browser tidak mendukung `backdrop-filter`, serta dukungan `prefers-reduced-motion`. Lihat detail lengkap di [docs/glassmorphism-design-system.md](docs/glassmorphism-design-system.md).

---

## 5. Prasyarat Sistem

### Prasyarat Wajib (Semua Platform)
- **Node.js `>= v22.5.0`** (disarankan Node.js LTS terbaru) — **wajib** karena NusaServer menggunakan modul standar bawaan **`node:sqlite`**.
- **npm** (terpasang bersama Node.js).
- **Git** (untuk mengunduh/memperbarui repositori).

### Prasyarat Opsional (Direkomendasikan)
- **Python 3** — sangat disarankan agar Web Terminal berjalan dengan PTY penuh (`python3 pty` di Linux/Android dan **Windows ConPTY** di Windows). Tanpa Python 3, Web Terminal tetap berfungsi menggunakan mode fallback (`pipe-fallback` / `windows-pipe`).
- **`cloudflared` atau `ngrok`** — diperlukan hanya jika ingin menggunakan fitur **Public Tunnels** (khusus `cloudflared` dapat dipasang otomatis 1-klik lewat skrip setup atau panel web).

### Prasyarat Khusus Platform
- **Android (Non-Root):** Aplikasi **Termux** terbaru dari [F-Droid](https://f-droid.org/packages/com.termux/) atau GitHub Releases (hindari versi lawas Play Store). Disarankan pula memasang **Termux:API** dan **Termux:Boot** dari sumber yang sama.
- **Windows:** Windows 10 (build 1809+) atau Windows 11, PowerShell 5.1+ / PowerShell 7 (`pwsh`). Opsional: [Git for Windows](https://git-scm.com/download/win) jika ingin menggunakan **Git Bash** di Web Terminal atau menjalankan instance runtime `bash`.

---

## 6. Panduan Instalasi

### Langkah 0: Clone Repositori

```bash
git clone https://github.com/padz24/nusaserver.git
cd nusaserver
```

---

### Opsi A: Instalasi di Android (Termux + `proot-distro` Debian) — Non-Root

Buka aplikasi **Termux**, clone repositori, lalu jalankan `setup.sh`:

```bash
# 1. Pasang git jika belum ada di Termux
pkg update -y && pkg install -y git

# 2. Clone repositori NusaServer
git clone https://github.com/padz24/nusaserver.git
cd nusaserver

# 3. Jalankan skrip setup otomatis
bash setup.sh

# Opsional: pasang cloudflared sekaligus saat setup
bash setup.sh --with-cloudflared
```

**Apa yang dilakukan `setup.sh` secara otomatis di Android?**
1. Mendeteksi lingkungan Termux Android (Non-Root) dan mengaktifkan `termux-wake-lock` bila tersedia.
2. Memperbarui paket Termux (`pkg update && pkg upgrade`) serta memasang `proot-distro`, `curl`, dan `git`.
3. Memasang distro **Debian** via `proot-distro install debian` (jika belum terpasang).
4. Masuk otomatis ke `proot-distro login debian --shared-tmp`, lalu memasang paket esensial Debian (`ca-certificates`, `nodejs`, `npm`, `git`, `curl`, `procps`, `python3`, `build-essential`).
5. (Jika `--with-cloudflared` diberikan) Mengunduh binary `cloudflared` sesuai arsitektur perangkat (`arm64`/`arm`/`amd64`) ke `/usr/local/bin/cloudflared`.
6. Membuat direktori kerja (`instances/`, `data/`, `logs/`), memasang seluruh dependensi Node.js (`npm install`), dan membuat file `.env` dari `.env.example`.

> **Penting — Verifikasi Versi Node.js di Debian:**
> Pastikan versi Node.js di dalam Debian minimal **`v22.5.0`** dengan menjalankan `node -v`. Jika repositori `apt` bawaan Debian Anda menyediakan versi lebih lama (mis. Node 18/20), perbarui Node.js ke versi 22 LTS di dalam `proot-distro` Debian:
> ```bash
> curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
> apt-get install -y nodejs
> node -v
> ```

---

### Opsi B: Instalasi di Linux (Debian / Ubuntu / Distro Lainnya)

#### Menggunakan Skrip Otomatis
```bash
# Instalasi standar
bash setup.sh

# Atau sertakan instalasi cloudflared otomatis ke /usr/local/bin/cloudflared
bash setup.sh --with-cloudflared
```

#### Instalasi Manual (Distro Non-Debian / Non-Root)
```bash
# Pastikan Node.js >= v22.5.0
node -v

# Buat direktori kerja & pasang dependensi
mkdir -p instances data logs
npm install --no-audit --no-fund

# Salin template environment
cp .env.example .env
```

---

### Opsi C: Instalasi di Windows 10 / 11

Pastikan **Node.js `>= v22.5.0`** sudah terpasang (dapat dipasang cepat via `winget install OpenJS.NodeJS.LTS` atau dari [nodejs.org](https://nodejs.org/)). Opsional, pasang Python 3 untuk Web Terminal **Windows ConPTY** penuh (`winget install Python.Python.3.12`).

#### 1. Menggunakan PowerShell (Direkomendasikan)
```powershell
# Setup standar (verifikasi Node >= 22.5, buat folder kerja, npm install, salin .env)
powershell -ExecutionPolicy Bypass -File setup.ps1

# Opsional: unduh cloudflared.exe otomatis ke data\bin\cloudflared.exe
powershell -ExecutionPolicy Bypass -File setup.ps1 -WithCloudflared

# Opsional: lewati npm install jika node_modules sudah terpasang
powershell -ExecutionPolicy Bypass -File setup.ps1 -SkipNpmInstall
```

#### 2. Menggunakan Klik Dua Kali (`.bat`)
- Klik dua kali **`setup.bat`** untuk menjalankan `setup.ps1` secara otomatis.
- Klik dua kali **`start.bat`** untuk langsung menjalankan NusaServer (otomatis memanggil `setup.bat` terlebih dahulu bila `node_modules` belum ada).

#### 3. Menggunakan Git Bash di Windows
Pengguna Git Bash / MSYS2 di Windows juga tetap dapat menjalankan:
```bash
bash setup.sh
# atau dengan cloudflared.exe ke data/bin/cloudflared.exe
bash setup.sh --with-cloudflared
```

---

## 7. Konfigurasi & Setup Awal

### 7.1 Konfigurasi File `.env`

Setelah proses setup, file `.env` dibuat dari `.env.example`. Edit file `.env` sesuai kebutuhan sebelum menjalankan server di lingkungan produksi:

```env
PORT=3000
HOST=0.0.0.0
SESSION_SECRET=change-this-nusaserver-session-secret
NUSASERVER_DEFAULT_USER=admin
NUSASERVER_DEFAULT_PASS=nusaserver123
NODE_ENV=production
```

| Variabel | Default | Keterangan |
| :--- | :--- | :--- |
| `PORT` | `3000` | Port HTTP tempat panel web NusaServer berjalan (hindari port `< 1024` pada lingkungan non-root). |
| `HOST` | `0.0.0.0` | Alamat bind server. Gunakan `0.0.0.0` agar dapat diakses dari jaringan LAN, atau `127.0.0.1` untuk akses lokal/tunnel saja. |
| `SESSION_SECRET` | *(auto-generated 64-char hex)* | Kunci penandatanganan cookie sesi (`nusaserver.sid`). Jika dibiarkan nilai default placeholder, NusaServer otomatis membuat kunci acak 32-byte dan menyimpannya ke tabel `settings` di SQLite. Untuk keamanan maksimal, isi dengan string acak panjang Anda sendiri. |
| `NUSASERVER_DEFAULT_USER` | `admin` | Username admin awal yang di-seed saat database pertama kali dibuat (hanya berlaku jika tabel `users` masih kosong). |
| `NUSASERVER_DEFAULT_PASS` | `nusaserver123` | Password admin awal yang di-seed saat database pertama kali dibuat (langsung ditandai `must_change_password = 1`). |
| `NODE_ENV` | `production` | Mode lingkungan aplikasi Node.js. |

> **Catatan:** File `.env` di-load otomatis oleh `config/env.js` saat startup tanpa menimpa environment variable yang sudah ditetapkan di shell/OS.

---

### 7.2 Menjalankan NusaServer

#### Jalankan Langsung (Foreground)
```bash
npm start
```

#### Mode Pengembangan (Auto-Reload saat File Berubah)
```bash
npm run dev
```

#### Jalankan di Background dengan PM2 (Direkomendasikan untuk 24/7)
```bash
# Mulai panel NusaServer via PM2
npx pm2 start server.js --name nusaserver-panel

# Cek status & resource
npx pm2 status

# Lihat log panel secara real-time
npx pm2 logs nusaserver-panel

# Restart atau hentikan panel
npx pm2 restart nusaserver-panel
npx pm2 stop nusaserver-panel
```

#### Menjalankan dari Termux Host (Masuk Otomatis ke Debian PRoot)
```bash
termux-wake-lock
proot-distro login debian --shared-tmp -- bash -lc "cd '/root/nusaserver' && npm start"
```
*(Sesuaikan `/root/nusaserver` dengan lokasi folder proyek Anda di dalam Debian.)*

---

### 7.3 Akses Panel & Pengamanan Login Pertama

1. Buka browser dan kunjungi:
   - Lokal: `http://localhost:3000`
   - Jaringan LAN (Wi-Fi yang sama): `http://<IP-PERANGKAT>:3000`
2. Masuk menggunakan kredensial default (atau nilai yang Anda atur di `.env`):
   - **Username:** `admin`
   - **Password:** `nusaserver123`
3. **Segera ubah password bawaan** melalui menu **Android & Keamanan** (Linux/Android) atau **Sistem & Keamanan** (Windows) pada `/system` → kartu **Keamanan Akun Panel** (username 3–32 karakter, password minimal 6 karakter).

---

### 7.4 Setup Anti-Sleep & Autostart

#### Android (Termux + `Termux:Boot`)
Agar Android tidak membekukan proses Debian/PM2 saat layar mati:
1. Aktifkan **Wake-Lock** dari menu **Android & Keamanan** di panel, atau jalankan `termux-wake-lock` di sesi Termux.
2. Buka **Pengaturan Android → Aplikasi → Termux → Baterai → Tidak dibatasi (*Unrestricted / Don't optimize*)**. Lakukan hal sama untuk **Termux:Boot**.
3. Kunci aplikasi Termux di layar *Recent Apps* agar tidak ditutup oleh RAM killer OEM.
4. Untuk autostart otomatis saat HP menyala, simpan skrip dari panel ke `~/.termux/boot/start-nusaserver.sh` (di Termux host) lalu beri izin eksekusi:
   ```bash
   mkdir -p ~/.termux/boot
   chmod +x ~/.termux/boot/start-nusaserver.sh
   ```
   Contoh isi skrip (otomatis dibuat sesuai direktori & port Anda di halaman `/system`):
   ```sh
   #!/data/data/com.termux/files/usr/bin/sh
   termux-wake-lock
   proot-distro login debian -- bash -lc "cd '/path/ke/nusaserver' && PORT=3000 npx pm2 start server.js --name nusaserver-panel || npm start"
   ```

#### Windows 10 / 11 (Keep-Awake & Task Scheduler)
1. Buka menu **Sistem & Keamanan** (`/system`) dan klik **Aktifkan** pada **Kontrol Keep-Awake Windows** (memanggil Win32 `SetThreadExecutionState`).
2. Opsional, nonaktifkan standby otomatis saat terhubung daya listrik melalui PowerShell/CMD:
   ```powershell
   powercfg /change standby-timeout-ac 0
   ```
3. Jika ingin mengakses panel dari perangkat lain di LAN, izinkan port `3000` pada *Windows Defender Firewall*.
4. Untuk autostart saat login Windows, salin dan jalankan skrip PowerShell `Register-ScheduledTask` yang tersedia di halaman `/system`:
   ```powershell
   $action = New-ScheduledTaskAction -Execute "cmd.exe" -Argument '/c cd /d "C:\path\ke\nusaserver" && set PORT=3000 && npx pm2 start server.js --name nusaserver-panel || npm start'
   $trigger = New-ScheduledTaskTrigger -AtLogOn
   Register-ScheduledTask -TaskName "NusaServerPanel" -Action $action -Trigger $trigger -Description "Auto-start NusaServer Mini-VPS Panel" -Force
   ```

---

## 8. Panduan Penggunaan Fitur

### 8.1 Membuat & Mengelola Virtual Instance (Mini-VPS)

Buka menu **Instances** (`/instances`) lalu klik **Buat Instance**. Pilih salah satu dari **7 Starter Templates** bawaan:

| Key Template | Nama Tampilan | Runtime | Entry Script | Auto Port? | Kegunaan |
| :--- | :--- | :--- | :--- | :---: | :--- |
| `node-web` | Node.js Web Server (HTTP API) | `node` | `index.js` | Ya (`4000+`) | Server HTTP + endpoint `/health` siap pakai |
| `node-bot` | Node.js Worker / Bot Service | `node` | `bot.js` | Tidak | Background worker / bot dengan heartbeat |
| `python-web` | Python 3 Web Server | `python` | `app.py` | Ya (`4000+`) | Server HTTP JSON berbasis Python `http.server` |
| `static-site` | Static Web Hosting (HTML/CSS/JS) | `static` | `index.html` | Ya (`4000+`) | Hosting situs statis via `services/staticRunner.js` |
| `telegram-bot-mtproto` | Telegram Bot (MTProto 2.0 Layer 225 SDK) | `node` | `bot.js` | Tidak | Bot Telegram mandiri menggunakan SDK MTProto NusaServer |
| `bash-service` | Bash Script / Shell Service | `bash` | `start.sh` | Tidak | Layanan skrip Bash berkala/daemon |
| `powershell-service` | PowerShell Script Service (Windows / pwsh) | `powershell` | `start.ps1` | Tidak | Layanan skrip PowerShell via `services/shellRunner.js` |

**Runtime tambahan:** Selain 5 runtime pada template di atas, PM2 runtime resolver (`services/pm2Service.js`) juga mendukung runtime **`cmd`** (menjalankan `.bat`/`.cmd` di Windows via `services/shellRunner.js`).

> **Tip Template `telegram-bot-mtproto`:** Setelah membuat instance dengan template ini, isi variabel berikut di tab `.env` halaman detail instance:
> ```env
> TELEGRAM_API_ID=12345678
> TELEGRAM_API_HASH=your_api_hash_here
> TELEGRAM_BOT_TOKEN=123456:ABC-DEF...
> TELEGRAM_DC_ID=2
> ```

---

### 8.2 Mengekspos Layanan dengan Public Tunnels

1. Buka menu **Public Tunnels** (`/tunnels`).
2. Jika `cloudflared` belum terpasang, klik tombol **Pasang cloudflared** (atau jalankan setup dengan `--with-cloudflared` / `-WithCloudflared`).
3. Klik **Buat Tunnel** dan tentukan:
   - **Nama Tunnel** (slug 2–40 karakter, mis. `web-utama`)
   - **Provider:** `cloudflared` atau `ngrok`
   - **Mode:**
     - `quick` — Cloudflare Quick Tunnel (tanpa akun/token, otomatis menghasilkan URL `https://xxxx.trycloudflare.com`) atau `ngrok` HTTP.
     - `token` — Cloudflare Named Tunnel (masukkan Token dari Cloudflare Zero Trust Dashboard) atau `ngrok` dengan `--authtoken`.
   - **Local Port:** Port aplikasi lokal yang ingin diekspos (mis. `4000` untuk instance atau `3000` untuk panel).
4. Klik **Start** — URL HTTPS publik akan otomatis muncul di kartu tunnel secara real-time.

---

### 8.3 Setup & Kendali Server via Telegram Bot

#### Langkah Penyiapan Bot
1. Buat bot baru di Telegram melalui **[@BotFather](https://t.me/BotFather)** untuk memperoleh **Bot Token** (`123456789:AAH...`).
2. *(Khusus mode **MTProto 2.0 Native**)* Dapatkan **`API ID`** dan **`API Hash`** dari [my.telegram.org](https://my.telegram.org/) → *API development tools*. *(Jika hanya ingin menggunakan mode **HTTP Bot API**, cukup gunakan Bot Token saja.)*
3. Buka menu **Telegram Bot** (`/telegram`) → tab **Bot & Koneksi** → tambahkan bot baru:
   - Pilih protokol: **MTProto 2.0 Native** (rekomendasi untuk file hingga 2 GB, RPC Layer 225, koneksi persisten) atau **HTTP Bot API**.
   - Untuk MTProto, pilih Data Center (**DC1–DC5**, default `DC2`, akan otomatis migrasi jika akun berada di DC lain) dan **Transport Mode** (`intermediate` default, `obfuscated_intermediate` atau `https` bila jaringan membatasi TCP biasa).
   - Aktifkan **Auto-Start** jika ingin bot menyala otomatis saat NusaServer dijalankan.
4. Klik **Start** pada kartu bot, lalu kirim pesan `/whoami` ke bot Anda dari Telegram untuk melihat **Chat ID / User ID** Anda.
5. Masukkan ID tersebut ke kolom **Allowed Chat IDs** pada konfigurasi bot (pisahkan dengan koma atau spasi jika lebih dari satu admin) agar Anda terotorisasi mengendalikan panel.

#### Daftar Perintah Bot Kontrol NusaServer

| Perintah | Deskripsi |
| :--- | :--- |
| `/start`, `/menu` | Membuka dashboard kontrol interaktif dengan tombol inline |
| `/status` *(alias: `/metrics`, `/monitor`)* | Menampilkan telemetri live CPU, RAM, Disk, Instances, Uptime & Top Process |
| `/instances` | Daftar seluruh Mini-VPS beserta tombol detail, start, restart, stop |
| `/start_instance <nama>` | Menjalankan instance tertentu |
| `/stop_instance <nama>` | Menghentikan instance tertentu |
| `/restart_instance <nama>` | Melakukan restart instance tertentu |
| `/logs <nama> [baris]` | Menampilkan log `stdout`/`stderr` terbaru (5–80 baris, default 25) |
| `/tunnels` | Menampilkan daftar Public Tunnels & tombol Start/Stop |
| `/tunnel_start <id>` / `/tunnel_stop <id>` | Memulai atau menghentikan tunnel berdasarkan ID |
| `/files <instance> [subpath]` | Menjelajahi file dalam direktori sandbox instance |
| `/cat <instance> <path>` | Membaca isi file teks langsung di chat Telegram |
| `/download <instance> <path>` | Mengunduh file instance langsung ke Telegram (hingga **2 GB** di MTProto) |
| `/wakelock [on\|off]` | Mengaktifkan/melepaskan Android Termux Wake-Lock atau Windows Keep-Awake |
| `/android` | Menampilkan status lingkungan host, PRoot/Windows, dan checklist daya |
| `/activity` | Menampilkan 12 log audit aktivitas panel terbaru |
| `/rpc <method> [json_params]` | Mengeksekusi method TL-Schema Layer 225 langsung (khusus mode MTProto 2.0) |
| `/exec <perintah>` *(alias: `/shell`)* | Menjalankan perintah shell host (nonaktif secara default — harus diaktifkan manual di pengaturan bot) |
| `/whoami` *(alias: `/id`)* | Menampilkan Telegram Chat ID, User ID, dan status otorisasi admin Anda |
| `/help` | Menampilkan panduan singkat seluruh perintah bot |

> **Inline Query:** Jika mode inline diaktifkan di `@BotFather`, admin yang terotorisasi juga dapat mengetik `@NamaBotAnda` di chat mana pun untuk membagikan ringkasan status server, daftar instance, atau URL tunnel publik aktif.

#### Konfigurasi Server Alerting & Automation Rules
- **Alerts (tab *Alerts & Tools*):** Aktifkan notifikasi, pilih Bot pengirim, masukkan Target Chat IDs, atur ambang batas CPU (default `85%`), RAM (default `85%`), Disk (default `90%`), cooldown (default `300` detik), serta toggle notifikasi *Instance Crash*, *Tunnel URL*, dan *Login Failure*.
- **Automation Rules (tab *Updates, Peers & Rules*):** Buat aturan otomatis berdasarkan trigger `command`, `keyword`, `regex`, `callback`, atau `join_request` dengan aksi `reply_text`, `reply_keyboard`, `approve_join`, `forward_webhook`, atau `run_rpc`.

---

## 9. Struktur Direktori Proyek

```text
nusaserver/
├── server.js                      # Entry point Express 5 + Socket.IO + lifecycle shutdown
├── package.json                   # Metadata proyek, dependensi & npm scripts
├── .env.example                   # Template variabel lingkungan
├── setup.sh                       # Installer otomatis Android (Termux+Debian PRoot), Linux & Git Bash
├── setup.ps1                      # Installer otomatis native Windows (PowerShell)
├── setup.bat                      # Wrapper klik dua kali untuk setup.ps1
├── start.bat                      # Launcher cepat Windows (otomatis setup jika perlu)
├── AGENT.md                       # Referensi karakteristik desain Glassmorphism
│
├── config/
│   ├── env.js                     # Loader .env & konstanta path (ROOT, DATA, INSTANCES, LOGS)
│   ├── database.js                # Inisialisasi SQLite (node:sqlite WAL) & helper DB/audit/settings
│   ├── auth.js                    # SQLiteSessionStore, bcryptjs auth & manajemen kredensial
│   └── platform.js                # Deteksi lintas OS (Windows/Linux/PRoot/Android) & resolver binary
│
├── middleware/
│   ├── authMiddleware.js          # Proteksi route HTTP & autentikasi handshake Socket.IO
│   └── validateMiddleware.js      # Sanitasi nama instance/slug, validasi port 1024-65535, asyncHandler
│
├── routes/                        # Definisi rute halaman & REST API per domain
│   ├── index.js                   # Router utama + webhook receiver publik Telegram
│   ├── authRoutes.js              # /login, /logout, /api/auth/credentials
│   ├── instanceRoutes.js          # /instances, /api/instances/*
│   ├── fileRoutes.js              # /files, /api/instances/:name/files*
│   ├── terminalRoutes.js          # /terminal
│   ├── tunnelRoutes.js            # /tunnels, /api/tunnels/*
│   ├── telegramRoutes.js          # /telegram, /api/telegram/*
│   └── systemRoutes.js            # /system, /api/system/*
│
├── controllers/                   # Handler request/response untuk setiap modul
│   ├── authController.js
│   ├── dashboardController.js
│   ├── instanceController.js
│   ├── fileController.js
│   ├── terminalController.js
│   ├── tunnelController.js
│   ├── telegramController.js
│   └── systemController.js
│
├── services/                      # Logika bisnis inti & integrasi sistem
│   ├── systemMonitorService.js    # Telemetri CPU/RAM/Disk (top stream Android, Windows fast-path, SI)
│   ├── instanceService.js         # CRUD instance, 7 starter templates, port allocator, .env editor
│   ├── pm2Service.js              # Bridge daemon PM2, runtime command resolver, manajemen log
│   ├── logStreamService.js        # Watcher log real-time stdout/stderr instance (500ms)
│   ├── fileManagerService.js      # File explorer sandboxed (anti traversal & symlink escape)
│   ├── terminalService.js         # Bridge PTY (Python Unix PTY & Windows ConPTY + fallback pipe)
│   ├── tunnelService.js           # Manajemen cloudflared & ngrok + auto-installer lintas OS
│   ├── androidService.js          # Termux Wake-Lock, Windows Keep-Awake & generator autostart
│   ├── staticRunner.js            # Server HTTP statis bawaan untuk runtime 'static'
│   ├── shellRunner.js             # Runner lintas platform untuk runtime 'powershell' / 'cmd' / 'bash'
│   └── telegram/                  # Engine Telegram Bot penuh (MTProto 2.0 + Bot API)
│       ├── telegramService.js     # Orkestrator multi-bot, rules engine, alerts & webhook
│       ├── nusaBotCommands.js     # Perintah kontrol server, inline keyboard & inline query
│       ├── botSdk.js              # High-level MTProto Bot SDK (pesan, media, poll, admin, stars)
│       ├── botApiClient.js        # HTTP Bot API client (polling & webhook)
│       ├── fileTransfer.js        # Upload/download chunked hingga 2 GB
│       ├── entityParser.js        # Parser HTML / MarkdownV2 ke TL MessageEntity
│       ├── peerUtils.js           # Konverter Bot API Dialog ID <-> MTProto Peer
│       ├── mtproto/               # Implementasi protokol MTProto 2.0 murni Node.js
│       │   ├── client.js          # Sesi MTProto, RPC queue, DC migration, reconnect
│       │   ├── authKeyExchange.js # Pertukaran DH 2048-bit & RSA_PAD
│       │   ├── crypto.js          # AES-256-IGE, SHA-1/SHA-256, KDF, CRC32
│       │   ├── transport.js       # 7 mode transport (Abridged s/d Obfuscated2 & HTTPS)
│       │   ├── tlCodec.js         # Serializer/deserializer biner TL & JSON-safe helpers
│       │   └── dcConfig.js        # Registry DC1-DC5 Production & Test DC1-DC3
│       └── schema/                # Official Telegram TL-Schema Layer 225
│           ├── api-schema.json    # 783 API methods & 1.573 constructors
│           ├── mtproto-schema.json# 10 MTProto methods & 37 constructors
│           ├── schemaMeta.json    # Metadata Layer & timestamp sinkronisasi
│           └── tlRegistry.js      # Indeks pencarian, template generator & live sync
│
├── views/                         # Template EJS (layout, partials & halaman)
│   ├── layout.ejs
│   ├── partials/                  # ambient-bg.ejs, sidebar.ejs, topbar.ejs
│   └── pages/                     # login, dashboard, instances, instance-detail, files,
│                                  # terminal, tunnels, telegram, system, error
│
├── public/                        # Aset frontend (Aurora Glassmorphism CSS & modular JS)
│   ├── css/nusaserver.css
│   └── js/                        # app, dashboard, instances, instance-detail,
│                                  # files, terminal, tunnels, telegram, system
│
├── tests/                         # Suite pengujian otomatis (node:test)
│   ├── nusaserver.test.js
│   ├── telegram.test.js
│   ├── theme.test.js
│   └── windows.test.js
│
├── docs/
│   └── glassmorphism-design-system.md  # Dokumentasi token desain & aksesibilitas UI
│
├── data/                          # (Runtime, diabaikan git) Database SQLite, tmp-uploads, bin/
├── instances/                     # (Runtime, diabaikan git) Direktori terisolasi tiap Mini-VPS
└── logs/                          # (Runtime, diabaikan git) Direktori log panel
```

---

## 10. Skema Database SQLite

Database disimpan di `data/nusaserver.db` menggunakan `node:sqlite` dengan `PRAGMA journal_mode = WAL` dan `PRAGMA foreign_keys = ON`. Seluruh **11 tabel** dibuat otomatis saat aplikasi pertama kali dijalankan (`config/database.js`):

| Nama Tabel | Fungsi Utama |
| :--- | :--- |
| `users` | Akun administrator panel (`username`, `password_hash` bcrypt, `role`, flag `must_change_password`). |
| `instances` | Metadata Mini-VPS (`name`, `runtime`, `entry_script`, `args`, `port`, `auto_restart`, `max_memory_mb`, `status`). |
| `tunnels` | Konfigurasi Public Tunnels (`provider`, `mode`, `local_port`, `instance_name`, `token`, `public_url`, `status`). |
| `sessions` | Penyimpanan sesi login Express persisten (`sid`, `sess`, `expired`) oleh `SQLiteSessionStore`. |
| `activity_logs` | Log audit aktivitas panel (`category`, `message`, `created_at`), otomatis dibatasi 200 entri terbaru. |
| `settings` | Penyimpanan key-value konfigurasi global (`session_secret`, `wakelock_state`, `battery_optimization_confirmed`, konfigurasi alert Telegram). |
| `telegram_bots` | Konfigurasi multi-bot Telegram (protokol, kredensial API/Token, DC, transport, webhook, daftar `allowed_chat_ids`, flag kontrol & `/exec`). |
| `telegram_sessions` | Penyimpanan `auth_key_hex`, `server_salt`, `time_offset`, `pts`/`qts`/`seq` MTProto 2.0 per bot & DC. |
| `telegram_peers` | Cache entitas pengguna, grup, dan channel (`bot_api_id`, `mtproto_id`, `access_hash`, `username`, `title`). |
| `telegram_updates` | Riwayat update masuk per bot (dibatasi 500 entri terbaru per bot) untuk inspeksi live. |
| `telegram_rules` | Aturan otomasi kustom per bot (`trigger_type`, `pattern`, `action_type`, `action_payload_json`). |

---

## 11. Referensi API & Socket.IO

Semua endpoint selain `/login`, `/logout`, dan `/api/telegram/webhook/:id` dilindungi oleh autentikasi sesi (`requireAuth`, mengembalikan `401` JSON untuk `/api/*` atau redirect `/login` untuk halaman web).

### 11.1 Autentikasi & Dashboard

| Method | Endpoint | Deskripsi |
| :--- | :--- | :--- |
| `GET` / `POST` | `/login` | Halaman login & proses autentikasi |
| `GET` / `POST` | `/logout` | Menghapus sesi & cookie `nusaserver.sid` |
| `POST` | `/api/auth/credentials` | Memperbarui username dan/atau password admin aktif |
| `GET` | `/` | Halaman Dashboard utama |
| `GET` | `/api/system/metrics` | Mengambil snapshot metrik sistem terbaru + riwayat 30 titik |

### 11.2 Virtual Instances (PM2)

| Method | Endpoint | Deskripsi |
| :--- | :--- | :--- |
| `GET` | `/instances` | Halaman daftar Mini-VPS Instances |
| `GET` | `/instances/:name` | Halaman detail, konfigurasi, `.env`, dan live log instance |
| `GET` | `/api/instances` | Daftar semua instance beserta metrik PM2 live |
| `POST` | `/api/instances` | Membuat instance baru (dari template/kustom) |
| `GET` | `/api/instances/:name` | Detail lengkap instance termasuk `.env` |
| `PUT` | `/api/instances/:name` | Memperbarui konfigurasi & `.env` instance |
| `POST` | `/api/instances/:name/start` | Menjalankan proses instance di PM2 |
| `POST` | `/api/instances/:name/stop` | Menghentikan proses instance |
| `POST` | `/api/instances/:name/restart` | Melakukan restart proses instance |
| `DELETE` | `/api/instances/:name` | Menghapus proses PM2, folder workspace, dan data DB instance |
| `GET` | `/api/instances/:name/logs` | Mengambil tail log `stdout` & `stderr` |
| `DELETE` | `/api/instances/:name/logs` | Mengosongkan file log `out.log` & `err.log` |

### 11.3 Web File Manager & Web Terminal

| Method | Endpoint | Deskripsi |
| :--- | :--- | :--- |
| `GET` | `/files` | Halaman Web File Manager |
| `GET` | `/api/instances/:name/files` | Daftar isi direktori sandbox (`?path=...`) |
| `GET` | `/api/instances/:name/files/content` | Membaca isi file teks (`?path=...`, maks. 2 MB) |
| `PUT` | `/api/instances/:name/files/content` | Menyimpan/membuat file teks |
| `POST` | `/api/instances/:name/files/mkdir` | Membuat direktori baru |
| `POST` | `/api/instances/:name/files/rename` | Mengubah nama file atau direktori |
| `DELETE` | `/api/instances/:name/files` | Menghapus file atau direktori secara rekursif |
| `POST` | `/api/instances/:name/files/upload` | Mengunggah hingga 20 file (`multipart/form-data`, field `files`, maks. 50 MB/file) |
| `GET` | `/api/instances/:name/files/download` | Mengunduh file dari sandbox instance |
| `GET` | `/terminal` | Halaman Web Terminal Interaktif (`?instance=<nama>` opsional) |

### 11.4 Public Tunnels & Host System

| Method | Endpoint | Deskripsi |
| :--- | :--- | :--- |
| `GET` | `/tunnels` | Halaman manajemen Public Tunnels |
| `GET` | `/api/tunnels` | Daftar tunnel & ketersediaan binary `cloudflared`/`ngrok` |
| `POST` | `/api/tunnels` | Membuat konfigurasi tunnel baru |
| `POST` | `/api/tunnels/install-cloudflared` | Mengunduh & memasang binary `cloudflared` otomatis sesuai OS/arsitektur |
| `POST` | `/api/tunnels/:id/start` | Menjalankan proses tunnel |
| `POST` | `/api/tunnels/:id/stop` | Menghentikan proses tunnel |
| `DELETE` | `/api/tunnels/:id` | Menghentikan & menghapus tunnel |
| `GET` | `/system` | Halaman Android/Sistem & Keamanan |
| `GET` | `/api/system/android` | Status host, Wake-Lock/Keep-Awake & skrip autostart |
| `POST` | `/api/system/wakelock` | Mengaktifkan atau melepaskan Wake-Lock / Windows Keep-Awake |
| `POST` | `/api/system/battery-confirm` | Menyimpan status konfirmasi checklist anti-sleep/baterai |

### 11.5 Telegram Bot, TL-Schema, Alerts & Developer Tools

| Method | Endpoint | Deskripsi |
| :--- | :--- | :--- |
| `POST` | `/api/telegram/webhook/:id` | *(Publik — diverifikasi via `X-Telegram-Bot-Api-Secret-Token`)* Receiver Webhook Telegram |
| `GET` | `/telegram` | Halaman workspace Telegram Bot |
| `GET` / `POST` | `/api/telegram/bots` | Daftar & pembuatan bot baru |
| `GET` / `PUT` / `DELETE` | `/api/telegram/bots/:id` | Detail, ubah konfigurasi, dan hapus bot |
| `POST` | `/api/telegram/bots/:id/{start\|stop\|restart\|clear-session}` | Kontrol siklus hidup bot & reset sesi MTProto |
| `POST` | `/api/telegram/bots/:id/rpc` | Eksekusi universal method TL-Schema Layer 225 |
| `POST` | `/api/telegram/bots/:id/send-message` | Kirim pesan teks terformat + reply markup |
| `POST` | `/api/telegram/bots/:id/send-media` | Kirim media/dokumen (`multipart/form-data`, field `file`, hingga **2 GB**) |
| `POST` | `/api/telegram/bots/:id/interactive` | Kirim poll, checklist, invoice, reaksi, atau status typing/draft |
| `GET` / `POST` / `DELETE` | `/api/telegram/bots/:id/commands` | Ambil, atur, atau reset daftar bot commands |
| `GET` / `POST` | `/api/telegram/bots/:id/bot-info` | Ambil atau perbarui profil & deskripsi bot |
| `POST` | `/api/telegram/bots/:id/chat-admin` | Aksi administrasi grup, channel, forum & verifikasi |
| `GET` / `POST` | `/api/telegram/bots/:id/stars` | Manajemen transaksi & saldo Telegram Stars |
| `POST` | `/api/telegram/bots/:id/webhook` | Set, inspeksi, atau hapus konfigurasi Webhook Bot API |
| `GET` / `POST` | `/api/telegram/bots/:id/peers` & `/peers/resolve` | Daftar Peer Cache SQLite & resolusi username/peer |
| `GET` / `DELETE` | `/api/telegram/bots/:id/updates` | Ambil atau bersihkan riwayat update masuk |
| `GET` / `POST` / `PUT` / `DELETE` | `/api/telegram/bots/:id/rules` & `/rules/:ruleId` | CRUD aturan otomasi kustom bot |
| `GET` / `PUT` / `POST` | `/api/telegram/alerts` & `/alerts/test` | Ambil, simpan konfigurasi Server Alerting & kirim tes alert |
| `GET` / `POST` | `/api/telegram/schema{/stats\|/item/:name\|/sync}` | Pencarian, statistik, detail, & sinkronisasi live TL-Schema |
| `POST` | `/api/telegram/tools/{convert-id\|parse-entities\|verify-webapp}` | Dialog ID Converter, Entity Parser & Mini App HMAC Verifier |

### 11.6 Socket.IO Real-Time Events

Semua koneksi Socket.IO wajib memiliki cookie sesi terautentikasi (`socketAuthMiddleware`).

| Arah | Nama Event | Payload / Fungsi |
| :--- | :--- | :--- |
| **Server → Client** | `system:metrics` | Snapshot telemetri CPU, RAM, Disk, Uptime & Instances setiap 2 detik |
| **Server → Client** | `instance:logs` | `{ name, entries }` — baris baru `stdout`/`stderr` instance setiap 500 ms |
| **Server → Client** | `terminal:ready` | `{ mode, shell, cwd }` — konfirmasi sesi PTY/ConPTY siap |
| **Server → Client** | `terminal:output` | String chunk output terminal secara real-time |
| **Server → Client** | `terminal:exit` | `{ code }` — notifikasi sesi shell berakhir |
| **Server → Client** | `tunnel:update` | Objek status tunnel terbaru (termasuk `public_url` & log) |
| **Server → Client** | `telegram:bot-status` | Status koneksi & runtime terbaru bot Telegram |
| **Server → Client** | `telegram:log` | `{ botId, time, level, message }` — log aktivitas bot real-time |
| **Server → Client** | `telegram:update` | Update pesan/callback masuk real-time untuk inspektor |
| **Server → Client** | `telegram:alert` | `{ key, sent, time }` — notifikasi alert server terkirim |
| **Client → Server** | `instance:subscribeLogs` | `{ name }` — bergabung ke room live log instance |
| **Client → Server** | `instance:unsubscribeLogs` | `{ name }` — keluar dari room live log instance |
| **Client → Server** | `terminal:open` | `{ instanceName, cols, rows, shell }` — membuka sesi shell baru |
| **Client → Server** | `terminal:input` | String keystroke / sinyal (mis. `"\x03"` untuk Ctrl+C) |
| **Client → Server** | `terminal:resize` | `{ cols, rows }` — mengubah ukuran PTY/ConPTY |
| **Client → Server** | `terminal:close` | Menutup & menghentikan proses terminal aktif |

---

## 12. Pengujian (Testing)

NusaServer dilengkapi suite pengujian terotomatisasi berbasis **`node:test`** bawaan Node.js (tanpa framework test eksternal). Jalankan seluruh pengujian dengan perintah:

```bash
npm test
```

Perintah di atas menjalankan `node --test --test-concurrency=1 tests/*.test.js` yang mencakup 4 suite utama:

| File Test | Cakupan Pengujian |
| :--- | :--- |
| `tests/nusaserver.test.js` | Integrasi end-to-end: proteksi autentikasi, login/ubah kredensial, lifecycle instance PM2 (`node-web`, `static-site`), File Manager sandbox & proteksi path-traversal, log streaming, tunnel API, system monitor, serta kontrol Termux Wake-Lock. |
| `tests/telegram.test.js` | Pengujian lengkap engine Telegram: TL-Schema Layer 225 Registry & serializer/deserializer biner, kriptografi MTProto 2.0 (AES-256-IGE, KDF, RSA), 7 mode transport, mock MTProto 2.0 server DH handshake, Bot SDK, Dialog ID Converter, Entity Parser, Automation Rules, Webhook, dan REST API Telegram. |
| `tests/theme.test.js` | Validasi desain sistem **Aurora Glassmorphism**: resolusi CSS custom properties di `:root` & `[data-theme="slate"]`, rasio kontras teks **WCAG 2.2 AA** di atas latar gradien/orb, dukungan aksesibilitas, dan rendering halaman. |
| `tests/windows.test.js` | Pengujian kompatibilitas lintas platform: integritas skrip `setup.sh` (LF line endings & perintah Termux/Debian), skrip native Windows (`setup.ps1`, `setup.bat`, `start.bat`), deteksi platform & sandbox path case-insensitive, runtime PM2 (`powershell`/`cmd`), terminal & keep-awake. |

---

## 13. Keamanan & Best Practices

1. **Ubah Kredensial Default Segera:** Jangan pernah membiarkan `admin` / `nusaserver123` aktif, terutama jika panel dapat diakses di jaringan LAN atau melalui Public Tunnel.
2. **Atur `SESSION_SECRET` Unik:** Isi `SESSION_SECRET` pada `.env` dengan nilai acak minimal 32 karakter sebelum menjalankan di produksi.
3. **Gunakan HTTPS saat Akses Publik:** Jika mengekspos panel ke internet, gunakan **Cloudflare Tunnel** (otomatis TLS/HTTPS) atau reverse proxy Nginx/Caddy dengan HTTPS.
4. **Batasi Akses Bot Telegram:** Selalu isi daftar **`Allowed Chat IDs`** secara spesifik (hindari wildcard `*` di lingkungan produksi) dan biarkan opsi **`Izinkan /exec Shell`** tetap **nonaktif** kecuali Anda benar-benar membutuhkannya.
5. **Jaga Kerahasiaan Token & File `.env`:** File `.env`, `data/`, `instances/`, dan `logs/` sudah terdaftar di `.gitignore` — jangan pernah melakukan *commit* token bot, `API Hash`, token tunnel, atau file database SQLite ke repositori publik.
6. **Port Non-Root Userspace:** NusaServer membatasi port instance & tunnel pada rentang `1024–65535` agar aman dan kompatibel sepenuhnya di lingkungan tanpa akses root.

---

## 14. Pemecahan Masalah (Troubleshooting)

<details>
<summary><strong>1. Error <code>Cannot find module 'node:sqlite'</code> saat menjalankan server</strong></summary>

NusaServer membutuhkan **Node.js `>= v22.5.0`** yang sudah menyertakan modul bawaan `node:sqlite`.
- Periksa versi saat ini: `node -v`
- **Debian / Ubuntu / PRoot:**
  ```bash
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
  ```
- **Windows:**
  ```powershell
  winget upgrade OpenJS.NodeJS.LTS
  ```
</details>

<details>
<summary><strong>2. Server atau Instance mati sendiri saat layar Android dikunci</strong></summary>

1. Pastikan telah menjalankan `termux-wake-lock` di sesi Termux (atau aktifkan lewat menu **Android & Keamanan**).
2. Setel aplikasi **Termux** (dan **Termux:Boot**) ke mode baterai **Tidak dibatasi (*Unrestricted*)** di pengaturan Android.
3. Pada beberapa OEM (Xiaomi/MIUI, Samsung, Oppo, Vivo), matikan pula pembatasan latar belakang (*Autostart / Background restriction*) dan kunci kartu Termux di layar *Recent Apps*.
</details>

<details>
<summary><strong>3. Web Terminal di Windows menampilkan mode <code>windows-pipe</code> (bukan ConPTY)</strong></summary>

Mode `windows-pipe` aktif otomatis sebagai fallback jika Python 3 tidak ditemukan di `PATH` atau `LOCALAPPDATA`. Untuk mengaktifkan pengalaman terminal **Windows ConPTY** penuh (mendukung warna ANSI penuh, tombol panah/tab interaktif, dan resize otomatis), pasang Python 3:
```powershell
winget install Python.Python.3.12
```
Setelah terpasang, restart panel NusaServer dan buka sesi terminal baru.
</details>

<details>
<summary><strong>4. Binary <code>cloudflared</code> belum terpasang saat menjalankan Public Tunnel</strong></summary>

- Klik tombol **Pasang cloudflared** langsung dari halaman **Public Tunnels** (`/tunnels`), **atau**
- Jalankan ulang skrip setup dengan flag cloudflared:
  - Linux / Android: `bash setup.sh --with-cloudflared`
  - Windows: `powershell -ExecutionPolicy Bypass -File setup.ps1 -WithCloudflared`
</details>

<details>
<summary><strong>5. Bot Telegram mode MTProto 2.0 gagal terhubung atau timeout</strong></summary>

- Pastikan `API ID` dan `API Hash` berasal dari [my.telegram.org](https://my.telegram.org/) dan `Bot Token` valid dari `@BotFather`.
- Jika jaringan ISP memblokir koneksi TCP langsung ke IP DC Telegram, ubah **Transport Mode** ke `obfuscated_intermediate`, `obfuscated_padded`, atau `https` (atau gunakan MTProxy secret).
- Jika muncul error auth key / sesi usang setelah mengganti token atau mode Test DC, klik tombol **Reset Key** (`clear-session`) pada kartu bot lalu klik **Start** kembali.
</details>

<details>
<summary><strong>6. Panel tidak bisa diakses dari HP/PC lain dalam satu Wi-Fi (LAN)</strong></summary>

- Pastikan `HOST=0.0.0.0` di file `.env`.
- Di Windows, izinkan port `3000` (TCP Inbound) pada *Windows Defender Firewall*.
- Cek alamat IP lokal perangkat pada kartu **Host Debian & Android PRoot** / **Host Windows & Lingkungan** di Dashboard, lalu akses `http://<IP-LOKAL>:3000`.
</details>

---

## 15. Dokumentasi Terkait & Lisensi

- **Design System & Aksesibilitas UI:** [docs/glassmorphism-design-system.md](docs/glassmorphism-design-system.md)
- **Prinsip Desain Glassmorphism:** [AGENT.md](AGENT.md)
- **Lisensi:** Proyek ini dilisensikan di bawah **MIT License** (lihat `package.json`).
