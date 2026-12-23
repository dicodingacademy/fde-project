import { Body, Controller, Get, HttpException, Param, ParseUUIDPipe, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AdminGuard } from '../common/guards';
import { adminNavbar } from '../views/presenters';
import { API_SCOPES, RATE_LIMIT_PER_MIN } from './api-key.guard';
import { WEBHOOK_EVENTS } from './events';
import { IntegrationsService } from './integrations.service';
import { buildOpenApi } from './openapi';
import { MAX_ATTEMPTS } from './webhook.dispatcher';

const back = (res: Response, flash: string, kind?: 'error') =>
  res.redirect(303, `/admin/integrations?flash=${encodeURIComponent(flash)}${kind ? '&flashKind=error' : ''}`);

/** Jalankan aksi admin; error validasi kembali sebagai toast, bukan halaman error. */
async function act(res: Response, fn: () => Promise<string>) {
  try {
    back(res, await fn());
  } catch (e) {
    if (e instanceof HttpException && e.getStatus() < 500) return back(res, e.message, 'error');
    throw e;
  }
}

@Controller()
export class IntegrationsController {
  constructor(private readonly integrations: IntegrationsService) {}

  // ── Dokumentasi publik (tanpa data, tanpa rahasia) ──────────────────────
  @Get('docs/api')
  docs(@Res() res: Response) {
    res.render('pages/api-docs', {
      title: 'Dokumentasi API & Webhook',
      chrome: 'none',
      baseUrl: (process.env.APP_URL ?? 'http://localhost:3000').replace(/\/$/, ''),
      scopes: API_SCOPES,
      events: WEBHOOK_EVENTS,
      rateLimit: RATE_LIMIT_PER_MIN,
      maxAttempts: MAX_ATTEMPTS,
    });
  }

  @Get('docs/api/openapi.json')
  openapi() {
    return buildOpenApi((process.env.APP_URL ?? 'http://localhost:3000').replace(/\/$/, ''));
  }

  // ── Halaman admin ──────────────────────────────────────────────────────
  @Get('admin/integrations')
  @UseGuards(AdminGuard)
  async page(@Req() req: Request, @Res() res: Response, @Query('flash') flash?: string, @Query('flashKind') flashKind?: string) {
    await this.render(req, res, { flash, flashKind: flashKind === 'error' ? 'error' : undefined });
  }

  private async render(req: Request, res: Response, extra: Record<string, unknown>) {
    const [keys, endpoints, deliveries] = await Promise.all([
      this.integrations.listKeys(),
      this.integrations.listEndpoints(),
      this.integrations.recentDeliveries(),
    ]);
    res.render('pages/admin/integrations', {
      title: 'Integrasi',
      navbar: adminNavbar(req.user!, 'integrations'),
      keys,
      endpoints,
      deliveries,
      scopes: API_SCOPES,
      events: WEBHOOK_EVENTS,
      ...extra,
    });
  }

  /** Token/secret ditampilkan sekali di respons ini (bukan lewat redirect, agar tidak tersimpan di URL/riwayat). */
  private async reveal(req: Request, res: Response, fn: () => Promise<{ title: string; note: string; value: string }>) {
    try {
      const reveal = await fn();
      res.set('Cache-Control', 'no-store');
      await this.render(req, res, { reveal });
    } catch (e) {
      if (e instanceof HttpException && e.getStatus() < 500) return back(res, e.message, 'error');
      throw e;
    }
  }

  @Post('admin/integrations/keys')
  @UseGuards(AdminGuard)
  createKey(@Body() body: { name?: string; scopes?: unknown }, @Req() req: Request, @Res() res: Response) {
    return this.reveal(req, res, async () => {
      const k = await this.integrations.createKey(body.name, body.scopes, req.user!.email);
      return {
        title: `API key "${k.name}" dibuat`,
        note: 'Salin sekarang dan simpan di tempat aman (secret manager). Key ini tidak akan ditampilkan lagi.',
        value: k.token,
      };
    });
  }

  @Post('admin/integrations/keys/:id/revoke')
  @UseGuards(AdminGuard)
  revokeKey(@Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    return act(res, async () => `API key "${(await this.integrations.revokeKey(id)).name}" dicabut. Request dengan key ini langsung ditolak.`);
  }

  @Post('admin/integrations/webhooks')
  @UseGuards(AdminGuard)
  createEndpoint(
    @Body() body: { url?: string; description?: string; events?: unknown; all?: string },
    @Req() req: Request,
    @Res() res: Response,
  ) {
    return this.reveal(req, res, async () => {
      const e = await this.integrations.createEndpoint(body, req.user!.email);
      return {
        title: `Endpoint ${e.url} ditambahkan`,
        note: 'Berikan signing secret ini ke pengelola endpoint untuk memverifikasi header FDE-Signature. Secret tidak akan ditampilkan lagi.',
        value: e.secret,
      };
    });
  }

  @Post('admin/integrations/webhooks/:id/rotate')
  @UseGuards(AdminGuard)
  rotate(@Param('id', ParseUUIDPipe) id: string, @Req() req: Request, @Res() res: Response) {
    return this.reveal(req, res, async () => {
      const e = await this.integrations.rotateSecret(id);
      return {
        title: `Secret baru untuk ${e.url}`,
        note: 'Secret lama langsung tidak berlaku. Perbarui secret di sisi penerima sekarang juga.',
        value: e.secret,
      };
    });
  }

  @Post('admin/integrations/webhooks/:id/toggle')
  @UseGuards(AdminGuard)
  toggle(@Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    return act(res, async () => {
      const e = await this.integrations.toggleEndpoint(id);
      return `${e.url} ${e.active ? 'diaktifkan' : 'dinonaktifkan'}.`;
    });
  }

  @Post('admin/integrations/webhooks/:id/test')
  @UseGuards(AdminGuard)
  test(@Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    return act(res, async () => `Event ping dikirim ke ${(await this.integrations.sendTest(id)).url}. Lihat hasilnya di riwayat kiriman.`);
  }

  @Post('admin/integrations/webhooks/:id/delete')
  @UseGuards(AdminGuard)
  remove(@Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    return act(res, async () => `Endpoint ${(await this.integrations.deleteEndpoint(id)).url} dihapus.`);
  }

  @Post('admin/integrations/deliveries/:id/redeliver')
  @UseGuards(AdminGuard)
  redeliver(@Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    return act(res, async () => {
      await this.integrations.redeliver(id);
      return 'Kiriman dijadwalkan ulang.';
    });
  }
}
