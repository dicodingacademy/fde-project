import { createHmac } from 'node:crypto';
import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { DB, type Database } from '../db/db.module';
import { webhookDeliveries } from '../db/schema';

/** Jeda sebelum percobaan ke-n+1 (menit). 8 percobaan dalam ±22 jam, lalu dinyatakan gagal. */
const BACKOFF_MIN = [1, 5, 15, 60, 180, 360, 720];
export const MAX_ATTEMPTS = BACKOFF_MIN.length + 1;
const TIMEOUT_MS = 10_000;
const BATCH = 25;

/** Tanda tangan `FDE-Signature: t=<unix>,v1=<hex HMAC-SHA256(secret, "<t>.<body>")>`. */
export function signBody(secret: string, body: string, t = Math.floor(Date.now() / 1000)) {
  const v1 = createHmac('sha256', secret).update(`${t}.${body}`).digest('hex');
  return `t=${t},v1=${v1}`;
}

/**
 * Mengirim isi outbox `webhook_deliveries`. Baris "diklaim" dengan UPDATE … FOR UPDATE SKIP LOCKED
 * yang memajukan next_attempt_at (sewa 2 menit), sehingga beberapa instance tidak mengirim baris
 * yang sama; bila instance mati di tengah pengiriman, baris dicoba lagi setelah sewa habis.
 * Pengiriman bersifat at-least-once: penerima wajib menyaring duplikat lewat `FDE-Event-Id`.
 */
@Injectable()
export class WebhookDispatcher implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WebhookDispatcher.name);
  private timer?: NodeJS.Timeout;
  private running = false;
  private lastCleanup = 0;

  constructor(@Inject(DB) private readonly db: Database) {}

  onModuleInit() {
    this.timer = setInterval(() => void this.tick(), 5_000);
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      const rows = await this.db.execute<{
        id: string;
        payload: unknown;
        attempts: number;
        event_id: string;
        event_type: string;
        created_at: string;
        endpoint_id: string;
        url: string;
        secret: string;
        active: boolean;
      }>(sql`
        UPDATE webhook_deliveries d
        SET attempts = d.attempts + 1, last_attempt_at = now(), next_attempt_at = now() + interval '2 minutes'
        FROM webhook_endpoints e
        WHERE e.id = d.endpoint_id AND d.id IN (
          SELECT id FROM webhook_deliveries
          WHERE status = 'pending' AND next_attempt_at <= now()
          ORDER BY next_attempt_at, created_at LIMIT ${BATCH}
          FOR UPDATE SKIP LOCKED)
        RETURNING d.id, d.payload, d.attempts, d.event_id, d.event_type, d.created_at, e.id AS endpoint_id, e.url, e.secret, e.active`);
      // Antar endpoint paralel; dalam satu endpoint berurutan sesuai waktu event, supaya penerima
      // umumnya menerima event dalam urutan terjadinya (tidak dijamin bila ada percobaan ulang).
      const byEndpoint = new Map<string, typeof rows.rows>();
      for (const r of [...rows.rows].sort((a, b) => +new Date(a.created_at) - +new Date(b.created_at))) {
        byEndpoint.set(r.endpoint_id, [...(byEndpoint.get(r.endpoint_id) ?? []), r]);
      }
      await Promise.all(
        [...byEndpoint.values()].map(async (list) => {
          for (const r of list) await this.deliver(r);
        }),
      );
      if (Date.now() - this.lastCleanup > 3_600_000) {
        this.lastCleanup = Date.now();
        await this.db.execute(sql`DELETE FROM webhook_deliveries WHERE created_at < now() - interval '30 days'`);
      }
    } catch (e) {
      this.logger.error('Gagal memproses antrean webhook', e as Error);
    } finally {
      this.running = false;
    }
  }

  private async deliver(r: {
    id: string;
    payload: unknown;
    attempts: number;
    event_id: string;
    event_type: string;
    url: string;
    secret: string;
    active: boolean;
  }) {
    if (!r.active) {
      await this.finish(r.id, { status: 'failed', lastError: 'Endpoint dinonaktifkan sebelum event terkirim.' });
      return;
    }
    const body = JSON.stringify(r.payload);
    let code: number | null = null;
    let error: string | null = null;
    try {
      const res = await fetch(r.url, {
        method: 'POST',
        redirect: 'manual', // redirect dianggap gagal: URL tujuan harus final
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'FDE-UMKM-Webhooks/1.0',
          'FDE-Event-Id': r.event_id,
          'FDE-Event-Type': r.event_type,
          'FDE-Delivery-Id': r.id,
          'FDE-Delivery-Attempt': String(r.attempts),
          'FDE-Signature': signBody(r.secret, body),
        },
        body,
      });
      code = res.status;
      if (res.ok) {
        await this.finish(r.id, { status: 'delivered', lastStatusCode: code, lastError: null, deliveredAt: new Date() });
        return;
      }
      error = `HTTP ${code}: ${(await res.text().catch(() => '')).slice(0, 300)}`;
    } catch (e) {
      error = (e as Error).name === 'TimeoutError' ? `Tidak ada respons dalam ${TIMEOUT_MS / 1000} detik.` : String((e as Error).message ?? e).slice(0, 300);
    }
    const giveUp = r.attempts >= MAX_ATTEMPTS;
    await this.finish(r.id, {
      status: giveUp ? 'failed' : 'pending',
      lastStatusCode: code,
      lastError: error,
      ...(giveUp ? {} : { nextAttemptAt: new Date(Date.now() + BACKOFF_MIN[r.attempts - 1]! * 60_000) }),
    });
    this.logger.warn(`Webhook ${r.event_type} → ${r.url} gagal (percobaan ${r.attempts}): ${error}`);
  }

  private finish(id: string, set: Partial<typeof webhookDeliveries.$inferInsert>) {
    return this.db.update(webhookDeliveries).set(set).where(eq(webhookDeliveries.id, id));
  }
}
