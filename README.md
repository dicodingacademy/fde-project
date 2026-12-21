# Platform Pemilihan Proyek FDE UMKM

Aplikasi SSR berbasis **NestJS 12 (Express)**, **Eta**, **Tailwind + HTMX + SSE**, dan **PostgreSQL + Drizzle ORM**.

```
Tally form ──webhook (HMAC)──▶ /api/webhooks/tally ──▶ projects (draft) ──▶ kurasi admin ──▶ open
                                                                                        │
Siswa (Google/OTP, whitelist) ──▶ /projects ◀── SSE /events/projects ◀── klaim / rilis ─┘
                                     │ hx-post /projects/:id/claim  (transaksi atomik)
                                     ▼
                                /my-projects  (satu-satunya tempat kontak PIC tampil)
```

## Struktur folder

```
src/
  main.ts                 bootstrap: rawBody, cookie-parser, view engine Eta, filter error
  app.module.ts
  db/                     schema.ts (Drizzle), db.module.ts (Pool + drizzle)
  common/                 session.ts (cookie signed), guards.ts (Student/Admin/Authenticated),
                          view.service.ts (instance Eta + render → string), http-exception.filter.ts
  webhooks/               Tally: guard HMAC, mapper label→kolom, service idempoten
  projects/               board, detail, klaim atomik, my-projects, scheduler rilis
  events/                 event bus + endpoint SSE (render kartu per penonton)
  auth/                   Google OAuth 2.0 + OTP email 6 digit, keduanya whitelist
  admin/                  kurasi, rilis langsung/terjadwal, alokasi + CSV, impor siswa
  views/                  view-models.ts (kontrak data template) + presenters.ts (DB → view model)
  design-preview/         pratinjau /design dengan data contoh (non-produksi)
views/                    template Eta — lihat bagian "Frontend" di bawah
public/                   css/ds/styles.css (token Dicoding DS), css/fde.css (komponen), fonts/
drizzle/                  migrasi SQL hasil drizzle-kit
scripts/                  seed, send-tally-webhook, race-claim (dev, via tsx)
```

## Konvensi template Eta

- Data diakses lewat `it.*`. `<%= %>` meng-escape HTML secara otomatis. `<%~ %>` menghasilkan HTML mentah,
  jadi pakai hanya untuk `include()`, `block()`, dan `it.body`.
- Halaman memanggil `<% layout('/layouts/base', { title, chrome, navbar }) %>`. Layout menampilkan isi halaman lewat `<%~ it.body %>`, dan
  script tambahan per halaman ditaruh di `<% block('scripts', () => { %> … <% }) %>`.
- Partial dan komponen dirender dengan `component('/partials/project-card', vm)`, yaitu props terisolasi.
  Helper tersedia sebagai `h.*` di semua template.
- Satu instance Eta (`src/common/view.service.ts`) dipakai bersama oleh `@Render()` dan oleh render fragmen
  SSE/HTMX, sehingga kartu proyek identik di kedua jalur.

## Frontend (Eta + Dicoding Design System)

Tampilan mengikuti mockup `index.html` dan dirender server-side dengan Eta. Interaksinya memakai HTMX + SSE.

```
views/
  layouts/base.eta, auth.eta      kerangka halaman (navbar siswa/admin/none, #toasts, flash)
  components/                     button, badge, input, field, status-pill, toast
  partials/                       fragmen yang di-swap HTMX/SSE (project-card, claim-card, board-results,
                                  submission-row(s), quota-pill, navbar, admin-navbar)
  pages/                          login, otp-verify, board, project-detail, my-projects, error,
                                  admin/{projects, project-edit, allocations, students}
  preview/                        indeks pratinjau desain (/design, non-produksi)
src/views/view-models.ts          kontrak data setiap template
src/views/presenters.ts           baris DB + penonton → view model (label tombol, teks slot, status kartu)
```

- Template **tidak pernah** menerima baris DB mentah, hanya view model dari `presenters.ts`. Kontak UMKM hanya
  dipetakan oleh `toMyProjectVM`, yang dipanggil khusus dari `/my-projects`.
- Di semua template tersedia `h.*` (helper: `h.icon`, `h.fmtRelease`, `h.attrs`, …) dan `component(name, props)`.
  Gunakan `component()`, bukan `include()`: `include()` di Eta 4 ikut membawa data induk ke komponen.
- Pratinjau desain dengan data contoh, tanpa DB dan tanpa login: `http://localhost:3000/design`.

**Alur HTMX penting**
- Filter board berupa form GET biasa (tetap jalan tanpa JS). Dengan HTMX, server membalas `partials/board-results`
  dan URL ikut diperbarui.
- Klaim dari kartu: `hx-target="body"` + `hx-swap="none"`. Respons berisi kartu sebagai OOB, toast, dan pill kuota,
  plus `HX-Trigger: project-claimed` (dipicu pada `<body>`) agar board memuat ulang hasilnya dan tombol lain
  ikut terkunci. Di layout, `htmx:sseBeforeMessage` dibatalkan untuk elemen yang sedang mengirim request:
  htmx mencari target OOB relatif ke elemen pemicu, jadi kalau SSE mengganti kartu saat request berjalan,
  toast dan pill kuota akan hilang.
- Klaim dari halaman detail: panel `#claim-card` berpindah state idle → confirm → done. Kalau tidak bisa
  diklaim, state-nya blocked dengan alasan (belum dibuka, kuota penuh, batas tercapai, atau admin).
- Admin mengubah kuota inline dan publish langsung dari tabel. Respons berupa baris terbaru + toast.
  Aksi lainnya memakai form biasa dengan redirect `?flash=` yang ditampilkan sebagai toast.

**Field brief** (migrasi `0001_design_fields`): `tags`, `profile`, `problem_note`, `outputs` ("Judul: deskripsi"
per baris), `business_facts` ("Label: nilai" per baris), `deadline`, `duration`, `work_format`. Kolom `needs`
berisi tujuan solusi, satu per baris. Untuk kontak: `pic_role`, `maps_url`, `group_name`, `group_url`.
Semuanya diisi admin di halaman edit brief. Bagian yang kosong tidak ditampilkan.

**Keputusan terhadap mockup**
- Login memakai kode OTP 6 digit. Teks "magic link" di mockup diganti agar sesuai dengan perilaku backend.
- Proyek `scheduled` tampil di board sebagai "Segera rilis" dan tidak bisa diklaim. Saat waktunya tiba,
  kartu yang sama berubah menjadi "Tersedia" lewat SSE.
- Tombol "Sinkronkan Tally" disembunyikan karena belum ada integrasi API Tally (hanya webhook).
  Status di header menampilkan waktu submission terakhir.
- Tautan "Hubungi admin program" memakai `ADMIN_CONTACT_URL`. Kalau kosong, dipakai `mailto:` ke email pertama
  di `ADMIN_EMAILS`.

### Foto banner proyek

Halaman detail menampilkan foto usaha selebar lembar brief (`projects.banner_url`, migrasi `0003_banner`).
Ada dua sumber foto:
- **Admin:** halaman edit brief → *Foto banner* → unggah JPG, PNG, atau WebP maksimal 5 MB.
  - Tipe file dicek dari isi file (magic bytes), bukan dari ekstensi.
  - File disimpan dengan nama UUID di `UPLOAD_DIR` (default `./uploads`, di Docker volume `fde_uploads`) dan disajikan di `/uploads/`.
  - Saat foto diganti atau dihapus, file lama ikut dihapus.
- **Tally (sumber utama):** pertanyaan bertipe *File upload* berlabel foto, gambar, banner, atau logo otomatis dipakai sebagai banner.
  - Setelah webhook diterima, foto **diunduh ke server kita** di latar belakang, karena URL file Tally bisa kedaluwarsa.
  - Unduhan hanya dari host di `BANNER_DOWNLOAD_HOSTS` (default `storage.tally.so`), https, tanpa redirect, maksimal 5 MB, dan isinya harus gambar.
  - Kalau unduhan gagal, URL Tally tetap dipakai.

**Tanpa foto → motif batik bawaan.** Motifnya (kawung, parang, ceplok, atau truntum) beserta warna, skala, dan sudutnya dipilih dari ID proyek, jadi setiap proyek berbeda tapi selalu sama setiap kali dibuka. SVG-nya digenerate di `GET /banners/default/:id.svg` (`src/uploads/default-banner.ts`). Motif juga dipakai otomatis kalau foto gagal dimuat di browser. Sengaja tidak memakai foto stok acak, supaya peserta tidak mengira foto orang lain sebagai foto usaha UMKM tersebut.

### Tenggat, pengingat, dan penolakan proposal

- **Kirim pertama:** paling lambat `PROPOSAL_WINDOW_HOURS` (3 jam) setelah klaim.
- **Revisi:** saat admin minta revisi, siswa mendapat tenggat kirim ulang baru `REVISION_WINDOW_HOURS` (24 jam).
- Jika tenggat mana pun lewat, penjadwal melepas slot (`cancel_reason = proposal_expired`). Tidak ada slot yang tertahan tanpa batas.
- **Pengingat:** email dikirim sekali, `PROPOSAL_REMINDER_MINUTES` (60 menit) sebelum tenggat. Pengingat tidak terkirim ganda walau aplikasi berjalan di beberapa instance.
- **Tolak:** admin wajib menulis alasan.
  - Alokasi dibatalkan (`proposal_rejected`) dan slot kembali ke board secara langsung.
  - Siswa menerima alasannya lewat email dan di halaman Proyek saya.
  - Siswa tidak bisa mengambil ulang proyek yang sama.

### Notifikasi siswa (lonceng di navbar)

Setiap perubahan status yang terjadi saat siswa tidak sedang membuka halamannya dicatat di tabel `notifications` (migrasi `0005`):
- proposal disetujui;
- revisi diminta (beserta tenggat dan catatan);
- proposal ditolak (beserta alasan);
- slot hangus;
- pengingat tenggat.

Cara kerjanya:
- Lencana menampilkan jumlah yang belum dibaca. Lencana diperbarui setiap pindah halaman dan di-poll setiap 60 detik selama tab terlihat.
- Saat lonceng dibuka, 20 notifikasi terbaru dimuat dan semuanya ditandai sudah dibaca.
- Email tetap dikirim seperti biasa.

Kuota, nama, email, dan tombol Keluar ada di popover tombol inisial. Kedua popover memakai atribut HTML `popover` bawaan browser, jadi bisa ditutup dengan klik di luar atau Esc tanpa JS tambahan.

### Kapan kontak PIC UMKM terbuka

Kontak PIC (nama, WhatsApp, email, alamat) dan grup koordinasi **baru terlihat di Proyek saya setelah proposal disetujui admin**, bukan saat klaim.
- Syaratnya ada di JOIN query `myProjects`, jadi sebelum disetujui datanya tidak pernah keluar dari database.
- Siswa yang slotnya hangus atau batal tidak pernah melihat nomor PIC.
- Setiap proposal masuk atau diperbarui, admin (`ADMIN_EMAILS`) mendapat email. Siswa diberi tahu target review `PROPOSAL_REVIEW_HOURS` (default 24 jam).
- Saat proposal disetujui, siswa mendapat email berisi link ke Proyek saya. Email tidak memuat nomor PIC.

## Alur peran & proposal

| Peran | Akses | Yang dilakukan |
|---|---|---|
| UMKM | Tanpa akun | Mengisi form Tally → masuk sebagai **draft** lewat webhook |
| Admin | `ADMIN_EMAILS` | Kurasi & publish (`/admin/projects`), review proposal (`/admin/proposals`), alokasi, whitelist |
| Siswa | Whitelist `students` | War slot di `/projects`, kirim proposal di `/my-projects` |

1. **Klaim**: slot ditahan selama `PROPOSAL_WINDOW_HOURS` (default **3 jam**), disimpan di `allocations.proposal_due_at`.
   Siswa langsung menerima email berisi batas waktunya.
2. **Kirim proposal**: berisi tautan dokumen dan ringkasan (min. 30 karakter) di kartu Proyek saya, lengkap dengan hitung mundur.
   Proposal masih bisa diperbarui selama belum direview.
3. **Lewat batas tanpa proposal**: `ProposalExpiryScheduler` (tiap 30 detik) membatalkan alokasi dengan
   `cancel_reason = 'proposal_expired'`, mengembalikan slot (board diperbarui lewat SSE), lalu mengirim email ke siswa.
   Balapan antara "kirim proposal" dan "slot hangus" diselesaikan oleh lock baris alokasi.
   Pengiriman proposal mengunci baris itu (`FOR UPDATE`) dan mengisi `proposal_submitted_at`, sedangkan penjadwal hanya melepas
   baris yang `proposal_submitted_at IS NULL`.
4. **Review admin** (`/admin/proposals`): **Setujui**, atau **Minta revisi** (catatan wajib diisi).
   Untuk revisi, siswa mengirim ulang (`revision_count` +1) dan tidak ada tenggat baru.
   Proposal yang sudah disetujui terkunci. Setiap keputusan dikirim ke email siswa.

Alokasi lama (sebelum fitur ini) memiliki `proposal_due_at = NULL`, sehingga tidak punya tenggat dan tidak dilepas otomatis.
Untuk menguji pelepasan otomatis tanpa menunggu 3 jam:
`UPDATE allocations SET proposal_due_at = now() WHERE id = '…';`, lalu tunggu ≤30 detik.

## Menjalankan secara lokal

Prasyarat: Node.js ≥ 20.19 (Nest 12 adalah ESM-only dan dimuat lewat `require(esm)`), Docker.

```bash
npm install
cp .env.example .env          # isi SESSION_SECRET & TALLY_SIGNING_SECRET
npm run db:up                 # Postgres 16 di localhost:5433 + Mailpit (SMTP :1025, inbox :8025)
npm run db:migrate            # terapkan semua migrasi di drizzle/ (termasuk 0002_proposals)
npm run db:seed               # admin dari ADMIN_EMAILS + 3 siswa demo + proyek demo
npm run start:dev             # http://localhost:3000
```

Login: buka `/auth/login`, masukkan `siswa1@example.com` (atau email admin), lalu ambil kode OTP dari
**Mailpit di http://localhost:8025**. Semua email dev tertangkap di sana dan tidak pernah terkirim keluar.
Jika `SMTP_HOST` dikosongkan, kode OTP dicetak di log server (`[DEV] ... Kode OTP untuk ...`).
Jika port 5433 sudah dipakai aplikasi lain, jalankan `DB_PORT=5434 npm run db:up` dan sesuaikan `DATABASE_URL`. Untuk Google OAuth, isi
`GOOGLE_CLIENT_ID/SECRET` dan daftarkan redirect URI `${APP_URL}/auth/google/callback`.

Setelah mengubah `src/db/schema.ts`: `npm run db:generate` lalu `npm run db:migrate`.

## Menguji webhook Tally secara lokal

### 1. Pakai skrip simulasi (paling cepat)

Skrip membuat payload berformat Tally `FORM_RESPONSE` dan menandatanganinya dengan
`base64(HMAC-SHA256(TALLY_SIGNING_SECRET, body))`, persis seperti Tally.

```bash
npm run tally:test                               # 200 {"status":"created", ...}
npm run tally:test -- --submission sub_001 --repeat 3
#   #1 → 200 created   #2 → 200 duplicate   #3 → 200 duplicate   (idempotensi)
npm run tally:test -- --bad-signature            # 401 Invalid signature
```

Lalu buka `/admin/projects?status=draft` sebagai admin → kurasi → **Rilis sekarang**. Siswa yang sedang
membuka `/projects` akan melihat kartu baru muncul tanpa refresh.

### 2. Pakai curl + openssl

```bash
BODY='{"eventId":"e1","eventType":"FORM_RESPONSE","createdAt":"2026-12-16T00:00:00Z","data":{"responseId":"r1","submissionId":"curl_001","formId":"f1","formName":"UMKM","fields":[{"key":"q1","label":"Nama Usaha","type":"INPUT_TEXT","value":"Kopi Pak Dar"},{"key":"q2","label":"Nomor WhatsApp","type":"INPUT_PHONE_NUMBER","value":"08123"}]}}'
SIG=$(printf '%s' "$BODY" | openssl dgst -sha256 -hmac "$TALLY_SIGNING_SECRET" -binary | base64)
curl -i -X POST localhost:3000/api/webhooks/tally \
  -H 'Content-Type: application/json' -H "tally-signature: $SIG" --data "$BODY"
```

### 3. Dari Tally sungguhan (tunnel)

```bash
npx cloudflared tunnel --url http://localhost:3000     # atau: ngrok http 3000
```

Di Tally: **Form → Integrations → Webhooks → Connect**, isi URL `https://<tunnel>/api/webhooks/tally`,
aktifkan *signing secret* dan salin nilainya ke `TALLY_SIGNING_SECRET`, lalu restart server. Kirim satu
submission; payload mentah tersimpan di `tally_submissions.raw_payload` dan terlihat di halaman kurasi.

**Pemetaan field**: `src/webhooks/tally.mapper.ts` mencocokkan *label* pertanyaan (regex, misalnya
"Nama Usaha", "Nomor WhatsApp", "Kategori", "Masalah", "Kebutuhan"). Sesuaikan regex dengan label form Anda.
Field yang tidak terpetakan tetap aman di `raw_payload`.

## Menguji race condition klaim

```bash
npm run test:race -- --students 30 --slots 3
# Sukses: 3, ditolak: 27
# DB → taken_slots=3, allocations aktif=3, status=full
# ✔ LULUS: tidak ada overselling
```

Skrip membuat N siswa dan satu proyek berkuota K, menembakkan N `POST /projects/:id/claim` bersamaan,
memeriksa hasilnya, lalu menghapus data uji.

## Catatan desain

| Kebutuhan | Implementasi |
|---|---|
| Verifikasi HMAC | `TallySignatureGuard`: raw body (`rawBody: true`), `timingSafeEqual`; 401 jika salah/kosong |
| Idempotensi | `tally_submissions.submission_id UNIQUE` + `INSERT … ON CONFLICT DO NOTHING` dalam satu transaksi dengan insert proyek. Duplikat → 200 `duplicate` agar Tally berhenti retry |
| Anti oversell | `UPDATE projects SET taken_slots = taken_slots + 1 WHERE id=$1 AND status='open' AND taken_slots < max_slots RETURNING *`, lalu insert `allocations` dan set `full`, semuanya dalam satu transaksi. Ada juga `CHECK (taken_slots <= max_slots)` di DB |
| Batas proyek aktif | Baris `students` dikunci `SELECT … FOR UPDATE` sebelum menghitung alokasi aktif, jadi klik paralel dari siswa yang sama dijalankan berurutan. Ada juga partial unique index `(project_id, student_id) WHERE status='active'` |
| Kontak PIC | Disimpan di tabel terpisah `project_contacts`. Query board/detail memakai daftar kolom yang diizinkan (`publicProjectColumns`), dan hanya `myProjects()` (difilter alokasi milik siswa) serta admin yang melakukan join ke tabel tersebut |
| SSE + HTMX | `hx-ext="sse" sse-connect="/events/projects"`. Setiap kartu punya `sse-swap="project-<id>" hx-swap="outerHTML"`; grid punya `sse-swap="project-new" hx-swap="afterbegin"`. Server merender `partials/project-card.eta` **per koneksi**, sehingga tombol sesuai penonton ("Proyek Anda", "Ambil", "Penuh", atau "Batas tercapai") |
| Sesi | Cookie `fde_session` bertipe HTTP-only, signed (cookie-parser), `SameSite=Lax`, `Secure` di produksi, dan ada masa berlaku. `StudentGuard` memeriksa ulang `eligible` di DB pada setiap request |
| OTP | 6 digit `crypto.randomInt`, disimpan sebagai HMAC hash, berlaku 10 menit, maksimal 5 percobaan, sekali pakai (dikonsumsi secara atomik), boleh kirim ulang setelah 60 detik. Respons sama untuk email terdaftar maupun tidak, sehingga tidak bisa dipakai menebak email |
| Rilis terjadwal | `ReleaseScheduler` berjalan setiap 15 detik: `UPDATE … SET status='open' WHERE status='scheduled' AND release_at <= now() RETURNING *`. Aman untuk multi-instance. Input waktu di form admin dalam WIB |

## Docker

`Dockerfile` adalah build multi-stage: kompilasi TypeScript, lalu image runtime `node:22-alpine` berisi
`dist/`, `views/`, `public/`, `drizzle/`, dan dependensi produksi saja (±310 MB).
- Proses berjalan sebagai user `node` (bukan root).
- `HEALTHCHECK` memanggil `GET /healthz`, yang mengembalikan 200 bila DB terjangkau.
- `docker/entrypoint.sh` menjalankan migrasi (`dist/db/migrate.js`) sebelum aplikasi start.
  Matikan dengan `MIGRATE_ON_START=false` bila migrasi dijalankan sebagai job terpisah, misalnya bila ada banyak replika.

```bash
docker compose up -d --build app            # db + mailpit + app → http://localhost:3000
APP_PORT=3100 docker compose up -d app      # bila port 3000 dipakai `npm run start:dev`
DB_PORT=5434 APP_PORT=3100 docker compose up -d app   # bila 5433 juga bentrok
docker compose logs -f app
```

Service `app` membaca `.env`, tetapi beberapa nilai ditimpa:
- `NODE_ENV=production`, sehingga `/design` nonaktif, cookie sesi `Secure`, dan template di-cache.
- `DATABASE_URL` mengarah ke `db:5432`.
- `SMTP_HOST` mengarah ke `mailpit`.

Cookie `Secure` tetap jalan di `http://localhost` (browser menganggap localhost aman). Di server lain, jalankan
di belakang HTTPS dan set `APP_URL_DOCKER`/`APP_URL` ke URL publiknya. Seed data demo dijalankan dari host:
`DATABASE_URL=postgres://fde:fde@localhost:${DB_PORT:-5433}/fde npm run db:seed`.

Build image saja: `docker build -t fde-umkm .`, lalu jalankan dengan `--env-file` berisi konfigurasi produksi
(SMTP sungguhan, `SESSION_SECRET` ≥ 32 karakter, `TALLY_SIGNING_SECRET`, `DATABASE_URL`).

## Menuju produksi

- **Multi-instance**: `ProjectEventsBus` masih in-memory. Untuk lebih dari satu instance, teruskan event lewat
  Postgres `LISTEN/NOTIFY` atau Redis pub/sub ke subject yang sama. Load balancer juga harus mengizinkan
  koneksi SSE berumur panjang (heartbeat dikirim setiap 25 detik).
- **Tailwind**: layout memakai build browser dari CDN supaya tidak perlu bundler. Untuk produksi, ganti dengan
  Tailwind CLI (`npx @tailwindcss/cli -i ./src/styles.css -o ./public/app.css --minify`), lalu muat dari
  `/static/app.css`.
- Set `NODE_ENV=production` (cookie `Secure` + cache template Eta) dan jalankan di belakang HTTPS (image Docker sudah memakai `NODE_ENV=production`).
