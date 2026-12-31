import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { and, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { emailHtml, MailService } from '../common/mail.service';
import type { SessionUser } from '../common/session';
import { DB, type Database } from '../db/db.module';
import { admins, otpCodes, students } from '../db/schema';

export const OTP_TTL_MS = 10 * 60_000;
const OTP_RESEND_MS = 60_000;
const OTP_MAX_ATTEMPTS = 5;
/** Maksimal kode per email dalam 24 jam: membatasi tebakan menjadi 10 kode × 5 percobaan per hari. */
const OTP_DAILY_LIMIT = 10;

export type Identity = Omit<SessionUser, 'exp'>;

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly config: ConfigService,
    private readonly mail: MailService,
  ) {}

  /**
   * Whitelist: email harus terdaftar sebagai admin, atau sebagai siswa dengan eligible = true.
   * Tidak ada pembuatan akun otomatis.
   */
  async resolveIdentity(rawEmail: string): Promise<Identity | null> {
    const email = normalizeEmail(rawEmail);
    const [admin] = await this.db
      .select()
      .from(admins)
      .where(eq(sql`lower(${admins.email})`, email));
    if (admin) return { uid: admin.id, email, name: admin.name, role: 'admin' };

    const [student] = await this.db
      .select()
      .from(students)
      .where(and(eq(sql`lower(${students.email})`, email), eq(students.eligible, true)));
    if (!student) return null;
    await this.db.update(students).set({ lastLoginAt: new Date() }).where(eq(students.id, student.id));
    return { uid: student.id, email, name: student.name, role: 'student' };
  }

  // ── OTP Email ────────────────────────────────────────────────────────────

  /** Selalu "berhasil" dari sudut pandang pemanggil agar tidak membocorkan email mana yang terdaftar. */
  async requestOtp(rawEmail: string): Promise<void> {
    const email = normalizeEmail(rawEmail);
    if (!email.includes('@')) return;

    const [last] = await this.db
      .select({ createdAt: otpCodes.createdAt })
      .from(otpCodes)
      .where(eq(sql`lower(${otpCodes.email})`, email))
      .orderBy(desc(otpCodes.createdAt))
      .limit(1);
    if (last && Date.now() - last.createdAt.getTime() < OTP_RESEND_MS) return;

    const [{ sent }] = await this.db
      .select({ sent: sql<number>`count(*)::int` })
      .from(otpCodes)
      .where(and(eq(sql`lower(${otpCodes.email})`, email), gt(otpCodes.createdAt, new Date(Date.now() - 86_400_000))));
    if (sent >= OTP_DAILY_LIMIT) {
      this.logger.warn(`Batas harian OTP tercapai untuk ${email}`);
      return;
    }

    const identity = await this.resolveIdentity(email);
    if (!identity) {
      this.logger.warn(`Permintaan OTP untuk email non-whitelist: ${email}`);
      return;
    }

    const code = randomInt(0, 1_000_000).toString().padStart(6, '0');
    await this.db.insert(otpCodes).values({
      email,
      codeHash: this.hashOtp(email, code),
      expiresAt: new Date(Date.now() + OTP_TTL_MS),
    });
    await this.sendOtp(email, code);
  }

  async verifyOtp(rawEmail: string, rawCode: string): Promise<Identity | null> {
    const email = normalizeEmail(rawEmail);
    const code = (rawCode ?? '').replace(/\D/g, '');
    if (code.length !== 6) return null;

    const [otp] = await this.db
      .select()
      .from(otpCodes)
      .where(
        and(
          eq(sql`lower(${otpCodes.email})`, email),
          isNull(otpCodes.consumedAt),
          gt(otpCodes.expiresAt, new Date()),
        ),
      )
      .orderBy(desc(otpCodes.createdAt))
      .limit(1);
    if (!otp) return null;

    // Hitung percobaan secara atomik SEBELUM membandingkan: request paralel tidak bisa melewati batas 5.
    const counted = await this.db
      .update(otpCodes)
      .set({ attempts: sql`${otpCodes.attempts} + 1` })
      .where(and(eq(otpCodes.id, otp.id), sql`${otpCodes.attempts} < ${OTP_MAX_ATTEMPTS}`))
      .returning({ id: otpCodes.id });
    if (!counted.length) return null;

    const a = Buffer.from(this.hashOtp(email, code));
    const b = Buffer.from(otp.codeHash);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;

    // Konsumsi sekali pakai secara atomik (cegah dua request verifikasi paralel).
    const consumed = await this.db
      .update(otpCodes)
      .set({ consumedAt: new Date() })
      .where(and(eq(otpCodes.id, otp.id), isNull(otpCodes.consumedAt)))
      .returning({ id: otpCodes.id });
    if (!consumed.length) return null;

    return this.resolveIdentity(email);
  }

  private hashOtp(email: string, code: string) {
    return createHmac('sha256', this.config.getOrThrow<string>('SESSION_SECRET')).update(`${email}:${code}`).digest('hex');
  }

  private async sendOtp(email: string, code: string) {
    const minutes = OTP_TTL_MS / 60_000;
    const note = `Masukkan kode ini di halaman masuk. Kode berlaku ${minutes} menit dan hanya bisa dipakai sekali. Abaikan email ini jika Anda tidak meminta kode.`;
    await this.mail.send({
      to: email,
      subject: `Kode masuk FDE UMKM: ${code}`,
      text: `Kode masuk Anda: ${code}\n\n${note}`,
      html: emailHtml({ heading: 'Kode masuk Anda', highlight: code, highlightStyle: 'code', paragraphs: [note] }),
    });
  }

  // ── Google OAuth 2.0 ─────────────────────────────────────────────────────

  get googleEnabled() {
    return Boolean(this.config.get('GOOGLE_CLIENT_ID') && this.config.get('GOOGLE_CLIENT_SECRET'));
  }

  private get googleRedirectUri() {
    return `${this.config.getOrThrow<string>('APP_URL').replace(/\/$/, '')}/auth/google/callback`;
  }

  googleAuthUrl(state: string) {
    const params = new URLSearchParams({
      client_id: this.config.getOrThrow('GOOGLE_CLIENT_ID'),
      redirect_uri: this.googleRedirectUri,
      response_type: 'code',
      scope: 'openid email profile',
      state,
      prompt: 'select_account',
    });
    return `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
  }

  /** Tukar authorization code → ambil email terverifikasi dari endpoint userinfo Google. */
  async googleEmailFromCode(code: string): Promise<string | null> {
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: this.config.getOrThrow('GOOGLE_CLIENT_ID'),
        client_secret: this.config.getOrThrow('GOOGLE_CLIENT_SECRET'),
        redirect_uri: this.googleRedirectUri,
        grant_type: 'authorization_code',
      }),
    });
    if (!tokenRes.ok) {
      this.logger.warn(`Google token exchange gagal: ${tokenRes.status} ${await tokenRes.text()}`);
      return null;
    }
    const { access_token } = (await tokenRes.json()) as { access_token: string };
    const infoRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { Authorization: `Bearer ${access_token}` },
    });
    if (!infoRes.ok) return null;
    const info = (await infoRes.json()) as { email?: string; email_verified?: boolean };
    return info.email && info.email_verified ? normalizeEmail(info.email) : null;
  }
}

export function normalizeEmail(email: string) {
  return (email ?? '').trim().toLowerCase();
}

/** Cegah open redirect: hanya path relatif di domain sendiri. */
export function safeNext(next: unknown, fallback: string) {
  return typeof next === 'string' && next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/\\')
    ? next
    : fallback;
}

