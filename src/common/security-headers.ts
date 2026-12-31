import type { NextFunction, Request, Response } from 'express';

/**
 * Header keamanan untuk semua respons (tanpa dependensi tambahan).
 *
 * CSP: script hanya dari server sendiri (htmx disajikan dari /static/vendor, perilaku halaman di
 * /static/js/app.js), jadi template tidak boleh memuat <script> inline atau atribut on*=.
 * style-src masih 'unsafe-inline' karena template memakai atribut style= dan htmx menyisipkan
 * <style> indikatornya; risiko injeksi CSS jauh lebih kecil daripada script.
 * img-src https: karena banner dari Tally ditampilkan dari URL asalnya sampai selesai diunduh.
 * Rute yang butuh kebijakan lain (mis. banner SVG bawaan) cukup menimpa headernya sendiri.
 */
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data: https:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

export function securityHeaders(_req: Request, res: Response, next: NextFunction) {
  res.setHeader('Content-Security-Policy', CSP);
  res.setHeader('X-Frame-Options', 'DENY'); // browser lama yang belum paham frame-ancestors
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  // HSTS hanya di produksi (selalu HTTPS di balik proxy); di localhost justru mengganggu.
  if (process.env.NODE_ENV === 'production') res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  next();
}
