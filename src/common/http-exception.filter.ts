import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import type { Request, Response } from 'express';
import { isHtmx } from './session';

/**
 * - 401 pada halaman biasa → redirect ke /auth/login; pada HTMX → header HX-Redirect.
 * - Error lain dirender sebagai halaman / fragmen toast. Endpoint JSON (/api/*) tetap JSON.
 */
@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger('HTTP');

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const req = ctx.getRequest<Request>();
    const res = ctx.getResponse<Response>();
    if (res.headersSent) return;

    const status = exception instanceof HttpException ? exception.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR;
    const message =
      exception instanceof HttpException ? extractMessage(exception) : 'Terjadi kesalahan pada server.';
    if (status >= 500) this.logger.error(exception instanceof Error ? exception.stack : exception);

    if (req.path.startsWith('/api/v1/') || req.path === '/api/v1') {
      // Format error REST API integrasi (lihat /docs/api).
      const code =
        { 400: 'validation_error', 401: 'unauthorized', 403: 'forbidden', 404: 'not_found', 413: 'payload_too_large', 429: 'rate_limited' }[status] ??
        (status >= 500 ? 'internal_error' : 'error');
      res.status(status).json({ error: { code, message: status >= 500 ? 'Terjadi kesalahan pada server.' : message } });
      return;
    }
    if (req.path.startsWith('/api/')) {
      res.status(status).json({ statusCode: status, message });
      return;
    }
    // File unggahan melewati batas multer (sebelum handler jalan) → kembali ke halaman edit dengan pesan.
    const upload = req.method === 'POST' && req.path.match(/^\/admin\/projects\/([0-9a-f-]{36})\/banner$/);
    if (status === HttpStatus.PAYLOAD_TOO_LARGE && upload) {
      res.redirect(303, `/admin/projects/${upload[1]}?flash=${encodeURIComponent('Ukuran foto maksimal 5 MB.')}&flashKind=error`);
      return;
    }
    if (status === HttpStatus.UNAUTHORIZED) {
      const next = encodeURIComponent(req.originalUrl);
      if (isHtmx(req)) {
        res.set('HX-Redirect', `/auth/login?next=${next}`).status(204).end();
      } else {
        res.redirect(`/auth/login?next=${next}`);
      }
      return;
    }
    if (isHtmx(req)) {
      // Fragmen toast; HX-Reswap supaya tetap ditampilkan walau status ≥ 400.
      res
        .status(200)
        .set('HX-Reswap', 'none')
        .render('components/toast', { kind: 'error', message }, (err, html) => {
          if (err) return res.end(message);
          res.send(`<div hx-swap-oob="afterbegin:#toasts">${html}</div>`);
        });
      return;
    }
    res.status(status).render('pages/error', { status, message });
  }
}

function extractMessage(e: HttpException): string {
  const r = e.getResponse();
  if (typeof r === 'string') return r;
  const m = (r as { message?: string | string[] }).message;
  return Array.isArray(m) ? m.join(', ') : (m ?? e.message);
}
