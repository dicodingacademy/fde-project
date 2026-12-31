import type { Request } from 'express';

/**
 * Rate limit jendela tetap, in-memory per proses (cukup untuk satu replika; lihat docker-compose.prod.yml).
 * Dipakai untuk endpoint publik yang mahal atau sensitif (mis. kirim/verifikasi OTP).
 */
export class FixedWindowLimiter {
  private readonly hits = new Map<string, { start: number; count: number }>();
  private lastSweep = Date.now();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
  ) {}

  /** Catat satu hit. `ok: false` bila kuota jendela ini sudah habis. */
  take(key: string): { ok: boolean; retryAfterSec: number } {
    const now = Date.now();
    this.sweep(now);
    const w = this.hits.get(key);
    const win = w && now - w.start < this.windowMs ? w : { start: now, count: 0 };
    win.count++;
    this.hits.set(key, win);
    return { ok: win.count <= this.limit, retryAfterSec: Math.ceil((win.start + this.windowMs - now) / 1000) };
  }

  private sweep(now: number) {
    if (now - this.lastSweep < this.windowMs) return;
    this.lastSweep = now;
    for (const [k, w] of this.hits) if (now - w.start >= this.windowMs) this.hits.delete(k);
  }
}

/** IP klien. `trust proxy` = 1 di main.ts, jadi di balik satu reverse proxy/tunnel ini IP asli pengguna. */
export const clientIp = (req: Request) => req.ip ?? req.socket.remoteAddress ?? 'unknown';
