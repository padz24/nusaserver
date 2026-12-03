# NusaServer

**NusaServer** adalah web panel *Self-Hosted Mini-VPS & Process Manager* yang dirancang khusus untuk berjalan di atas **Android tanpa akses root** menggunakan **Termux + `proot-distro` (Debian)**, dengan antarmuka **Material Design 3 (MD3) + Modern Glassmorphism**.

## Fitur Utama

- **System Monitor Real-Time (Socket.io 2 detik):** Memantau CPU, RAM, penyimpanan, load average, uptime Debian/Android, dan grafik live `Chart.js`.
- **Virtual Instances / Mini-VPS Manager (PM2 Engine):** Isolasi folder di `instances/<nama-instance>`, alokasi port otomatis, editor `.env`, starter template (`Node.js Web`, `Node.js Bot`, `Python 3 Web`, `Static Site`, `Bash`), start/stop/restart/auto-restart, serta live log console.
- **Web File Manager:** Jelajahi folder, buat file/folder, editor teks di browser, unggah/unduh file, rename, dan hapus dengan proteksi *path-traversal sandbox*.
- **Web Terminal Debian (`xterm.js`):** Terminal interaktif bergaya kaca transparan (*frosted glass*) menggunakan PTY bridge (`python3 pty` + fallback `child_process`).
- **Public Tunneling:** Integrasi `cloudflared` (Quick Tunnel / Token) dan `ngrok` CLI untuk mengekspos layanan lokal ke internet tanpa *port forwarding* router.
- **Integrasi Telegram Bot Full-Feature (MTProto 2.0 + TL-Schema Layer 225 & HTTP Bot API):**
  - **Engine MTProto 2.0 Native (Pure Node.js):** Implementasi lengkap Diffie-Hellman Auth Key 2048-bit (`RSA_PAD`, AES-256-IGE, MTProto 2.0 KDF, verifikasi `msg_key`), 7 mode transport (`Abridged`, `Intermediate`, `Padded Intermediate`, `Full CRC32`, `Obfuscated2 AES-CTR` + MTProxy, `HTTPS`), migrasi DC1–DC5 & Test DC otomatis, `auth.importBotAuthorization`, sinkronisasi `bad_server_salt` / clock, upload & download file chunked hingga **2 GB**, Peer Database cache, serta **HTTP Bot API / Webhook** bridge.
  - **Complete Official TL-Schema (Layer 225):** Bundel penuh seluruh **783 API methods** & **1.573 constructors** dari `https://core.telegram.org/schema` + MTProto schema dengan **TL-Schema Explorer & Live RPC Console** interaktif dan sinkronisasi live dari `core.telegram.org/schema/json`.
  - **Kontrol Mini-VPS via Telegram & Alerting:** Kontrol instances PM2, telemetri real-time, file manager (`/files`, `/cat`, `/download`), public tunnels, Android Wake-Lock, `/exec` shell (opsional), `/rpc` langsung dari Telegram, aturan otomasi kustom, alert CPU/RAM/Disk otomatis, serta developer tools (Dialog ID Converter, Entity Parser HTML/MarkdownV2, dan Validator HMAC Mini App `initData`).
- **Keamanan & Optimasi Android:** Autentikasi sesi (`express-session` + SQLite + `bcryptjs`), kontrol `termux-wake-lock`, checklist anti-sleep Android, dan generator skrip `Termux:Boot`.

## Instalasi & Menjalankan

```bash
# 1. Dari Termux (atau langsung di Debian proot-distro)
bash setup.sh

# 2. Jalankan NusaServer
npm start
```

Buka browser ke `http://localhost:3000`.
Kredensial awal bawaan:
- **Username:** `admin`
- **Password:** `nusaserver123` (segera ubah melalui halaman **Android & Keamanan**).
