# Form Tally: FDE UMKM, Pengajuan Use Case

Spesifikasi form Tally yang terhubung ke platform. Setiap jawaban punya tempat di brief proyek, jadi
admin hanya merapikan, bukan menyalin ulang dari payload mentah.

> **Label pertanyaan harus sama persis** dengan kolom "Label" di bawah (huruf besar/kecil dan tanda
> tanya di akhir boleh berbeda). Label dicocokkan oleh `src/webhooks/tally.mapper.ts` (`FORM_LABELS`).
> Kalau label diubah di Tally, ubah juga di sana.

## Membuat form secara otomatis

Tally tidak punya fitur impor JSON di editor, tapi form bisa dibuat lewat Tally API.
`docs/tally-form.json` adalah body request `POST https://api.tally.so/forms` yang dibangkitkan dari
label di mapper (`npm run tally:form`), dan sudah divalidasi terhadap skema OpenAPI resmi Tally.

```bash
TALLY_API_KEY=tly-xxxx npm run tally:form -- --create   # API key: https://tally.so/settings/api-keys
```

Form dibuat berstatus **DRAFT**. Buka di editor Tally, periksa tampilannya (terutama pembagian halaman dan
upload foto: batasi ke gambar), lalu **Publish** dan pasang webhook. Kalau form dibuat manual, ikuti tabel di bawah.

## Pengaturan form

- **Judul form:** FDE UMKM: Pengajuan Use Case
- **Teks pembuka:** Form ini untuk UMKM yang ingin permasalahannya diselesaikan peserta Dicoding Elite
  sebagai proyek. Data usaha akan ditampilkan ke peserta. Kontak PIC hanya dibagikan ke peserta yang
  proposalnya sudah disetujui tim Dicoding. Pengisian ±10 menit.
- **Webhook:** `https://<domain>/api/webhooks/tally`, dengan signing secret yang sama dengan `TALLY_SIGNING_SECRET`.
- **Tanpa logika percabangan.** Semua UMKM, baik mitra lama maupun baru, mengisi pertanyaan yang sama.

## Halaman 1: Tentang usaha

| Label | Tipe Tally | Wajib | Masuk ke |
|---|---|---|---|
| Nama UMKM | Short answer | ✓ | Nama UMKM |
| Bidang usaha | Dropdown: Kuliner, Fashion & Kriya, Retail/Toko, Jasa, Pertanian & Perikanan, Kesehatan & Kecantikan, Pendidikan, Lainnya | ✓ | Fakta usaha |
| Kota/Kabupaten | Short answer | ✓ | Lokasi |
| Alamat usaha | Long answer | | Kontak (terbuka setelah proposal disetujui) |
| Tahun berdiri | Number (1900–2026) | | Fakta usaha |
| Jumlah karyawan | Multiple choice: 1–5 orang, 6–20 orang, 21–50 orang, Lebih dari 50 orang | | Fakta usaha |
| Ceritakan singkat tentang usaha Anda | Long answer. Placeholder: produk/jasa, pelanggan, cara berjualan | ✓ | Tentang usaha |
| Foto usaha | File upload (gambar, 1 file, maks. 5 MB) | | Banner halaman detail (tanpa foto → motif batik) |
| Pernah menjadi mitra Dicoding sebelumnya? | Multiple choice: Ya, Belum | ✓ | Fakta usaha |

## Halaman 2: Permasalahan

| Label | Tipe Tally | Wajib | Masuk ke |
|---|---|---|---|
| Apa permasalahan utama yang ingin diselesaikan? | Long answer | ✓ | Kutipan "Masalah yang dihadapi" + ringkasan di kartu board |
| Bagaimana proses tersebut dilakukan saat ini? | Long answer | ✓ | Catatan di bawah kutipan masalah |
| Apa dampaknya bagi usaha Anda? | Long answer | | Catatan di bawah kutipan masalah |
| Area yang terdampak | Checkboxes: Operasional, Penjualan, Marketing, Customer Service, Inventory/Stok, Keuangan, Data & Reporting, Administrasi, Distribusi/Logistik | ✓ | Label di kartu board (maks. 4) |
| Tools yang sudah digunakan saat ini | Checkboxes: WhatsApp, Excel/Google Sheets, Instagram/TikTok, Marketplace, Aplikasi kasir, Belum ada (+ "Other") | | Fakta usaha |

## Halaman 3: Solusi yang diharapkan

| Label | Tipe Tally | Wajib | Masuk ke |
|---|---|---|---|
| Jenis solusi yang paling dibutuhkan | Multiple choice: Website/Company Profile, Toko Online/Katalog, Aplikasi Operasional, Dashboard & Laporan Data, Otomasi & AI, Belum tahu | ✓ | Kategori (filter board). "Belum tahu" → diisi admin |
| Sebutkan maksimal 3 kebutuhan utama dari solusi tersebut | Long answer. Placeholder: satu kebutuhan per baris | ✓ | "Yang perlu diselesaikan" (satu butir per baris) |
| Apa hasil atau perubahan yang diharapkan? | Long answer | | Butir terakhir "Yang perlu diselesaikan" |
| Aplikasi atau sistem yang perlu terhubung dengan solusi | Short answer | | Fakta usaha |
| Data atau contoh dokumen yang bisa dibagikan ke peserta | Long answer | | Fakta usaha |
| Data sensitif yang tidak boleh dibagikan ke peserta | Long answer | | Catatan kontak (hanya peserta yang proposalnya disetujui) |

Opsi "Jenis solusi" harus persis sama dengan `SOLUTION_TYPES` di mapper, karena nilainya langsung menjadi
kategori di board.

## Halaman 4: Kontak PIC

| Label | Tipe Tally | Wajib | Masuk ke |
|---|---|---|---|
| Nama PIC | Short answer | ✓ | Kontak |
| Jabatan PIC | Short answer. Placeholder: Pemilik | | Kontak |
| Nomor WhatsApp PIC | Phone number (default +62) | ✓ | Kontak |
| Email PIC | Email | ✓ | Kontak |
| Waktu terbaik untuk dihubungi | Short answer. Placeholder: Senin–Jumat, 09.00–16.00 WIB | | Kontak ("bersedia dihubungi …") |
| Kesediaan PIC | Checkboxes, wajib, **minimal 3 pilihan** (semua): Bersedia dihubungi tim Dicoding · Bersedia diwawancarai dan berdiskusi dengan peserta · Bersedia mencoba prototype dan memberi masukan | ✓ | Tidak disimpan (syarat pengajuan) |
| Persetujuan | Checkbox wajib: "Saya setuju data usaha ditampilkan ke peserta Dicoding Elite, dan kontak PIC dibagikan ke peserta yang proposalnya disetujui." | ✓ | Tidak disimpan |

## Yang dihapus dari form lama

- **Percabangan mitra lama/baru.** Pertanyaannya ganda dan membingungkan pemetaan. Diganti satu pertanyaan
  "Pernah menjadi mitra Dicoding sebelumnya?".
- **Alasan tidak bersedia.** Form ini khusus untuk UMKM yang bersedia. UMKM yang belum bersedia cukup
  dihubungi tim program di luar form.
- **"Apakah use case sebelumnya masih relevan" dan "perubahan scope".** Use case lama diajukan ulang
  sebagai pengajuan baru.

## Menguji

```bash
npm run tally:test     # mengirim submission contoh dengan label di atas ke server lokal
```

Lalu buka **Kurasi submission** di admin. Proyek baru muncul sebagai draft dengan brief yang sudah terisi.
Field yang tidak dikenali tidak hilang: payload mentah selalu tersimpan di `tally_submissions.raw_payload`.
