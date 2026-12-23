/**
 * Simulasi webhook Tally ke server lokal (signature HMAC-SHA256 base64 seperti Tally asli).
 *
 *   npm run tally:test                     # kirim 1 submission baru
 *   npm run tally:test -- --repeat 3       # kirim payload SAMA 3x → uji idempotensi
 *   npm run tally:test -- --bad-signature  # harus ditolak 401
 *   npm run tally:test -- --submission abc123
 */
import 'dotenv/config';
import { createHmac, randomUUID } from 'node:crypto';

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);
const opt = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};

const url = opt('url') ?? `http://localhost:${process.env.PORT ?? 3000}/api/webhooks/tally`;
const secret = process.env.TALLY_SIGNING_SECRET ?? '';
const submissionId = opt('submission') ?? `sub_${randomUUID().slice(0, 8)}`;
const repeat = Number(opt('repeat') ?? 1);

type Field = { key: string; label: string; type: string; value: unknown; options?: { id: string; text: string }[] };
const opts = (key: string, texts: string[]) => texts.map((text, i) => ({ id: `${key}_${i}`, text }));
/** Pilihan tunggal/dropdown: value = array id opsi terpilih. */
function choice(key: string, label: string, type: string, texts: string[], picked: string[]): Field {
  const options = opts(key, texts);
  return { key, label, type, options, value: options.filter((o) => picked.includes(o.text)).map((o) => o.id) };
}
/** Checkbox: field utama + satu field boolean per opsi, seperti kiriman Tally sebenarnya. */
function checkboxes(key: string, label: string, texts: string[], picked: string[]): Field[] {
  const main = choice(key, label, 'CHECKBOXES', texts, picked);
  return [main, ...main.options!.map((o) => ({ key: `${key}_${o.id}`, label: `${label} (${o.text})`, type: 'CHECKBOXES', value: picked.includes(o.text) }))];
}

const payload = {
  eventId: randomUUID(),
  eventType: 'FORM_RESPONSE',
  createdAt: new Date().toISOString(),
  data: {
    responseId: submissionId,
    submissionId,
    respondentId: 'resp_demo',
    formId: 'form_demo',
    formName: 'FDE UMKM: Pengajuan Use Case',
    createdAt: new Date().toISOString(),
    // Sama dengan form resmi (docs/form-tally.md). Checkbox dikirim Tally sebagai field utama
    // (array id opsi) + satu field boolean per opsi, seperti di bawah.
    fields: [
      { key: 'q_nama', label: 'Nama UMKM', type: 'INPUT_TEXT', value: `Batik Lestari ${submissionId.slice(-4)}` },
      choice('q_bidang', 'Bidang usaha', 'DROPDOWN', ['Kuliner', 'Fashion & Kriya', 'Retail/Toko'], ['Fashion & Kriya']),
      { key: 'q_kota', label: 'Kota/Kabupaten', type: 'INPUT_TEXT', value: 'Pekalongan' },
      { key: 'q_alamat', label: 'Alamat usaha', type: 'TEXTAREA', value: 'Jl. Batik No. 7, Pekalongan' },
      { key: 'q_tahun', label: 'Tahun berdiri', type: 'INPUT_NUMBER', value: 2010 },
      choice('q_karyawan', 'Jumlah karyawan', 'MULTIPLE_CHOICE', ['1–5 orang', '6–20 orang', '21–50 orang', 'Lebih dari 50 orang'], ['6–20 orang']),
      { key: 'q_profil', label: 'Ceritakan singkat tentang usaha Anda', type: 'TEXTAREA', value: 'Produsen batik tulis Pekalongan sejak 2010 dengan 12 pengrajin. Menjual kain dan kemeja batik ke pelanggan tetap dan reseller.' },
      { key: 'q_foto', label: 'Foto usaha', type: 'FILE_UPLOAD', value: null },
      choice('q_mitra', 'Pernah menjadi mitra Dicoding sebelumnya?', 'MULTIPLE_CHOICE', ['Ya', 'Belum'], ['Belum']),
      { key: 'q_masalah', label: 'Apa permasalahan utama yang ingin diselesaikan?', type: 'TEXTAREA', value: 'Penjualan masih lewat WhatsApp dan pameran, sehingga pesanan sering tercecer dan stok kain tidak tercatat. Pelanggan luar kota sulit melihat katalog terbaru.' },
      { key: 'q_proses', label: 'Bagaimana proses tersebut dilakukan saat ini?', type: 'TEXTAREA', value: 'Pesanan dicatat manual di buku, foto produk dikirim satu per satu lewat WhatsApp.' },
      { key: 'q_dampak', label: 'Apa dampaknya bagi usaha Anda?', type: 'TEXTAREA', value: 'Beberapa pesanan terlewat setiap bulan dan stok sering selisih saat dicek.' },
      ...checkboxes('q_area', 'Area yang terdampak', ['Operasional', 'Penjualan', 'Marketing', 'Inventory/Stok'], ['Penjualan', 'Inventory/Stok']),
      ...checkboxes('q_tools', 'Tools yang sudah digunakan saat ini', ['WhatsApp', 'Excel/Google Sheets', 'Instagram/TikTok', 'Belum ada'], ['WhatsApp', 'Instagram/TikTok']),
      choice('q_solusi', 'Jenis solusi yang paling dibutuhkan', 'MULTIPLE_CHOICE', ['Website/Company Profile', 'Toko Online/Katalog', 'Aplikasi Operasional', 'Dashboard & Laporan Data', 'Otomasi & AI', 'Belum tahu'], ['Toko Online/Katalog']),
      { key: 'q_kebutuhan', label: 'Sebutkan maksimal 3 kebutuhan utama dari solusi tersebut', type: 'TEXTAREA', value: '1. Katalog produk online yang mudah diperbarui\n2. Pencatatan pesanan\n3. Stok kain otomatis berkurang saat ada pesanan' },
      { key: 'q_hasil', label: 'Apa hasil atau perubahan yang diharapkan?', type: 'TEXTAREA', value: 'Tidak ada lagi pesanan terlewat dan pelanggan bisa memesan tanpa menunggu balasan chat.' },
      { key: 'q_integrasi', label: 'Aplikasi atau sistem yang perlu terhubung dengan solusi', type: 'INPUT_TEXT', value: 'WhatsApp' },
      { key: 'q_data', label: 'Data atau contoh dokumen yang bisa dibagikan ke peserta', type: 'TEXTAREA', value: 'Foto produk dan daftar harga' },
      { key: 'q_sensitif', label: 'Data sensitif yang tidak boleh dibagikan ke peserta', type: 'TEXTAREA', value: 'Data omzet dan nomor pelanggan' },
      { key: 'q_pic', label: 'Nama PIC', type: 'INPUT_TEXT', value: 'Ibu Lestari' },
      { key: 'q_jabatan', label: 'Jabatan PIC', type: 'INPUT_TEXT', value: 'Pemilik' },
      { key: 'q_wa', label: 'Nomor WhatsApp PIC', type: 'INPUT_PHONE_NUMBER', value: '+6281298765432' },
      { key: 'q_email', label: 'Email PIC', type: 'INPUT_EMAIL', value: 'lestari@example.com' },
      { key: 'q_waktu', label: 'Waktu terbaik untuk dihubungi', type: 'INPUT_TEXT', value: 'Senin–Jumat, 09.00–16.00 WIB' },
      ...checkboxes('q_sedia', 'Kesediaan PIC', ['Bersedia dihubungi tim Dicoding', 'Bersedia diwawancarai dan berdiskusi dengan peserta', 'Bersedia mencoba prototype dan memberi masukan'], ['Bersedia dihubungi tim Dicoding', 'Bersedia diwawancarai dan berdiskusi dengan peserta', 'Bersedia mencoba prototype dan memberi masukan']),
    ],
  },
};

async function main() {
  if (!secret) throw new Error('TALLY_SIGNING_SECRET kosong di .env');
  const body = JSON.stringify(payload);
  const signature = flag('bad-signature')
    ? createHmac('sha256', 'salah').update(body).digest('base64')
    : createHmac('sha256', secret).update(body).digest('base64');

  for (let i = 1; i <= repeat; i++) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'tally-signature': signature },
      body,
    });
    console.log(`#${i} → ${res.status}`, await res.text());
  }
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
