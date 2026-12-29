import { BadRequestException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/** Folder unggahan. Produksi/Docker: volume di /app/uploads. Disajikan di /uploads/. */
export const UPLOAD_DIR = process.env.UPLOAD_DIR || join(__dirname, '..', '..', 'uploads');
const BANNER_DIR = join(UPLOAD_DIR, 'banners');
export const BANNER_MAX_BYTES = 5 * 1024 * 1024;
const LOCAL_BANNER = /^\/uploads\/banners\/([0-9a-f-]{36}\.(?:jpg|png|webp))$/;

/** Kenali gambar dari byte awal (magic number), bukan dari nama file / Content-Type kiriman browser. */
function detectImage(buf: Buffer): 'jpg' | 'png' | 'webp' | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return null;
}

export async function ensureUploadDir() {
  await mkdir(BANNER_DIR, { recursive: true });
}

/** Simpan foto banner → URL publik relatif. Nama file acak (UUID), bukan nama asli dari pengguna. */
export async function saveBanner(file?: { buffer: Buffer; size: number }): Promise<string> {
  if (!file?.buffer?.length) throw new BadRequestException('Pilih file foto terlebih dahulu.');
  if (file.size > BANNER_MAX_BYTES) throw new BadRequestException('Ukuran foto maksimal 5 MB.');
  const ext = detectImage(file.buffer);
  if (!ext) throw new BadRequestException('Format foto harus JPG, PNG, atau WebP.');
  await ensureUploadDir();
  const name = `${randomUUID()}.${ext}`;
  await writeFile(join(BANNER_DIR, name), file.buffer, { flag: 'wx' });
  return `/uploads/banners/${name}`;
}

/** Host yang boleh diunduh server (cegah SSRF). Default: penyimpanan file Tally. */
function downloadHosts(): string[] {
  return (process.env.BANNER_DOWNLOAD_HOSTS || 'storage.tally.so')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * Unduh foto dari URL Tally ke folder unggahan kita, karena URL file Tally bisa bertoken/kedaluwarsa.
 * Hanya https, hanya host di BANNER_DOWNLOAD_HOSTS, tanpa redirect, maks 5 MB, isi harus gambar.
 * Gagal → null (pemanggil tetap memakai URL asli; browser jatuh ke motif bawaan bila rusak).
 */
export async function downloadBanner(url: string, timeoutMs = 10_000): Promise<string | null> {
  const safe = safeRemoteImageUrl(url);
  if (!safe || !downloadHosts().includes(new URL(safe).hostname.toLowerCase())) return null;
  try {
    const res = await fetch(safe, { redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok || !res.body) return null;
    if (Number(res.headers.get('content-length') ?? 0) > BANNER_MAX_BYTES) return null;
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      size += chunk.byteLength;
      if (size > BANNER_MAX_BYTES) return null;
      chunks.push(Buffer.from(chunk));
    }
    const buffer = Buffer.concat(chunks);
    return await saveBanner({ buffer, size });
  } catch {
    return null;
  }
}

/** Hapus file banner lokal lama. URL eksternal (Tally) dan path lain diabaikan. */
export async function removeBanner(url?: string | null) {
  const m = url?.match(LOCAL_BANNER);
  if (!m) return;
  await unlink(join(BANNER_DIR, m[1]!)).catch(() => undefined);
}

/** URL banner dari luar (mis. file upload Tally): hanya https. */
export function safeRemoteImageUrl(raw?: string | null): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw.trim());
    return u.protocol === 'https:' ? u.toString() : null;
  } catch {
    return null;
  }
}
