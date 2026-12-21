import type { TallyField, TallyWebhookPayload } from './tally.types';

/**
 * Pemetaan label pertanyaan form Tally → kolom database.
 * Sesuaikan regex dengan label di form Anda. Field yang tidak cocok tetap aman di raw_payload.
 */
const RULES: Array<{ target: keyof MappedSubmission; test: (f: TallyField, label: string) => boolean }> = [
  { target: 'title', test: (_, l) => /judul|nama proyek/.test(l) },
  { target: 'picName', test: (_, l) => /nama (pic|pemilik|penanggung|kontak|lengkap|anda)/.test(l) },
  { target: 'businessName', test: (_, l) => /nama (usaha|umkm|bisnis|toko|brand|merek)/.test(l) },
  {
    target: 'whatsapp',
    test: (f, l) => f.type === 'INPUT_PHONE_NUMBER' || /whats ?app|\bwa\b|no(mor)?\.? ?(hp|telepon|telp|ponsel)/.test(l),
  },
  { target: 'email', test: (f, l) => f.type === 'INPUT_EMAIL' || /e-?mail/.test(l) },
  { target: 'category', test: (_, l) => /kategori|bidang|sektor|jenis usaha/.test(l) },
  { target: 'address', test: (_, l) => /alamat/.test(l) },
  { target: 'location', test: (_, l) => /kota|kabupaten|lokasi|domisili|provinsi/.test(l) },
  { target: 'problem', test: (_, l) => /masalah|tantangan|kendala/.test(l) },
  { target: 'needs', test: (_, l) => /kebutuhan|harapan|solusi|ingin dibuat|ingin dibantu/.test(l) },
  { target: 'summary', test: (_, l) => /ringkasan|deskripsi (singkat )?usaha|tentang usaha/.test(l) },
  { target: 'bannerUrl', test: (f, l) => f.type === 'FILE_UPLOAD' && /foto|gambar|banner|logo|dokumentasi/.test(l) },
];

export interface MappedSubmission {
  title: string | null;
  businessName: string | null;
  category: string | null;
  location: string | null;
  summary: string | null;
  problem: string | null;
  needs: string | null;
  picName: string | null;
  whatsapp: string | null;
  email: string | null;
  address: string | null;
  bannerUrl: string | null; // URL file pertama dari pertanyaan unggah foto (https saja, dicek saat insert)
}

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

function firstFileUrl(f: TallyField): string | null {
  const first = Array.isArray(f.value) ? f.value[0] : null;
  return first && typeof first === 'object' && 'url' in first ? String((first as { url: string }).url) : null;
}

export function mapTallySubmission(payload: TallyWebhookPayload): MappedSubmission {
  const out: MappedSubmission = {
    title: null,
    businessName: null,
    category: null,
    location: null,
    summary: null,
    problem: null,
    needs: null,
    picName: null,
    whatsapp: null,
    email: null,
    address: null,
    bannerUrl: null,
  };
  for (const field of payload.data.fields ?? []) {
    const label = (field.label ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
    const rule = RULES.find((r) => out[r.target] === null && r.test(field, label));
    if (rule) out[rule.target] = rule.target === 'bannerUrl' ? firstFileUrl(field) : fieldValueToText(field);
  }
  return out;
}
