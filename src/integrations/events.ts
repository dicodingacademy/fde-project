import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Database } from '../db/db.module';
import type { Tx } from '../projects/slots';

/**
 * Katalog event webhook keluar. Payload sengaja "tipis" (ID + status): pihak luar mengambil detail
 * lengkap lewat REST API dengan scope-nya sendiri, sehingga data pribadi tidak ikut tersebar ke
 * setiap endpoint yang berlangganan.
 */
export const WEBHOOK_EVENTS = {
  'project.submitted': 'UMKM mengirim form Tally; proyek baru masuk sebagai draft.',
  'project.status_changed': 'Status proyek berubah: dirilis, dijadwalkan, ditutup, kembali ke draft, rilis terjadwal tiba, kuota penuh, atau slot kembali tersedia.',
  'allocation.created': 'Peserta berhasil mengklaim slot proyek.',
  'allocation.cancelled': 'Alokasi dibatalkan: oleh admin, tenggat proposal lewat, atau proposal ditolak.',
  'proposal.submitted': 'Peserta mengirim proposal (pertama kali, pembaruan, atau kiriman ulang setelah revisi).',
  'proposal.approved': 'Admin menyetujui proposal. Kontak PIC terbuka untuk peserta.',
  'proposal.revision_requested': 'Admin meminta revisi proposal.',
  'proposal.rejected': 'Admin menolak proposal. Selalu diikuti allocation.cancelled.',
} as const;

export type WebhookEventType = keyof typeof WEBHOOK_EVENTS | 'ping';
export const WEBHOOK_EVENT_TYPES = Object.keys(WEBHOOK_EVENTS) as (keyof typeof WEBHOOK_EVENTS)[];

export interface WebhookPayload {
  id: string;
  type: WebhookEventType;
  created_at: string;
  data: Record<string, unknown>;
}

export const buildPayload = (type: WebhookEventType, data: Record<string, unknown>): WebhookPayload => ({
  id: randomUUID(),
  type,
  created_at: new Date().toISOString(),
  data,
});

/**
 * Catat event ke outbox untuk setiap endpoint aktif yang berlangganan. Panggil DI DALAM transaksi
 * perubahan datanya bila ada: event tidak pernah terkirim untuk perubahan yang batal (rollback),
 * dan tidak pernah hilang untuk perubahan yang tersimpan.
 */
export async function recordEvent(db: Tx | Database, type: keyof typeof WEBHOOK_EVENTS, data: Record<string, unknown>) {
  const payload = buildPayload(type, data);
  await db.execute(sql`
    INSERT INTO webhook_deliveries (endpoint_id, event_id, event_type, payload)
    SELECT e.id, ${payload.id}::uuid, ${type}, ${JSON.stringify(payload)}::jsonb
    FROM webhook_endpoints e
    WHERE e.active AND (${type} = ANY(e.events) OR '*' = ANY(e.events))`);
}

/** Tanggal → ISO string untuk payload/API (null tetap null). */
export const iso = (d: Date | string | null | undefined) =>
  d === null || d === undefined ? null : d instanceof Date ? d.toISOString() : new Date(d).toISOString();
