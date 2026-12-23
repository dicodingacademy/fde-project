import { API_SCOPES } from './api-key.guard';
import { WEBHOOK_EVENTS } from './events';

const str = (description?: string, extra: Record<string, unknown> = {}) => ({ type: 'string', ...(description ? { description } : {}), ...extra });
const nstr = (description?: string, extra: Record<string, unknown> = {}) => ({ type: ['string', 'null'], ...(description ? { description } : {}), ...extra });
const dt = (description?: string) => ({ type: ['string', 'null'], format: 'date-time', ...(description ? { description } : {}) });
const uuid = { type: 'string', format: 'uuid' };
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const list = (item: string) => ({
  type: 'object',
  required: ['data', 'next_cursor'],
  properties: {
    data: { type: 'array', items: ref(item) },
    next_cursor: { ...nstr('Kirim sebagai ?cursor= untuk halaman berikutnya. null = halaman terakhir.') },
  },
});
const one = (item: string) => ({ type: 'object', required: ['data'], properties: { data: ref(item) } });
const json = (schema: unknown) => ({ content: { 'application/json': { schema } } });
const q = (name: string, description: string, schema: Record<string, unknown> = { type: 'string' }) => ({ name, in: 'query', required: false, description, schema });
const paging = [
  q('limit', 'Jumlah item per halaman (1–100, default 25).', { type: 'integer', minimum: 1, maximum: 100, default: 25 }),
  q('cursor', 'Nilai next_cursor dari respons sebelumnya.', uuid),
];
const errors = {
  '400': { description: 'Parameter atau body tidak valid (validation_error).', ...json(ref('Error')) },
  '401': { description: 'API key tidak ada, salah, atau sudah dicabut (unauthorized).', ...json(ref('Error')) },
  '403': { description: 'API key tidak memiliki scope yang dibutuhkan (forbidden).', ...json(ref('Error')) },
  '429': { description: 'Melebihi batas request per menit (rate_limited). Lihat header Retry-After.', ...json(ref('Error')) },
};

/** Spesifikasi OpenAPI 3.1 untuk REST API + webhook keluar. Disajikan di /docs/api/openapi.json. */
export function buildOpenApi(baseUrl: string) {
  return {
    openapi: '3.1.0',
    info: {
      title: 'FDE UMKM — API Integrasi',
      version: '1.0.0',
      description:
        'REST API untuk membaca proyek, alokasi, proposal, dan peserta, serta mengelola whitelist peserta. ' +
        'Perubahan data juga dikirim sebagai webhook bertanda tangan (lihat bagian webhooks). ' +
        `Panduan lengkap: ${baseUrl}/docs/api`,
    },
    servers: [{ url: `${baseUrl}/api/v1` }],
    security: [{ bearer: [] }],
    tags: [{ name: 'Akun' }, { name: 'Proyek' }, { name: 'Alokasi' }, { name: 'Peserta' }],
    paths: {
      '/me': {
        get: {
          tags: ['Akun'],
          summary: 'Cek API key',
          description: 'Mengembalikan nama dan scope API key yang dipakai. Tidak membutuhkan scope tertentu.',
          responses: {
            '200': { description: 'OK', ...json({ type: 'object', properties: { data: { type: 'object', properties: { key_name: str(), scopes: { type: 'array', items: str() } } } } }) },
            '401': errors['401'],
          },
        },
      },
      '/projects': {
        get: {
          tags: ['Proyek'],
          summary: 'Daftar proyek',
          description: 'Diurutkan dari yang terbaru dibuat. Scope: read. Sertakan include=contact (scope contacts:read) untuk ikut membaca kontak PIC.',
          parameters: [
            ...paging,
            q('status', 'Filter status proyek.', { type: 'string', enum: ['draft', 'scheduled', 'open', 'full', 'closed'] }),
            q('updated_since', 'Hanya proyek yang berubah sejak waktu ini (ISO 8601). Cocok untuk sinkronisasi berkala.', { type: 'string', format: 'date-time' }),
            q('include', 'Isi "contact" untuk menyertakan kontak PIC (butuh scope contacts:read).', { type: 'string', enum: ['contact'] }),
          ],
          responses: { '200': { description: 'OK', ...json(list('Project')) }, ...errors },
        },
      },
      '/projects/{id}': {
        get: {
          tags: ['Proyek'],
          summary: 'Detail proyek',
          parameters: [
            { name: 'id', in: 'path', required: true, schema: uuid },
            q('include', 'Isi "contact" untuk menyertakan kontak PIC (butuh scope contacts:read).', { type: 'string', enum: ['contact'] }),
          ],
          responses: { '200': { description: 'OK', ...json(one('Project')) }, '404': { description: 'Tidak ditemukan (not_found).', ...json(ref('Error')) }, ...errors },
        },
      },
      '/allocations': {
        get: {
          tags: ['Alokasi'],
          summary: 'Daftar alokasi (klaim) beserta proposalnya',
          description: 'Diurutkan dari klaim terbaru. Scope: read.',
          parameters: [
            ...paging,
            q('status', 'Status alokasi.', { type: 'string', enum: ['active', 'cancelled', 'completed'] }),
            q('proposal_status', 'Status proposal; "none" = belum ada proposal.', { type: 'string', enum: ['none', 'submitted', 'revision_requested', 'approved', 'rejected'] }),
            q('project_id', 'Filter per proyek.', uuid),
            q('student_id', 'Filter per peserta.', uuid),
          ],
          responses: { '200': { description: 'OK', ...json(list('Allocation')) }, ...errors },
        },
      },
      '/allocations/{id}': {
        get: {
          tags: ['Alokasi'],
          summary: 'Detail alokasi',
          parameters: [{ name: 'id', in: 'path', required: true, schema: uuid }],
          responses: { '200': { description: 'OK', ...json(one('Allocation')) }, '404': { description: 'Tidak ditemukan (not_found).', ...json(ref('Error')) }, ...errors },
        },
      },
      '/students': {
        get: {
          tags: ['Peserta'],
          summary: 'Daftar peserta (whitelist)',
          description: 'Scope: read.',
          parameters: [
            ...paging,
            q('email', 'Cari satu email (tidak membedakan huruf besar).', { type: 'string', format: 'email' }),
            q('eligible', 'Filter status eligible.', { type: 'string', enum: ['true', 'false'] }),
          ],
          responses: { '200': { description: 'OK', ...json(list('Student')) }, ...errors },
        },
        put: {
          tags: ['Peserta'],
          summary: 'Tambah / perbarui peserta (bulk upsert)',
          description:
            'Upsert berdasarkan email. Field yang tidak dikirim tidak diubah. Peserta baru default eligible=true dan max_active_projects=1. ' +
            'Item yang tidak valid dilewati dan dilaporkan di errors; item lain tetap diproses. Scope: students:write.',
          requestBody: {
            required: true,
            ...json({
              type: 'object',
              required: ['students'],
              properties: { students: { type: 'array', minItems: 1, maxItems: 500, items: ref('StudentInput') } },
            }),
          },
          responses: {
            '200': {
              description: 'OK',
              ...json({
                type: 'object',
                properties: {
                  data: {
                    type: 'object',
                    properties: {
                      created: { type: 'integer' },
                      updated: { type: 'integer' },
                      failed: { type: 'integer' },
                      errors: { type: 'array', items: { type: 'object', properties: { index: { type: 'integer' }, email: {}, message: str() } } },
                    },
                  },
                },
              }),
            },
            ...errors,
          },
        },
      },
    },
    webhooks: Object.fromEntries(
      Object.entries(WEBHOOK_EVENTS).map(([type, description]) => [
        type,
        {
          post: {
            summary: type,
            description,
            parameters: [
              { name: 'FDE-Signature', in: 'header', required: true, schema: str('t=<unix detik>,v1=<hex HMAC-SHA256(secret, "<t>.<body>")>') },
              { name: 'FDE-Event-Id', in: 'header', required: true, schema: uuid, description: 'Sama untuk setiap percobaan ulang. Pakai untuk menyaring duplikat.' },
              { name: 'FDE-Event-Type', in: 'header', required: true, schema: str() },
              { name: 'FDE-Delivery-Id', in: 'header', required: true, schema: uuid },
              { name: 'FDE-Delivery-Attempt', in: 'header', required: true, schema: { type: 'string' } },
            ],
            requestBody: { required: true, ...json(ref('WebhookEvent')) },
            responses: { '2XX': { description: 'Diterima. Respons selain 2xx (atau tidak menjawab dalam 10 detik) akan dicoba ulang.' } },
          },
        },
      ]),
    ),
    components: {
      securitySchemes: {
        bearer: {
          type: 'http',
          scheme: 'bearer',
          description: `API key dibuat admin di halaman Integrasi. Scope: ${Object.entries(API_SCOPES).map(([k, v]) => `${k} (${v})`).join('; ')}`,
        },
      },
      schemas: {
        Error: {
          type: 'object',
          required: ['error'],
          properties: {
            error: {
              type: 'object',
              properties: {
                code: str('validation_error | unauthorized | forbidden | not_found | rate_limited | internal_error'),
                message: str('Penjelasan dalam Bahasa Indonesia.'),
              },
            },
          },
        },
        Project: {
          type: 'object',
          properties: {
            id: uuid,
            title: str(),
            business_name: str(),
            category: nstr(),
            location: nstr(),
            summary: nstr(),
            tags: { type: 'array', items: str() },
            status: str(undefined, { enum: ['draft', 'scheduled', 'open', 'full', 'closed'] }),
            slots: { type: 'object', properties: { max: { type: 'integer' }, taken: { type: 'integer' }, available: { type: 'integer' } } },
            brief: {
              type: 'object',
              properties: {
                profile: nstr(),
                problem: nstr(),
                problem_note: nstr(),
                needs: nstr('Satu tujuan per baris.'),
                outputs: nstr('Satu per baris, format "Judul: deskripsi".'),
                business_facts: nstr('Satu per baris, format "Label: nilai".'),
                deadline: nstr(undefined, { format: 'date' }),
                duration: nstr(),
                work_format: nstr(),
              },
            },
            banner_url: nstr(undefined, { format: 'uri' }),
            url: str('Halaman proyek untuk peserta.', { format: 'uri' }),
            tally_submission_id: nstr(),
            release_at: dt('Jadwal rilis (status scheduled).'),
            published_at: dt(),
            created_at: dt(),
            updated_at: dt(),
            contact: { ...ref('Contact'), description: 'Hanya bila include=contact dan scope contacts:read. null bila belum ada.' },
          },
        },
        Contact: {
          type: ['object', 'null'],
          properties: {
            pic_name: nstr(),
            pic_role: nstr(),
            whatsapp: nstr(),
            email: nstr(),
            address: nstr(),
            maps_url: nstr(),
            group_name: nstr(),
            group_url: nstr(),
          },
        },
        Allocation: {
          type: 'object',
          properties: {
            id: uuid,
            status: str(undefined, { enum: ['active', 'cancelled', 'completed'] }),
            project: { type: 'object', properties: { id: uuid, title: str(), business_name: str() } },
            student: { type: 'object', properties: { id: uuid, email: str(), name: nstr(), cohort: nstr() } },
            claimed_at: dt(),
            proposal_due_at: dt('Batas kirim (ulang) proposal; lewat = slot dilepas.'),
            proposal_submitted_at: dt(),
            cancelled_at: dt(),
            cancel_reason: nstr(undefined, { enum: ['admin', 'proposal_expired', 'proposal_rejected', null] }),
            proposal: {
              type: ['object', 'null'],
              properties: {
                id: uuid,
                status: str(undefined, { enum: ['submitted', 'revision_requested', 'approved', 'rejected'] }),
                doc_url: str(),
                summary: str(),
                admin_note: nstr(),
                revision_count: { type: 'integer' },
                submitted_at: dt(),
                reviewed_at: dt(),
              },
            },
          },
        },
        Student: {
          type: 'object',
          properties: {
            id: uuid,
            email: str(),
            name: nstr(),
            cohort: nstr(),
            eligible: { type: 'boolean' },
            max_active_projects: { type: 'integer' },
            active_allocations: { type: 'integer' },
            last_login_at: dt(),
            created_at: dt(),
            updated_at: dt(),
          },
        },
        StudentInput: {
          type: 'object',
          required: ['email'],
          properties: {
            email: str(undefined, { format: 'email' }),
            name: str(),
            cohort: str(),
            eligible: { type: 'boolean' },
            max_active_projects: { type: 'integer', minimum: 0, maximum: 10 },
          },
        },
        WebhookEvent: {
          type: 'object',
          required: ['id', 'type', 'created_at', 'data'],
          properties: {
            id: { ...uuid, description: 'ID event (sama dengan header FDE-Event-Id).' },
            type: str(undefined, { enum: [...Object.keys(WEBHOOK_EVENTS), 'ping'] }),
            created_at: { type: 'string', format: 'date-time' },
            data: { type: 'object', description: 'Berisi ID dan status. Ambil detail lewat REST API.' },
          },
        },
      },
    },
  };
}
