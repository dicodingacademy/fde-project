/**
 * Form Tally "FDE UMKM: Pengajuan Use Case" sebagai JSON untuk Tally API (POST https://api.tally.so/forms).
 * Label pertanyaan diambil dari FORM_LABELS di mapper, jadi form dan pemetaan webhook selalu cocok.
 *
 *   npx tsx scripts/tally-form.ts              # tulis docs/tally-form.json (body request)
 *   TALLY_API_KEY=tly-… npx tsx scripts/tally-form.ts --create
 *                                              # buat form langsung di akun Tally (status DRAFT)
 *
 * API key: https://tally.so/settings/api-keys. Form dibuat sebagai DRAFT; periksa di editor Tally,
 * lalu publikasikan dan pasang webhook-nya (lihat docs/form-tally.md).
 */
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FORM_LABELS as L, SOLUTION_TYPES } from '../src/webhooks/tally.mapper';

type Block = { uuid: string; type: string; groupUuid: string; groupType: string; payload: Record<string, unknown> };
const blocks: Block[] = [];

/** UUID v4-format yang deterministik (dari seed) supaya JSON tidak berubah setiap kali digenerate. */
function uid(seed: string) {
  const h = createHash('sha256').update(`fde-tally:${seed}`).digest('hex').split('');
  h[12] = '4';
  h[16] = ((parseInt(h[16]!, 16) & 0x3) | 0x8).toString(16);
  const s = h.join('');
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20, 32)}`;
}
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function push(seed: string, type: string, groupType: string, payload: Record<string, unknown>, groupUuid?: string) {
  const uuid = uid(seed);
  blocks.push({ uuid, type, groupUuid: groupUuid ?? uuid, groupType, payload });
}

const formTitle = (title: string) => push('form-title', 'FORM_TITLE', 'TEXT', { title, html: esc(title) });
const text = (seed: string, html: string) => push(`text:${seed}`, 'TEXT', 'TEXT', { html });

let page = 0;
const PAGES = ['Tentang usaha', 'Permasalahan', 'Solusi yang diharapkan', 'Kontak PIC'];
function pageBreak() {
  page++;
  push(`page:${page}`, 'PAGE_BREAK', 'PAGE_BREAK', {
    index: page - 1,
    isFirst: page === 1,
    isLast: page === PAGES.length - 1,
    name: PAGES[page],
  });
}
function heading(name: string) {
  text(`heading:${name}`, `<h2>${esc(name)}</h2>`);
}

/** Pertanyaan = blok TITLE (label) diikuti blok input. */
function question(label: string, input: { type: string; required?: boolean; placeholder?: string; extra?: Record<string, unknown> }) {
  push(`title:${label}`, 'TITLE', 'QUESTION', { html: esc(label) });
  push(`input:${label}`, input.type, input.type, {
    isRequired: !!input.required,
    ...(input.placeholder !== undefined ? { placeholder: input.placeholder } : {}),
    ...input.extra,
  });
}

/** Pilihan (dropdown / pilihan ganda / checkbox): opsi berbagi groupUuid; pengaturan grup ikut di tiap opsi. */
function options(
  label: string,
  kind: 'DROPDOWN' | 'MULTIPLE_CHOICE' | 'CHECKBOXES',
  texts: readonly string[],
  opts: { required?: boolean; other?: boolean; minChoices?: number } = {},
) {
  push(`title:${label}`, 'TITLE', 'QUESTION', { html: esc(label) });
  const type = { DROPDOWN: 'DROPDOWN_OPTION', MULTIPLE_CHOICE: 'MULTIPLE_CHOICE_OPTION', CHECKBOXES: 'CHECKBOX' }[kind];
  const group = uid(`group:${label}`);
  const all = opts.other ? [...texts, 'Lainnya'] : [...texts];
  all.forEach((t, i) => {
    push(
      `option:${label}:${t}`,
      type,
      kind,
      {
        index: i,
        isFirst: i === 0,
        isLast: i === all.length - 1,
        text: t,
        isRequired: !!opts.required,
        ...(opts.other ? { hasOtherOption: true, isOtherOption: i === all.length - 1 } : {}),
        ...(opts.minChoices ? { hasMinChoices: true, minChoices: opts.minChoices } : {}),
      },
      group,
    );
  });
}

// ── Isi form (sama dengan docs/form-tally.md) ─────────────────────────────
formTitle('FDE UMKM: Pengajuan Use Case');
text(
  'intro',
  'Form ini untuk UMKM yang ingin permasalahannya diselesaikan peserta Dicoding Elite sebagai proyek. ' +
    'Data usaha akan ditampilkan ke peserta. Kontak PIC hanya dibagikan ke peserta yang proposalnya sudah disetujui tim Dicoding. ' +
    'Pengisian ±10 menit.',
);

heading(PAGES[0]!);
question(L.businessName, { type: 'INPUT_TEXT', required: true });
options(L.sector, 'DROPDOWN', ['Kuliner', 'Fashion & Kriya', 'Retail/Toko', 'Jasa', 'Pertanian & Perikanan', 'Kesehatan & Kecantikan', 'Pendidikan', 'Lainnya'], { required: true });
question(L.location, { type: 'INPUT_TEXT', required: true, placeholder: 'Contoh: Sleman' });
question(L.address, { type: 'TEXTAREA' });
question(L.since, { type: 'INPUT_NUMBER', placeholder: 'Contoh: 2015', extra: { hasMinNumber: true, minNumber: 1900, hasMaxNumber: true, maxNumber: 2100 } });
options(L.employees, 'MULTIPLE_CHOICE', ['1–5 orang', '6–20 orang', '21–50 orang', 'Lebih dari 50 orang']);
question(L.profile, { type: 'TEXTAREA', required: true, placeholder: 'Produk/jasa yang dijual, siapa pelanggannya, dan bagaimana cara berjualan saat ini.' });
question(L.photo, { type: 'FILE_UPLOAD', extra: { hasMultipleFiles: false, hasMaxFileSize: true, maxFileSize: 5, maxFileSizeUnit: 'MB' } });
text('photo-hint', 'Foto tempat usaha atau produk (JPG/PNG, maks. 5 MB). Ditampilkan sebagai banner di halaman proyek.');
options(L.pastPartner, 'MULTIPLE_CHOICE', ['Ya', 'Belum'], { required: true });

pageBreak();
heading(PAGES[1]!);
question(L.problem, { type: 'TEXTAREA', required: true, placeholder: 'Ceritakan dengan bahasa sehari-hari: apa yang terjadi dan kapan.' });
question(L.process, { type: 'TEXTAREA', required: true });
question(L.impact, { type: 'TEXTAREA', placeholder: 'Contoh: pesanan terlewat, waktu habis untuk rekap manual.' });
options(L.areas, 'CHECKBOXES', ['Operasional', 'Penjualan', 'Marketing', 'Customer Service', 'Inventory/Stok', 'Keuangan', 'Data & Reporting', 'Administrasi', 'Distribusi/Logistik'], { required: true });
options(L.tools, 'CHECKBOXES', ['WhatsApp', 'Excel/Google Sheets', 'Instagram/TikTok', 'Marketplace', 'Aplikasi kasir', 'Belum ada'], { other: true });

pageBreak();
heading(PAGES[2]!);
options(L.solutionType, 'MULTIPLE_CHOICE', [...SOLUTION_TYPES, 'Belum tahu'], { required: true });
question(L.needs, { type: 'TEXTAREA', required: true, placeholder: 'Satu kebutuhan per baris.' });
question(L.outcome, { type: 'TEXTAREA' });
question(L.integrations, { type: 'INPUT_TEXT', placeholder: 'Contoh: WhatsApp, Shopee, aplikasi kasir' });
question(L.dataAvailable, { type: 'TEXTAREA', placeholder: 'Contoh: foto produk, daftar harga, contoh laporan penjualan' });
question(L.sensitive, { type: 'TEXTAREA', placeholder: 'Contoh: data omzet, nomor pelanggan' });

pageBreak();
heading(PAGES[3]!);
question(L.picName, { type: 'INPUT_TEXT', required: true });
question(L.picRole, { type: 'INPUT_TEXT', placeholder: 'Contoh: Pemilik' });
question(L.whatsapp, { type: 'INPUT_PHONE_NUMBER', required: true, extra: { internationalFormat: true, defaultCountryCode: 'ID' } });
question(L.email, { type: 'INPUT_EMAIL', required: true });
question(L.contactTime, { type: 'INPUT_TEXT', placeholder: 'Contoh: Senin–Jumat, 09.00–16.00 WIB' });
options('Kesediaan PIC', 'CHECKBOXES', [
  'Bersedia dihubungi tim Dicoding',
  'Bersedia diwawancarai dan berdiskusi dengan peserta',
  'Bersedia mencoba prototype dan memberi masukan',
], { required: true, minChoices: 3 });
options('Persetujuan', 'CHECKBOXES', [
  'Saya setuju data usaha ditampilkan ke peserta Dicoding Elite, dan kontak PIC dibagikan ke peserta yang proposalnya disetujui.',
], { required: true });

const body = { status: 'DRAFT', blocks, settings: { language: 'id' } };

async function main() {
  const out = join(__dirname, '..', 'docs', 'tally-form.json');
  writeFileSync(out, JSON.stringify(body, null, 2) + '\n');
  console.log(`✔ ${blocks.length} blok ditulis ke docs/tally-form.json`);
  if (!process.argv.includes('--create')) return;

  const key = process.env.TALLY_API_KEY;
  if (!key) throw new Error('Isi TALLY_API_KEY (https://tally.so/settings/api-keys).');
  const res = await fetch('https://api.tally.so/forms', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => null)) as { id?: string; name?: string } | null;
  if (!res.ok) {
    console.error(`✘ Tally menolak (HTTP ${res.status}):`, JSON.stringify(json, null, 2));
    process.exit(1);
  }
  console.log(`✔ Form "${json?.name}" dibuat (DRAFT), id ${json?.id}. Buka di editor: https://tally.so/forms/${json?.id}/edit`);
}
main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
