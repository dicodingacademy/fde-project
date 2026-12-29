import { Controller, Get, NotFoundException, Param, Res } from '@nestjs/common';
import type { Response } from 'express';
import { defaultBannerSvg } from './default-banner';

/** Motif batik bawaan untuk proyek tanpa foto. Publik: hanya hiasan, tak memuat data proyek. */
@Controller('banners/default')
export class DefaultBannerController {
  @Get(':file')
  svg(@Param('file') file: string, @Res() res: Response) {
    const m = file.match(/^([A-Za-z0-9-]{1,64})\.svg$/);
    if (!m) throw new NotFoundException();
    res
      .type('image/svg+xml')
      .set({
        // URL berversi (?v=) → aman di-cache lama. CSP: SVG tak boleh menjalankan/menarik apa pun.
        'Cache-Control': 'public, max-age=31536000, immutable',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'",
        'X-Content-Type-Options': 'nosniff',
      })
      .send(defaultBannerSvg(m[1]!));
  }
}
