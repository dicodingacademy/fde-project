import { Injectable } from '@nestjs/common';
import { Eta } from 'eta';
import { join, relative } from 'node:path';
import { icon } from './icons';

export const VIEWS_DIR = join(__dirname, '..', '..', 'views');

const TZ = 'Asia/Jakarta';
const dateFmt = new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short', timeZone: TZ });
const longDateFmt = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'long', year: 'numeric', timeZone: TZ });
const shortDateFmt = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', year: 'numeric', timeZone: TZ });
const timeFmt = new Intl.DateTimeFormat('id-ID', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: TZ });
const weekdayFmt = new Intl.DateTimeFormat('id-ID', { weekday: 'long', timeZone: TZ });
const dayMonthFmt = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', timeZone: TZ });
const time = (d: Date) => timeFmt.format(d).replace('.', ':');
const toDate = (d?: Date | string | null) => (d ? new Date(d) : null);

function escapeHtml(v: unknown): string {
  return String(v)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Helper yang tersedia di semua template sebagai `h.*`: `h.icon(...)`, `h.attrs(...)`, `h.fmtDate(...)`, dst.
 */
export const viewHelpers = {
  icon,
  fmtDate: (d?: Date | string | null) => (d ? dateFmt.format(new Date(d)) : '—'),
  /** "31 Januari 2027" */
  fmtLongDate: (d?: Date | string | null) => (d ? longDateFmt.format(new Date(d)) : '—'),
  /** "16 Des 2026" */
  fmtShortDate: (d?: Date | string | null) => (d ? shortDateFmt.format(new Date(d)).replace('.', '') : '—'),
  /** "08:02" (WIB) */
  fmtTime: (d?: Date | string | null) => (d ? time(new Date(d)) : '—'),
  /** "Senin 10:00" — label kartu "Segera rilis" */
  fmtWeekdayTime: (d?: Date | string | null) => {
    const x = toDate(d);
    return x ? `${weekdayFmt.format(x)} ${time(x)}` : '—';
  },
  /** "Senin, 21 Desember 2026 · 10:00 WIB" */
  fmtRelease: (d?: Date | string | null) => {
    const x = toDate(d);
    return x ? `${weekdayFmt.format(x)}, ${longDateFmt.format(x)} · ${time(x)} WIB` : '—';
  },
  /** "Rabu, 23 Des · 13:00 WIB" */
  fmtReleaseShort: (d?: Date | string | null) => {
    const x = toDate(d);
    return x ? `${weekdayFmt.format(x)}, ${dayMonthFmt.format(x).replace('.', '')} · ${time(x)} WIB` : '—';
  },
  /** "16 Desember 2026, 14:52 WIB" */
  fmtDateTimeLong: (d?: Date | string | null) => {
    const x = toDate(d);
    return x ? `${longDateFmt.format(x)}, ${time(x)} WIB` : '—';
  },
  /** Sisa waktu menuju `d`: "2 jam 14 menit", "45 menit", "Waktu habis". Disinkronkan ulang di klien (data-countdown). */
  fmtCountdown: (d?: Date | string | null) => {
    const x = toDate(d);
    if (!x) return '—';
    const mins = Math.ceil((x.getTime() - Date.now()) / 60_000);
    if (mins <= 0) return 'Waktu habis';
    const hh = Math.floor(mins / 60);
    const mm = mins % 60;
    return hh ? `${hh} jam${mm ? ` ${mm} menit` : ''}` : `${mm} menit`;
  },
  /** Nilai untuk <input type="datetime-local"> dalam WIB. */
  toLocalInput: (d?: Date | string | null) => {
    if (!d) return '';
    const wib = new Date(new Date(d).getTime() + 7 * 3600_000);
    return wib.toISOString().slice(0, 16);
  },
  slotsLeft: (p: { maxSlots: number; takenSlots: number }) => Math.max(0, p.maxSlots - p.takenSlots),
  waLink: (phone?: string | null) => {
    if (!phone) return null;
    let digits = phone.replace(/\D/g, '');
    if (digits.startsWith('0')) digits = '62' + digits.slice(1);
    return `https://wa.me/${digits}`;
  },
  /** "Dimas Wicaksono" → "DW" */
  initials: (name?: string | null) =>
    (name ?? '')
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]!.toUpperCase())
      .join(''),
  /**
   * Serialisasi atribut tambahan dengan escape: h.attrs({ 'hx-post': url, disabled: true })
   * → ` hx-post="..." disabled`. Nilai null/undefined/false dilewati.
   */
  attrs: (o?: Record<string, unknown> | null) =>
    Object.entries(o ?? {})
      .filter(([, v]) => v !== null && v !== undefined && v !== false)
      .map(([k, v]) => (v === true ? ` ${k}` : ` ${k}="${escapeHtml(v)}"`))
      .join(''),
  /** Gabungkan kelas CSS kondisional: h.cx('a', cond && 'b') */
  cx: (...parts: unknown[]) => parts.filter((p) => typeof p === 'string' && p).join(' '),
};

export type ViewHelpers = typeof viewHelpers;

class FdeEta extends Eta {
  readonly helpers: ViewHelpers = viewHelpers;
}

/**
 * Satu instance Eta untuk seluruh aplikasi: dipakai Express (`res.render` / `@Render`)
 * dan ViewService (render ke string untuk fragmen HTMX & siaran SSE).
 * `<%= %>` di-escape otomatis; `<%~ %>` mentah (hanya untuk include/layout body/ikon).
 * `functionHeader` membuat `h` (helper) dan `component()` tersedia di setiap template —
 * Eta memanggil template dengan `this` = instance Eta.
 */
export const eta = new FdeEta({
  views: VIEWS_DIR,
  cache: process.env.NODE_ENV === 'production',
  // h          → helper (icon, attrs, cx, format tanggal, ...)
  // component  → render partial/komponen dengan props TERISOLASI. Berbeda dengan include()
  //              bawaan Eta 4 yang menggabungkan data parent ({...it, ...data}) sehingga prop
  //              parent (href, label, disabled, ...) bisa bocor ke komponen.
  functionHeader:
    'const h = this.helpers; const component = (name, props) => this.render(name, props ?? {}, options);',
});

/** Adapter view engine Express: path absolut dari Express → nama template relatif ke views/. */
export function etaExpressEngine(
  filePath: string,
  options: object,
  callback: (err: unknown, html?: string) => void,
) {
  try {
    callback(null, eta.render(relative(VIEWS_DIR, filePath), options));
  } catch (err) {
    callback(err);
  }
}

/** Render template Eta menjadi string HTML di luar siklus request (fragmen HTMX & SSE). */
@Injectable()
export class ViewService {
  readonly helpers = viewHelpers;

  render(template: string, locals: object = {}): string {
    return eta.render(template, locals);
  }

  /** Toast sebagai OOB swap ke #toasts (wrapper dibutuhkan karena htmx membuang elemen OOB terluar). */
  toast(kind: 'success' | 'error', message: string, title?: string, action?: { label: string; href: string }): string {
    return `<div hx-swap-oob="afterbegin:#toasts">${this.render('components/toast', { kind, message, title, action })}</div>`;
  }
}
