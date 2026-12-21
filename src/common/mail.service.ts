import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createTransport, Transporter } from 'nodemailer';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

/**
 * Pengirim email tunggal. Dev: Mailpit (SMTP_HOST=localhost, SMTP_PORT=1025).
 * Tanpa SMTP_HOST → isi email dicetak ke log (tidak ada yang terkirim).
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly transport?: Transporter;

  constructor(private readonly config: ConfigService) {
    const host = config.get<string>('SMTP_HOST');
    if (host) {
      this.transport = createTransport({
        host,
        port: Number(config.get('SMTP_PORT') ?? 587),
        auth: config.get('SMTP_USER') ? { user: config.get('SMTP_USER'), pass: config.get('SMTP_PASS') } : undefined,
      });
    }
  }

  get enabled() {
    return !!this.transport;
  }

  get appUrl() {
    return (this.config.get<string>('APP_URL') ?? '').replace(/\/$/, '');
  }

  async send(msg: MailMessage): Promise<void> {
    if (!this.transport) {
      this.logger.warn(`[DEV] SMTP tidak dikonfigurasi. Email untuk ${msg.to} — ${msg.subject}\n${msg.text}`);
      return;
    }
    await this.transport.sendMail({ from: this.config.get('MAIL_FROM'), ...msg });
  }

  /** Untuk notifikasi non-kritis: kegagalan SMTP dicatat, tidak menggagalkan aksi pengguna. */
  sendQuietly(msg: MailMessage): void {
    this.send(msg).catch((e) => this.logger.error(`Gagal mengirim email ke ${msg.to}: ${(e as Error).message}`));
  }
}

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/**
 * Kerangka HTML email (inline style agar aman di klien email). Semua teks di-escape;
 * `paragraphs` boleh berisi baris baru. `highlight` = kotak besar (kode OTP / batas waktu).
 */
export function emailHtml(opts: {
  heading: string;
  highlight?: string;
  highlightStyle?: 'code' | 'text';
  paragraphs: string[];
  cta?: { label: string; url: string };
}): string {
  const box = opts.highlight
    ? `<tr><td style="padding:24px 0 8px"><div style="${
        opts.highlightStyle === 'code'
          ? 'font-size:32px;letter-spacing:.35em;'
          : 'font-size:18px;'
      }font-weight:700;text-align:center;padding:16px;border-radius:12px;background:#f4f5f7">${esc(opts.highlight)}</div></td></tr>`
    : '';
  const paras = opts.paragraphs
    .map(
      (p) =>
        `<tr><td style="padding-top:16px;font-size:14px;line-height:1.6;color:#4b5263;white-space:pre-line">${esc(p)}</td></tr>`,
    )
    .join('');
  const cta = opts.cta
    ? `<tr><td style="padding-top:24px"><a href="${esc(opts.cta.url)}" style="display:inline-block;padding:12px 20px;border-radius:10px;background:#0a1628;color:#ffffff;font-size:14px;font-weight:600;text-decoration:none">${esc(opts.cta.label)}</a></td></tr>`
    : '';
  return `<!doctype html><html lang="id"><body style="margin:0;padding:32px 16px;background:#f4f5f7;font-family:Inter,Arial,sans-serif;color:#0a1628">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
    <table role="presentation" width="480" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border-radius:16px;padding:32px">
      <tr><td style="font-size:13px;font-weight:600;letter-spacing:.04em;text-transform:uppercase;color:#4b5263">FDE UMKM · Portal proyek</td></tr>
      <tr><td style="padding-top:8px;font-size:22px;font-weight:700">${esc(opts.heading)}</td></tr>
      ${box}${paras}${cta}
    </table>
  </td></tr></table></body></html>`;
}
