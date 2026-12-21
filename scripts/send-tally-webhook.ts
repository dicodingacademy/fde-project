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

const payload = {
  eventId: randomUUID(),
  eventType: 'FORM_RESPONSE',
  createdAt: new Date().toISOString(),
  data: {
    responseId: submissionId,
    submissionId,
    respondentId: 'resp_demo',
    formId: 'form_demo',
    formName: 'Pendaftaran UMKM – Program FDE',
    createdAt: new Date().toISOString(),
    fields: [
      { key: 'question_1', label: 'Nama Usaha', type: 'INPUT_TEXT', value: `Batik Lestari ${submissionId.slice(-4)}` },
      { key: 'question_2', label: 'Nama PIC / Pemilik', type: 'INPUT_TEXT', value: 'Ibu Lestari' },
      { key: 'question_3', label: 'Nomor WhatsApp', type: 'INPUT_PHONE_NUMBER', value: '+6281298765432' },
      { key: 'question_4', label: 'Email', type: 'INPUT_EMAIL', value: 'lestari@example.com' },
      {
        key: 'question_5',
        label: 'Kategori Usaha',
        type: 'MULTIPLE_CHOICE',
        value: ['opt_fashion'],
        options: [
          { id: 'opt_kuliner', text: 'Kuliner' },
          { id: 'opt_fashion', text: 'Fashion & Kriya' },
        ],
      },
      { key: 'question_6', label: 'Kota / Kabupaten', type: 'INPUT_TEXT', value: 'Pekalongan' },
      { key: 'question_7', label: 'Alamat Usaha', type: 'TEXTAREA', value: 'Jl. Batik No. 7, Pekalongan' },
      { key: 'question_8', label: 'Ceritakan singkat tentang usaha Anda', type: 'TEXTAREA', value: 'Produsen batik tulis sejak 2010.' },
      { key: 'question_9', label: 'Masalah utama yang dihadapi', type: 'TEXTAREA', value: 'Penjualan hanya offline, stok sering tidak tercatat.' },
      { key: 'question_10', label: 'Kebutuhan digital yang diharapkan', type: 'TEXTAREA', value: 'Toko online sederhana + pencatatan stok.' },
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
