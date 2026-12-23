import { relations, sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

/**
 * Status proyek:
 *  draft     → baru masuk dari Tally, menunggu kurasi admin
 *  scheduled → sudah dikurasi, akan dibuka otomatis pada release_at
 *  open      → tampil di board & bisa diklaim
 *  full      → taken_slots == max_slots
 *  closed    → ditutup/diarsipkan admin
 */
export const projectStatus = pgEnum('project_status', ['draft', 'scheduled', 'open', 'full', 'closed']);
export const allocationStatus = pgEnum('allocation_status', ['active', 'cancelled', 'completed']);
/**
 * Status proposal:
 *  submitted          → dikirim siswa, menunggu review admin
 *  revision_requested → admin meminta perbaikan (catatan di admin_note), siswa boleh kirim ulang
 *  approved           → disetujui; proposal terkunci
 */
export const proposalStatus = pgEnum('proposal_status', ['submitted', 'revision_requested', 'approved', 'rejected']);

const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
};

/** Whitelist peserta resmi. Diimpor admin, tidak ada registrasi mandiri. */
export const students = pgTable(
  'students',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    email: text('email').notNull(), // selalu disimpan lowercase
    name: text('name'),
    cohort: text('cohort'),
    eligible: boolean('eligible').notNull().default(true),
    maxActiveProjects: integer('max_active_projects').notNull().default(1),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('students_email_uq').on(sql`lower(${t.email})`),
    check('students_max_active_chk', sql`${t.maxActiveProjects} >= 0`),
  ],
);

export const admins = pgTable(
  'admins',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    email: text('email').notNull(),
    name: text('name'),
    createdAt: timestamps.createdAt,
  },
  (t) => [uniqueIndex('admins_email_uq').on(sql`lower(${t.email})`)],
);

/** Payload mentah Tally. submission_id UNIQUE = kunci idempotensi webhook. */
export const tallySubmissions = pgTable(
  'tally_submissions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    submissionId: text('submission_id').notNull().unique('tally_submissions_submission_id_uq'),
    eventId: text('event_id'),
    formId: text('form_id'),
    formName: text('form_name'),
    rawPayload: jsonb('raw_payload').notNull(),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('tally_submissions_received_idx').on(t.receivedAt)],
);

/** Data publik proyek (aman dirender ke semua siswa). TIDAK berisi kontak. */
export const projects = pgTable(
  'projects',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    submissionId: text('submission_id')
      .unique('projects_submission_id_uq')
      .references(() => tallySubmissions.submissionId, { onDelete: 'set null' }),
    title: text('title').notNull(),
    businessName: text('business_name').notNull(),
    category: text('category'),
    location: text('location'),
    summary: text('summary'), // ringkasan singkat di kartu board
    tags: text('tags').array().notNull().default(sql`'{}'::text[]`), // deliverable singkat di kartu
    profile: text('profile'), // "Profil UMKM"
    problem: text('problem'), // "Latar belakang masalah" — kutipan dari formulir UMKM
    problemNote: text('problem_note'), // catatan kurator di bawah kutipan
    needs: text('needs'), // "Tujuan solusi digital" — satu tujuan per baris
    outputs: text('outputs'), // "Ekspektasi output" — satu per baris: "Judul: deskripsi"
    businessFacts: text('business_facts'), // fakta usaha — satu per baris: "Label: nilai"
    deadline: date('deadline', { mode: 'string' }), // batas pengerjaan (YYYY-MM-DD)
    duration: text('duration'), // "6 minggu"
    workFormat: text('work_format'), // "Tim, maks. 3 orang"
    bannerUrl: text('banner_url'), // foto banner detail: /uploads/banners/<uuid>.jpg (unggahan admin) atau https://… (Tally)
    status: projectStatus('status').notNull().default('draft'),
    maxSlots: integer('max_slots').notNull().default(1),
    takenSlots: integer('taken_slots').notNull().default(0),
    releaseAt: timestamp('release_at', { withTimezone: true }),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    index('projects_status_idx').on(t.status),
    index('projects_scheduled_release_idx').on(t.releaseAt).where(sql`${t.status} = 'scheduled'`),
    check('projects_slots_chk', sql`${t.takenSlots} >= 0 AND ${t.maxSlots} >= 1 AND ${t.takenSlots} <= ${t.maxSlots}`),
  ],
);

/**
 * Kontak PIC UMKM dipisah ke tabel sendiri supaya query board/detail
 * secara struktural tidak mungkin ikut membawa nomor WhatsApp.
 */
export const projectContacts = pgTable('project_contacts', {
  projectId: uuid('project_id')
    .primaryKey()
    .references(() => projects.id, { onDelete: 'cascade' }),
  picName: text('pic_name'),
  picRole: text('pic_role'), // "Pemilik · bersedia dihubungi 09:00–17:00 WIB"
  whatsapp: text('whatsapp'),
  email: text('email'),
  address: text('address'),
  mapsUrl: text('maps_url'),
  groupName: text('group_name'),
  groupUrl: text('group_url'), // tautan grup koordinasi (WhatsApp)
  notes: text('notes'),
  ...timestamps,
});

export const allocations = pgTable(
  'allocations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'restrict' }),
    studentId: uuid('student_id')
      .notNull()
      .references(() => students.id, { onDelete: 'restrict' }),
    status: allocationStatus('status').notNull().default('active'),
    claimedAt: timestamp('claimed_at', { withTimezone: true }).notNull().defaultNow(),
    /** Batas kirim proposal (claimed_at + PROPOSAL_WINDOW_HOURS). NULL = alokasi lama tanpa batas. */
    proposalDueAt: timestamp('proposal_due_at', { withTimezone: true }),
    /**
     * Diisi pada kiriman proposal pertama, DI BARIS YANG SAMA dengan status alokasi: penjadwal
     * pelepasan slot memakai `proposal_submitted_at IS NULL` sehingga balapan "kirim proposal vs
     * slot hangus" diselesaikan oleh lock baris alokasi (lihat ProposalsService).
     */
    proposalSubmittedAt: timestamp('proposal_submitted_at', { withTimezone: true }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelReason: text('cancel_reason'), // 'admin' | 'proposal_expired' (tenggat kirim/revisi lewat) | 'proposal_rejected'
    proposalReminderSentAt: timestamp('proposal_reminder_sent_at', { withTimezone: true }), // pengingat sebelum tenggat (sekali per tenggat)
  },
  (t) => [
    // Satu siswa hanya boleh punya satu alokasi aktif per proyek (lapisan pengaman kedua).
    uniqueIndex('allocations_active_project_student_uq')
      .on(t.projectId, t.studentId)
      .where(sql`${t.status} = 'active'`),
    index('allocations_student_status_idx').on(t.studentId, t.status),
    index('allocations_project_idx').on(t.projectId),
    index('allocations_proposal_due_idx')
      .on(t.proposalDueAt)
      .where(sql`${t.status} = 'active' AND ${t.proposalSubmittedAt} IS NULL`),
  ],
);

/** Proposal siswa — satu per alokasi; kiriman ulang (revisi) memperbarui baris yang sama. */
export const proposals = pgTable(
  'proposals',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    allocationId: uuid('allocation_id')
      .notNull()
      .unique('proposals_allocation_uq')
      .references(() => allocations.id, { onDelete: 'cascade' }),
    docUrl: text('doc_url').notNull(), // tautan dokumen proposal (Google Docs/Drive, dll.)
    summary: text('summary').notNull(), // ringkasan solusi & rencana kerja
    status: proposalStatus('status').notNull().default('submitted'),
    adminNote: text('admin_note'),
    revisionCount: integer('revision_count').notNull().default(0),
    submittedAt: timestamp('submitted_at', { withTimezone: true }).notNull().defaultNow(),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    reviewedBy: text('reviewed_by'), // email admin
    ...timestamps,
  },
  (t) => [index('proposals_status_idx').on(t.status)],
);

/**
 * Notifikasi di lonceng navbar siswa: perubahan status yang terjadi tanpa siswa sedang melihat
 * (proposal disetujui/revisi/ditolak, slot hangus, pengingat tenggat). Email tetap dikirim terpisah.
 */
export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    studentId: uuid('student_id')
      .notNull()
      .references(() => students.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(), // 'approved' | 'revision' | 'rejected' | 'expired' | 'reminder'
    title: text('title').notNull(),
    body: text('body').notNull(),
    href: text('href'), // tujuan saat diklik (path relatif)
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    readAt: timestamp('read_at', { withTimezone: true }),
  },
  (t) => [
    index('notifications_student_idx').on(t.studentId, t.createdAt),
    index('notifications_unread_idx').on(t.studentId).where(sql`${t.readAt} IS NULL`),
  ],
);

export const otpCodes = pgTable(
  'otp_codes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    email: text('email').notNull(),
    codeHash: text('code_hash').notNull(),
    attempts: integer('attempts').notNull().default(0),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
    createdAt: timestamps.createdAt,
  },
  (t) => [index('otp_codes_email_idx').on(sql`lower(${t.email})`, t.createdAt)],
);

export const projectsRelations = relations(projects, ({ one, many }) => ({
  contact: one(projectContacts, { fields: [projects.id], references: [projectContacts.projectId] }),
  allocations: many(allocations),
}));
export const allocationsRelations = relations(allocations, ({ one }) => ({
  project: one(projects, { fields: [allocations.projectId], references: [projects.id] }),
  student: one(students, { fields: [allocations.studentId], references: [students.id] }),
}));

export type Project = typeof projects.$inferSelect;
export type ProjectContact = typeof projectContacts.$inferSelect;
export type Student = typeof students.$inferSelect;
export type Allocation = typeof allocations.$inferSelect;
export type Proposal = typeof proposals.$inferSelect;
export type ProposalStatus = (typeof proposalStatus.enumValues)[number];
export type ProjectStatus = (typeof projectStatus.enumValues)[number];

// ── Integrasi pihak luar ───────────────────────────────────────────────────

/**
 * API key REST `/api/v1`. Token hanya ditampilkan sekali saat dibuat; yang disimpan hanya SHA-256-nya.
 * `prefix` (12 karakter awal token) untuk mengenali key di halaman admin.
 */
export const apiKeys = pgTable(
  'api_keys',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    prefix: text('prefix').notNull(),
    keyHash: text('key_hash').notNull(),
    scopes: text('scopes').array().notNull().default(sql`'{}'::text[]`), // 'read' | 'contacts:read' | 'students:write'
    createdBy: text('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (t) => [uniqueIndex('api_keys_hash_uq').on(t.keyHash)],
);

/** Endpoint webhook keluar milik pihak luar. `secret` dipakai menandatangani setiap kiriman (HMAC-SHA256). */
export const webhookEndpoints = pgTable('webhook_endpoints', {
  id: uuid('id').primaryKey().defaultRandom(),
  url: text('url').notNull(),
  description: text('description'),
  secret: text('secret').notNull(),
  events: text('events').array().notNull().default(sql`'{}'::text[]`), // ['*'] = semua event
  active: boolean('active').notNull().default(true),
  createdBy: text('created_by'),
  ...timestamps,
});

/**
 * Outbox pengiriman webhook: satu baris per (event × endpoint). Ditulis di transaksi yang sama dengan
 * perubahan datanya, lalu dikirim oleh WebhookDispatcher dengan retry bertahap.
 */
export const webhookDeliveries = pgTable(
  'webhook_deliveries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    endpointId: uuid('endpoint_id')
      .notNull()
      .references(() => webhookEndpoints.id, { onDelete: 'cascade' }),
    eventId: uuid('event_id').notNull(),
    eventType: text('event_type').notNull(),
    payload: jsonb('payload').notNull(),
    status: text('status').notNull().default('pending'), // 'pending' | 'delivered' | 'failed'
    attempts: integer('attempts').notNull().default(0),
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull().defaultNow(),
    lastAttemptAt: timestamp('last_attempt_at', { withTimezone: true }),
    lastStatusCode: integer('last_status_code'),
    lastError: text('last_error'),
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('webhook_deliveries_due_idx').on(t.nextAttemptAt).where(sql`${t.status} = 'pending'`),
    index('webhook_deliveries_endpoint_idx').on(t.endpointId, t.createdAt),
  ],
);
