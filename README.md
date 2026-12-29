# Platform Pemilihan Proyek FDE UMKM

UMKM mengirim studi kasus lewat form Tally, admin mengkurasinya menjadi brief, lalu peserta berebut slot,
mengirim proposal, dan setelah disetujui mendapat kontak PIC UMKM.

**Stack:** NestJS 12, Eta, HTMX + SSE, PostgreSQL + Drizzle.

## Menjalankan

Prasyarat: Node.js ≥ 20.19 dan Docker.

```bash
npm install
cp .env.example .env     # isi SESSION_SECRET & TALLY_SIGNING_SECRET
npm run db:up            # Postgres (:5433) + Mailpit (:8025)
npm run db:migrate
npm run db:seed          # admin + 3 siswa demo + proyek demo
npm run start:dev        # http://localhost:3000
```

Login di `/auth/login` dengan `siswa1@example.com` atau email admin. Kode OTP masuk ke Mailpit di http://localhost:8025.

Dengan Docker: `docker compose up -d --build app`. Migrasi berjalan otomatis saat container start.

## Deploy produksi

GitHub Actions (`.github/workflows/ci.yml`) mengecek kode, membangun image, dan menjalankan smoke test di setiap PR.
Push ke `main` mengirim image ke `ghcr.io/dicodingacademy/fde-project` (`latest`, `sha-<commit>`), dan tag `v1.2.3` menambah `1.2.3`.

Di server cukup `docker-compose.prod.yml` dan `.env.prod` (salin dari `.env.prod.example`):

```bash
docker login ghcr.io       # sekali, pakai token dengan scope read:packages (tidak perlu bila package publik)
docker compose -f docker-compose.prod.yml --env-file .env.prod up -d
```

Untuk memperbarui server: `docker compose -f docker-compose.prod.yml --env-file .env.prod pull app && docker compose -f docker-compose.prod.yml --env-file .env.prod up -d app`.
Untuk rollback, isi `APP_VERSION` dengan tag sebelumnya (mis. `sha-abc1234`) lalu jalankan ulang.

Aplikasi hanya terbuka di `127.0.0.1`, jadi pasang reverse proxy HTTPS di depannya.

## Alur

| Peran | Yang dilakukan |
|---|---|
| UMKM | Mengisi form Tally, lalu brief masuk sebagai draft |
| Admin (`ADMIN_EMAILS`) | Kurasi dan rilis proyek, review proposal, kelola alokasi dan peserta |
| Siswa (whitelist) | Klaim slot di `/projects`, kirim proposal di `/my-projects` |

```mermaid
flowchart TD
  A[UMKM mengisi form Tally] --> B[Brief masuk sebagai draft]
  B --> C[Admin kurasi lalu rilis, langsung atau terjadwal]
  C --> D[Siswa klaim slot]
  D --> E{Proposal terkirim dalam 3 jam?}
  E -- Tidak --> X[Slot dilepas otomatis]
  E -- Ya --> F{Review admin}
  F -- Revisi --> G{Revisi terkirim dalam 24 jam?}
  G -- Ya --> F
  G -- Tidak --> X
  F -- Tolak --> X
  F -- Setuju --> H[Kontak PIC dan grup koordinasi terbuka di Proyek saya]
  X --> D
```

Klaim bersifat atomik, jadi slot tidak pernah terisi melebihi kuotanya. Slot yang dilepas kembali ke board dan bisa diklaim siswa lain.

## Konfigurasi penting

| Variabel | Fungsi |
|---|---|
| `DATABASE_URL`, `SESSION_SECRET` | Database dan cookie sesi |
| `TALLY_SIGNING_SECRET` | Verifikasi webhook Tally |
| `ADMIN_EMAILS` | Daftar akun admin |
| `SMTP_*`, `MAIL_FROM` | Email (dev memakai Mailpit) |
| `GOOGLE_CLIENT_ID/SECRET` | Login Google (opsional) |
| `PROPOSAL_WINDOW_HOURS`, `REVISION_WINDOW_HOURS` | Tenggat proposal (3 jam) dan revisi (24 jam) |

Daftar lengkapnya ada di `.env.example`.

## Perintah lain

| Perintah | Fungsi |
|---|---|
| `npm run tally:test` | Kirim webhook Tally simulasi |
| `npm run test:race` | Uji rebutan klaim bersamaan |
| `npm run db:generate` | Buat migrasi setelah mengubah `src/db/schema.ts` |
| `npm run typecheck` | Cek tipe |

Pertanyaan form Tally dan pemetaannya ke brief proyek: [docs/form-tally.md](docs/form-tally.md).

Untuk menghubungkan Tally sungguhan, endpoint `/api/webhooks/tally` harus bisa diakses publik, misalnya lewat `npx cloudflared tunnel --url http://localhost:3000`.

## Integrasi pihak luar

REST API (`/api/v1`) dan webhook keluar dikelola admin di `/admin/integrations`. Dokumentasi untuk mitra ada di `/docs/api` (OpenAPI: `/docs/api/openapi.json`).

## Struktur

```
src/        modul NestJS (auth, projects, proposals, admin, webhooks, notifications, uploads)
views/      template Eta (layouts, pages, partials, components)
public/     CSS
drizzle/    migrasi SQL
scripts/    seed dan skrip uji
```
