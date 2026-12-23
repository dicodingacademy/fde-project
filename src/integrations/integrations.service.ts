import { randomBytes } from 'node:crypto';
import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { DB, type Database } from '../db/db.module';
import { apiKeys, webhookDeliveries, webhookEndpoints } from '../db/schema';
import { API_SCOPES, hashApiKey, type ApiScope } from './api-key.guard';
import { buildPayload, WEBHOOK_EVENT_TYPES } from './events';

const newToken = () => `fde_${randomBytes(24).toString('base64url')}`;
const newSecret = () => `whsec_${randomBytes(24).toString('base64url')}`;

/** Pengelolaan API key & endpoint webhook dari halaman admin /admin/integrations. */
@Injectable()
export class IntegrationsService {
  constructor(@Inject(DB) private readonly db: Database) {}

  // ── API key ────────────────────────────────────────────────────────────
  listKeys() {
    return this.db
      .select({
        id: apiKeys.id,
        name: apiKeys.name,
        prefix: apiKeys.prefix,
        scopes: apiKeys.scopes,
        createdBy: apiKeys.createdBy,
        createdAt: apiKeys.createdAt,
        lastUsedAt: apiKeys.lastUsedAt,
      })
      .from(apiKeys)
      .where(isNull(apiKeys.revokedAt))
      .orderBy(desc(apiKeys.createdAt));
  }

  /** Token hanya dikembalikan di sini (sekali); DB menyimpan hash-nya saja. */
  async createKey(rawName: unknown, rawScopes: unknown, by: string) {
    const name = typeof rawName === 'string' ? rawName.trim().slice(0, 80) : '';
    if (!name) throw new BadRequestException('Beri nama API key, misalnya nama sistem atau mitra yang memakainya.');
    const scopes = ([] as unknown[]).concat(rawScopes ?? []).filter((s): s is ApiScope => typeof s === 'string' && s in API_SCOPES);
    if (!scopes.length) throw new BadRequestException('Pilih minimal satu scope.');
    if (scopes.includes('contacts:read') && !scopes.includes('read')) scopes.push('read');
    const token = newToken();
    await this.db.insert(apiKeys).values({ name, prefix: token.slice(0, 12), keyHash: hashApiKey(token), scopes, createdBy: by });
    return { name, token };
  }

  async revokeKey(id: string) {
    const [k] = await this.db
      .update(apiKeys)
      .set({ revokedAt: new Date() })
      .where(and(eq(apiKeys.id, id), isNull(apiKeys.revokedAt)))
      .returning({ name: apiKeys.name });
    if (!k) throw new NotFoundException('API key tidak ditemukan atau sudah dicabut.');
    return k;
  }

  // ── Endpoint webhook ───────────────────────────────────────────────────
  async listEndpoints() {
    return this.db
      .select({
        id: webhookEndpoints.id,
        url: webhookEndpoints.url,
        description: webhookEndpoints.description,
        events: webhookEndpoints.events,
        active: webhookEndpoints.active,
        createdAt: webhookEndpoints.createdAt,
        pending: sql<number>`(SELECT count(*)::int FROM ${webhookDeliveries} d WHERE d.endpoint_id = "webhook_endpoints"."id" AND d.status = 'pending')`,
        failed: sql<number>`(SELECT count(*)::int FROM ${webhookDeliveries} d WHERE d.endpoint_id = "webhook_endpoints"."id" AND d.status = 'failed' AND d.created_at > now() - interval '7 days')`,
        lastDeliveredAt: sql<Date | null>`(SELECT max(d.delivered_at) FROM ${webhookDeliveries} d WHERE d.endpoint_id = "webhook_endpoints"."id")`,
      })
      .from(webhookEndpoints)
      .orderBy(desc(webhookEndpoints.createdAt));
  }

  async createEndpoint(form: { url?: string; description?: string; events?: unknown; all?: string }, by: string) {
    const url = parseEndpointUrl(form.url);
    const events = form.all
      ? ['*']
      : ([] as unknown[]).concat(form.events ?? []).filter((e): e is string => typeof e === 'string' && (WEBHOOK_EVENT_TYPES as string[]).includes(e));
    if (!events.length) throw new BadRequestException('Pilih minimal satu event, atau centang "Semua event".');
    const secret = newSecret();
    await this.db.insert(webhookEndpoints).values({
      url,
      description: (form.description ?? '').trim().slice(0, 120) || null,
      events,
      secret,
      createdBy: by,
    });
    return { url, secret };
  }

  async toggleEndpoint(id: string) {
    const [e] = await this.db
      .update(webhookEndpoints)
      .set({ active: sql`NOT ${webhookEndpoints.active}`, updatedAt: new Date() })
      .where(eq(webhookEndpoints.id, id))
      .returning({ active: webhookEndpoints.active, url: webhookEndpoints.url });
    if (!e) throw new NotFoundException('Endpoint tidak ditemukan.');
    return e;
  }

  async rotateSecret(id: string) {
    const secret = newSecret();
    const [e] = await this.db
      .update(webhookEndpoints)
      .set({ secret, updatedAt: new Date() })
      .where(eq(webhookEndpoints.id, id))
      .returning({ url: webhookEndpoints.url });
    if (!e) throw new NotFoundException('Endpoint tidak ditemukan.');
    return { url: e.url, secret };
  }

  async deleteEndpoint(id: string) {
    const [e] = await this.db.delete(webhookEndpoints).where(eq(webhookEndpoints.id, id)).returning({ url: webhookEndpoints.url });
    if (!e) throw new NotFoundException('Endpoint tidak ditemukan.');
    return e;
  }

  /** Event `ping` ke satu endpoint (tidak tergantung langganan event-nya). */
  async sendTest(id: string) {
    const [e] = await this.db.select({ url: webhookEndpoints.url }).from(webhookEndpoints).where(eq(webhookEndpoints.id, id));
    if (!e) throw new NotFoundException('Endpoint tidak ditemukan.');
    const payload = buildPayload('ping', { message: 'Tes koneksi dari FDE UMKM.' });
    await this.db.insert(webhookDeliveries).values({ endpointId: id, eventId: payload.id, eventType: 'ping', payload });
    return e;
  }

  recentDeliveries(limit = 30) {
    return this.db
      .select({
        id: webhookDeliveries.id,
        eventType: webhookDeliveries.eventType,
        url: webhookEndpoints.url,
        status: webhookDeliveries.status,
        attempts: webhookDeliveries.attempts,
        lastStatusCode: webhookDeliveries.lastStatusCode,
        lastError: webhookDeliveries.lastError,
        nextAttemptAt: webhookDeliveries.nextAttemptAt,
        createdAt: webhookDeliveries.createdAt,
      })
      .from(webhookDeliveries)
      .innerJoin(webhookEndpoints, eq(webhookEndpoints.id, webhookDeliveries.endpointId))
      .orderBy(desc(webhookDeliveries.createdAt))
      .limit(limit);
  }

  /** Kirim ulang kiriman yang gagal (dihitung ulang dari percobaan pertama). */
  async redeliver(id: string) {
    const [d] = await this.db
      .update(webhookDeliveries)
      .set({ status: 'pending', attempts: 0, nextAttemptAt: new Date(), lastError: null })
      .where(and(eq(webhookDeliveries.id, id), eq(webhookDeliveries.status, 'failed')))
      .returning({ id: webhookDeliveries.id });
    if (!d) throw new BadRequestException('Hanya kiriman yang gagal yang bisa dikirim ulang.');
  }
}

/**
 * URL tujuan wajib https di produksi (payload bertanda tangan tetap bisa disadap lewat http).
 * http hanya untuk pengembangan lokal.
 */
function parseEndpointUrl(raw?: string) {
  let u: URL;
  try {
    u = new URL((raw ?? '').trim());
  } catch {
    throw new BadRequestException('URL endpoint tidak valid.');
  }
  const prod = process.env.NODE_ENV === 'production';
  if (u.protocol !== 'https:' && (prod || u.protocol !== 'http:')) {
    throw new BadRequestException(prod ? 'URL endpoint harus https.' : 'URL endpoint harus http atau https.');
  }
  if (u.username || u.password) throw new BadRequestException('Jangan sertakan username/password di URL.');
  return u.toString();
}
