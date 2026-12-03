# PROMPT PLANNING & TUGAS: MEMBANGUN LAYANAN NUSASERVER (MINI-VPS PANEL NON-ROOT ANDROID / PROOT-DISTRO DEBIAN)

Gunakan prompt terstruktur di bawah ini untuk diberikan kepada AI Coding Assistant (seperti Cursor, Claude, ChatGPT, atau GitHub Copilot) guna membangun proyek secara bertahap dan terarah.

---

## 1. SYSTEM PROMPT & KONTEKS ARSITEKTUR

```markdown
Bertindaklah sebagai Senior Full-Stack Developer dan Linux Systems Engineer. Tugasmu adalah membantu saya merancang dan membangun aplikasi web **"NusaServer"** (*Self-Hosted Mini-VPS & Process Manager Panel*) yang berjalan di atas perangkat Android tanpa akses root menggunakan lingkungan Termux dan `proot-distro` (Debian).

### Spesifikasi Teknis & Arsitektur:
1. **Lingkungan Eksekusi:**
   - OS Host: Android (Non-Root) via Termux + `proot-distro` (Debian).
   - Batasan Sistem: Tidak ada `systemd` asli, tidak bisa menggunakan Docker daemon secara langsung, dan akses hardware terbatas pada ruang pengguna (*userspace*).
   - Manajemen Proses / "Instance": Gunakan Node.js `child_process`, `pm2` (programmatic API), atau `proot` sub-environments untuk mensimulasikan "VPS Instances / Containers" (misalnya menjalankan bot, web server, atau environment terisolasi per folder).
2. **Tech Stack (Full-Stack):**
   - **Backend:** Node.js, Express.js.
   - **Template Engine:** EJS (Embedded JavaScript) dengan layout modular (`express-ejs-layouts` atau partials).
   - **Real-time Communication:** Socket.io (untuk live streaming log terminal, monitoring CPU/RAM real-time, dan status instance).
   - **Terminal Web:** `xterm.js` di frontend yang terhubung ke `node-pty` (atau fallback `child_process.spawn` jika kompilasi native `node-pty` terkendala di proot ARM64).
   - **Database:** SQLite (`better-sqlite3` atau `sqlite3`) / LowDB (JSON) agar ringan dan tanpa perlu instalasi service database eksternal.
   - **Frontend & UI Framework:** Material Design 3 (MD3) Web Components / CSS Tokens yang dipadukan dengan gaya desain **Modern Glassmorphism** (bukan tema hacker/matrix gelap).
```

---

## 2. PANDUAN DESAIN UI/UX & PALET WARNA GLASSMORPHISM

Sertakan aturan desain berikut ke dalam prompt agar tampilan antarmuka terlihat bersih, cerah/elegan, modern, dan mengadopsi standar Material Design 3 (MD3) + Glassmorphism:

```markdown
### Aturan Desain Visual (Modern Glassmorphism + MD3):
- **Konsep Utama:** Hindari warna hitam pekat, hijau neon, atau estetika terminal "hacker". Gunakan latar belakang gradasi mesh lembut (*soft mesh gradient*) dengan kartu-kartu transparan (*frosted glass*) dan elevasi bentuk khas Material Design 3 (sudut membulat `16px` - `24px`, tipografi bersih seperti *Plus Jakarta Sans* atau *Inter*).
- **Efek Kaca (Glassmorphism CSS):**
  - `background: rgba(255, 255, 255, 0.45);` (untuk Light Mode) atau `rgba(30, 41, 59, 0.55);` (untuk Soft Slate Mode).
  - `backdrop-filter: blur(16px) saturate(180%);`
  - `-webkit-backdrop-filter: blur(16px) saturate(180%);`
  - `border: 1px solid rgba(255, 255, 255, 0.35);`
  - `box-shadow: 0 8px 32px 0 rgba(31, 38, 135, 0.08);`

### Palet Warna Glassmorphism (Modern Frosted UI):
| Token Peran | Nama Warna | Kode Hex / RGBA | Penggunaan |
| :--- | :--- | :--- | :--- |
| **Background Mesh 1** | Soft Periwinkle | `#E0E7FF` | Gradasi latar belakang utama (kiri atas) |
| **Background Mesh 2** | Pastel Rose Mist | `#FCE7F3` | Gradasi latar belakang utama (tengah) |
| **Background Mesh 3** | Ice Cyan | `#CFFAFE` | Gradasi latar belakang utama (kanan bawah) |
| **Glass Surface (Primary)** | Frosted White | `rgba(255, 255, 255, 0.55)` | Kartu utama, Sidebar, Navbar |
| **Glass Surface (Hover)** | Crystal White | `rgba(255, 255, 255, 0.75)` | Status hover pada kartu & tombol MD3 |
| **Glass Border** | Translucent Edge | `rgba(255, 255, 255, 0.60)` | Garis tepi tipis pemisah elemen kaca |
| **Primary Accent (MD3)** | Royal Indigo | `#4F46E5` | Tombol utama (FAB / Filled Button), indikator aktif |
| **Secondary Accent (MD3)**| Soft Violet | `#8B5CF6` | Grafik penggunaan RAM/CPU, badge status |
| **Text Primary** | Deep Slate | `#0F172A` | Judul, angka metrik utama, teks kontras tinggi |
| **Text Secondary** | Muted Slate | `#475569` | Label, deskripsi sub-menu, metadata |
| **Status Success** | Emerald Mint | `#10B981` | Indikator VPS/Instance "Running" |
| **Status Warning** | Amber Glow | `#F59E0B` | Indikator beban tinggi / "Restarting" |
| **Status Danger** | Coral Rose | `#F43F5E` | Tombol Stop/Delete & indikator "Stopped" |
```

---

## 3. ROADMAP & DAFTAR TUGAS (TASK BREAKDOWN)

Gunakan daftar tugas bertahap ini untuk mengeksekusi proyek bersama AI step-by-step:

### Fase 1: Setup Lingkungan Debian (`proot-distro`) & Struktur Proyek
- [x] **Task 1.1:** Buat skrip bash otomatis (`setup.sh`) untuk menginstal Debian di Termux via `proot-distro install debian`, masuk ke lingkungan Debian, dan menginstal paket esensial (`nodejs`, `npm`, `git`, `curl`, `procps`, `python3`, `build-essential`).
- [x] **Task 1.2:** Inisialisasi proyek Node.js (`npm init -y`) dan instal dependensi utama: `express`, `ejs`, `socket.io`, `systeminformation`, `pm2`, `express-session`, `bcryptjs`.
- [x] **Task 1.3:** Rancang struktur folder MVC yang rapi:
  ```text
  nusaserver/
  ├── config/          # Konfigurasi database & auth
  ├── controllers/     # Logika manajemen instance, file, & sistem
  ├── middleware/      # Proteksi sesi login & validasi
  ├── public/
  │   ├── css/         # Style Glassmorphism + MD3 tokens
  │   └── js/          # Client-side Socket.io, Chart.js, & xterm.js
  ├── routes/          # Definisi endpoint Express
  ├── services/        # Wrapper PM2 / Child Process & Monitor Hardware
  ├── views/           # Template EJS (layouts, partials, pages)
  ├── instances/       # Direktori isolasi data masing-masing "VPS"
  └── server.js        # Entry point aplikasi
  ```

### Fase 2: Backend Core & Manajemen "Mini-VPS" (Non-Root Engine)
- [x] **Task 2.1 (System Monitor):** Buat service menggunakan modul `os` dan `systeminformation` untuk membaca penggunaan RAM, beban CPU, penyimpanan internal, dan *uptime* lingkungan Debian/Android secara berkala, lalu kirim via Socket.io setiap 2 detik.
- [x] **Task 2.2 (Instance Manager):** Buat fitur untuk membuat "Virtual Instance" baru. Setiap instance memiliki direktori terisolasi di `/instances/<nama-instance>`, alokasi port khusus, variabel lingkungan (`.env`), dan skrip startup (misal: menjalankan server Node.js, Python HTTP server, atau bot).
- [x] **Task 2.3 (Process Controller):** Integrasikan `pm2` secara programatik (`pm2.start`, `pm2.stop`, `pm2.restart`, `pm2.delete`) agar setiap instance bisa berjalan di latar belakang, otomatis *restart* jika *crash*, dan tercatat log-nya.
- [x] **Task 2.4 (Web File Manager):** Buat API endpoint untuk melihat daftar file, membuat/mengedit file kode langsung di browser, mengunggah file, dan menghapus file di dalam direktori instance masing-masing.

### Fase 3: Frontend UI (EJS + Material Design 3 + Glassmorphism)
- [x] **Task 3.1 (Master Layout & Navigation):** Buat template `layout.ejs` dengan *Navigation Rail / Drawer* bergaya kaca transparan (*frosted glass*), latar belakang *soft mesh gradient*, serta komponen MD3 (Filled Buttons, Chips, Cards, dan Top App Bar).
- [x] **Task 3.2 (Dashboard Overview):** Tampilkan kartu metrik real-time (CPU, RAM, Storage, Active Instances) lengkap dengan grafik halus (menggunakan Chart.js bertema pastel/indigo transparan).
- [x] **Task 3.3 (Instance Management View):** Buat halaman daftar VPS/Instance dalam bentuk kartu MD3 dengan status badge (*Running/Stopped*), tombol aksi cepat (Start, Stop, Restart, Console), dan modal MD3 untuk membuat instance baru.
- [x] **Task 3.4 (Live Console & Web Terminal):** Integrasikan `xterm.js` dengan tampilan kaca transparan untuk melihat output log real-time dari instance serta menjalankan perintah shell Debian langsung dari browser.

### Fase 4: Keamanan, Port Forwarding & Optimasi Android
- [x] **Task 4.1 (Autentikasi):** Tambahkan sistem login sederhana berbasis sesi (`express-session`) dengan password yang di-hash menggunakan `bcryptjs` agar panel aman saat diakses dari jaringan luar.
- [x] **Task 4.2 (Public Tunneling / Reverse Proxy):** Tambahkan modul integrasi opsional untuk mengekspos layanan lokal ke internet tanpa *port forwarding* router (seperti Cloudflare Tunnel `cloudflared` atau `ngrok` CLI versi ARM64).
- [x] **Task 4.3 (Android Battery & Wake-Lock Optimization):** Buat panduan/tombol pengingat di dashboard untuk mengaktifkan `termux-wake-lock` agar proses Debian tidak dihentikan paksa oleh sistem manajemen baterai Android saat layar mati.

---

## 4. CONTOH PROMPT EKSEKUSI AWAL (COPY-PASTE KE AI)

> *"Halo, saya ingin membangun aplikasi web **NusaServer** (Self-Hosted Mini-VPS Panel) yang berjalan di Debian (`proot-distro` di Android tanpa root). Gunakan Express.js, EJS, Socket.io, dan PM2 di backend. Untuk frontend, gunakan konsep Material Design 3 (MD3) yang dipadukan dengan desain Modern Glassmorphism (latar belakang soft mesh gradient `#E0E7FF`, `#FCE7F3`, `#CFFAFE` dengan kartu kaca transparan `rgba(255, 255, 255, 0.55)` dan `backdrop-filter: blur(16px)`—bukan tema hacker gelap). Tolong mulai dari **Fase 1 dan Fase 2**: buatkan struktur folder lengkap, kode `server.js`, service pemantau sistem real-time, dan manajer proses berbasis PM2 beserta file CSS dasar Glassmorphism + MD3-nya."*

