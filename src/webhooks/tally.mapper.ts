import type { MappedSubmission, TallyField, TallyWebhookPayload } from './tally.types';

/**
 * Label pertanyaan form Tally "FDE UMKM: Pengajuan Use Case" (spesifikasi: docs/form-tally.md).
 * Dicocokkan persis setelah dinormalisasi (huruf kecil, spasi tunggal, tanpa ?/:/* di akhir).
 * Mengubah label di Tally = mengubah konstanta ini juga.
 */
export const FORM_LABELS = {
  businessName: 'Nama UMKM',
  sector: 'Bidang usaha',
  location: 'Kota/Kabupaten',
  address: 'Alamat usaha',
  since: 'Tahun berdiri',
  employees: 'Jumlah karyawan',
  profile: 'Ceritakan singkat tentang usaha Anda',
  photo: 'Foto usaha',
  pastPartner: 'Pernah menjadi mitra Dicoding sebelumnya?',
  problem: 'Apa permasalahan utama yang ingin diselesaikan?',
  process: 'Bagaimana proses tersebut dilakukan saat ini?',
  impact: 'Apa dampaknya bagi usaha Anda?',
  areas: 'Area yang terdampak',
  tools: 'Tools yang sudah digunakan saat ini',
  solutionType: 'Jenis solusi yang paling dibutuhkan',
  needs: 'Sebutkan maksimal 3 kebutuhan utama dari solusi tersebut',
  outcome: 'Apa hasil atau perubahan yang diharapkan?',
  integrations: 'Aplikasi atau sistem yang perlu terhubung dengan solusi',
  dataAvailable: 'Data atau contoh dokumen yang bisa dibagikan ke peserta',
  sensitive: 'Data sensitif yang tidak boleh dibagikan ke peserta',
  picName: 'Nama PIC',
  picRole: 'Jabatan PIC',
  whatsapp: 'Nomor WhatsApp PIC',
  email: 'Email PIC',
  contactTime: 'Waktu terbaik untuk dihubungi',
} as const;
type FormKey = keyof typeof FORM_LABELS;

/** Pilihan "Jenis solusi" = kategori di board. "Belum tahu" → kategori diisi admin saat kurasi. */
export const SOLUTION_TYPES = [
  'Website/Company Profile',
  'Toko Online/Katalog',
  'Aplikasi Operasional',
  'Dashboard & Laporan Data',
  'Otomasi & AI',
] as const;

const normalize = (label: string | null | undefined) =>
  (label ?? '').toLowerCase().replace(/\s+/g, ' ').trim().replace(/[\s?:*.]+$/, '');
const LABEL_TO_KEY = new Map(Object.entries(FORM_LABELS).map(([k, l]) => [normalize(l), k as FormKey]));

/**
 * Cadangan untuk form lain/lama: pencocokan pola pada label, hanya untuk kolom yang belum terisi.
 * Jawaban pilihan (Ya/Tidak, checkbox) tidak pernah dipakai sebagai isi teks, kecuali untuk kategori.
 */
const FALLBACK: Array<{ target: keyof MappedSubmission; choice?: true; test: (f: TallyField, label: string) => boolean }> = [
  { target: 'picName', test: (_, l) => /nama (pic|pemilik|penanggung|kontak|lengkap|anda)/.test(l) },
  { target: 'businessName', test: (_, l) => /nama (usaha|umkm|bisnis|toko|brand|merek)/.test(l) },
  {
    target: 'whatsapp',
    test: (f, l) => f.type === 'INPUT_PHONE_NUMBER' || /whats ?app|\bwa\b|no(mor)?\.? ?(hp|telepon|telp|ponsel)/.test(l),
  },
  { target: 'email', test: (f, l) => f.type === 'INPUT_EMAIL' || /e-?mail/.test(l) },
  { target: 'category', choice: true, test: (_, l) => /kategori|jenis solusi/.test(l) },
  { target: 'address', test: (_, l) => /alamat/.test(l) },
  { target: 'location', test: (_, l) => /kota|kabupaten|lokasi|domisili|provinsi/.test(l) },
  { target: 'problem', test: (_, l) => /masalah|tantangan|kendala/.test(l) },
  { target: 'needs', test: (_, l) => /kebutuhan|harapan|solusi|ingin dibuat|ingin dibantu/.test(l) },
  { target: 'profile', test: (_, l) => /ringkasan|deskripsi (singkat )?usaha|tentang usaha/.test(l) },
];
const CHOICE_TYPES = new Set(['MULTIPLE_CHOICE', 'CHECKBOXES', 'DROPDOWN', 'MULTI_SELECT', 'RANKING', 'LINEAR_SCALE', 'RATING']);

export function fieldValueToText(f: TallyField): string | null {
  const v = f.value;
  if (v === null || v === undefined || v === '') return null;
  if (Array.isArray(v)) {
    // Pilihan ganda/checkbox/dropdown → id opsi; terjemahkan ke teks opsi.
    const texts = v.map((item) => {
      if (typeof item === 'string') return f.options?.find((o) => o.id === item)?.text ?? item;
      if (item && typeof item === 'object' && 'url' in item) return String((item as { url: string }).url); // file upload
      return String(item);
    });
    return texts.join(', ') || null;
  }
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v).trim() || null;
}

/** Teks opsi terpilih (checkbox/pilihan ganda) sebagai array. */
function choiceTexts(f: TallyField): string[] {
  if (!Array.isArray(f.value)) return fieldValueToText(f) ? [fieldValueToText(f)!] : [];
  return f.value
    .map((id) => (typeof id === 'string' ? (f.options?.find((o) => o.id === id)?.text ?? id) : null))
    .filter((t): t is string => !!t && t.trim() !== '')
    .map((t) => t.trim());
}

function firstFileUrl(f: TallyField): string | null {
  const first = Array.isArray(f.value) ? f.value[0] : null;
  return first && typeof first === 'object' && 'url' in first ? String((first as { url: string }).url) : null;
}

/** Potong di batas kalimat/kata untuk ringkasan kartu board. */
function clip(text: string, max = 180) {
  const t = text.replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const sentence = t.slice(0, max).match(/^.*[.!?](?=\s|$)/)?.[0];
  if (sentence && sentence.length > max * 0.5) return sentence;
  return t.slice(0, max).replace(/\s+\S*$/, '') + '…';
}

export function mapTallySubmission(payload: TallyWebhookPayload): MappedSubmission {
  const out: MappedSubmission = {
    title: null,
    businessName: null,
    category: null,
    location: null,
    summary: null,
    profile: null,
    problem: null,
    problemNote: null,
    needs: null,
    tags: [],
    businessFacts: null,
    picName: null,
    picRole: null,
    whatsapp: null,
    email: null,
    address: null,
    notes: null,
    bannerUrl: null,
  };

  // 1. Form resmi: label persis. Field per-opsi checkbox ("Area yang terdampak (Penjualan)") tidak cocok → diabaikan.
  const form = new Map<FormKey, TallyField>();
  for (const f of payload.data.fields ?? []) {
    const key = LABEL_TO_KEY.get(normalize(f.label));
    if (key && !form.has(key)) form.set(key, f);
  }
  const text = (k: FormKey) => (form.has(k) ? fieldValueToText(form.get(k)!) : null);
  const choices = (k: FormKey) => (form.has(k) ? choiceTexts(form.get(k)!) : []);

  if (form.size) {
    out.businessName = text('businessName');
    out.location = text('location');
    out.address = text('address');
    out.profile = text('profile');
    out.problem = text('problem');
    out.picName = text('picName');
    out.whatsapp = text('whatsapp');
    out.email = text('email');
    out.bannerUrl = form.has('photo') ? firstFileUrl(form.get('photo')!) : null;

    const solution = choices('solutionType')[0] ?? null;
    out.category = solution && (SOLUTION_TYPES as readonly string[]).includes(solution) ? solution : null;
    out.tags = choices('areas').slice(0, 4);

    // Konteks masalah → catatan di bawah kutipan masalah (admin merapikan saat kurasi).
    const process = text('process');
    const impact = text('impact');
    out.problemNote = [process && `Proses saat ini: ${process}`, impact && `Dampak: ${impact}`].filter(Boolean).join(' ') || null;

    // Tujuan solusi: satu kebutuhan per baris, lalu hasil yang diharapkan sebagai butir terakhir.
    const needs = text('needs');
    const outcome = text('outcome');
    out.needs = [needs, outcome && `Hasil yang diharapkan: ${outcome.replace(/\s*\n\s*/g, ' ')}`].filter(Boolean).join('\n') || null;

    const facts: [string, string | null][] = [
      ['Bidang usaha', choices('sector').join(', ') || null],
      ['Berdiri sejak', text('since')],
      ['Jumlah karyawan', choices('employees').join(', ') || null],
      ['Tools saat ini', choices('tools').join(', ') || null],
      ['Perlu terhubung dengan', text('integrations')],
      ['Data tersedia', text('dataAvailable')],
      ['Mitra Dicoding sebelumnya', choices('pastPartner').join(', ') || null],
    ];
    out.businessFacts =
      facts
        .filter(([, v]) => v)
        .map(([l, v]) => `${l}: ${v!.replace(/\s*\n\s*/g, '; ')}`)
        .join('\n') || null;

    const role = text('picRole');
    const time = text('contactTime');
    out.picRole = [role, time && `bersedia dihubungi ${time}`].filter(Boolean).join(' · ') || null;
    const sensitive = text('sensitive');
    out.notes = sensitive ? `Data yang tidak boleh diminta atau dibagikan: ${sensitive}` : null;
  }

  // 2. Cadangan pola label untuk kolom yang masih kosong (form lama/lain).
  for (const field of payload.data.fields ?? []) {
    if (typeof field.value === 'boolean') continue; // field per-opsi checkbox
    const label = normalize(field.label);
    if (LABEL_TO_KEY.has(label)) continue; // sudah ditangani oleh pemetaan form resmi
    if (out.bannerUrl === null && field.type === 'FILE_UPLOAD' && /foto|gambar|banner|logo|dokumentasi/.test(label)) {
      out.bannerUrl = firstFileUrl(field);
      continue;
    }
    const isChoice = CHOICE_TYPES.has(field.type);
    const rule = FALLBACK.find((r) => out[r.target] === null && (!isChoice || r.choice) && r.test(field, label));
    if (rule) (out as unknown as Record<string, unknown>)[rule.target] = fieldValueToText(field);
  }

  out.summary = out.problem ? clip(out.problem) : out.profile ? clip(out.profile) : null;
  return out;
}
