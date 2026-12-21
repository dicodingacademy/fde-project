import { CanActivate, ExecutionContext, Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Verifikasi header `tally-signature`:
 *   base64( HMAC-SHA256( TALLY_SIGNING_SECRET, body ) )
 * Dihitung dari raw body (byte persis yang dikirim Tally). Sebagai fallback, dicoba juga
 * JSON.stringify(body) — cara yang dicontohkan di dokumentasi Tally.
 */
@Injectable()
export class TallySignatureGuard implements CanActivate {
  private readonly logger = new Logger(TallySignatureGuard.name);

  constructor(private readonly config: ConfigService) {}

  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest<Request>();
    const secret = this.config.get<string>('TALLY_SIGNING_SECRET');
    if (!secret) {
      this.logger.error('TALLY_SIGNING_SECRET belum diset — semua webhook ditolak.');
      throw new UnauthorizedException('Webhook signing secret not configured');
    }

    const received = req.get('tally-signature');
    if (!received) throw new UnauthorizedException('Missing tally-signature header');

    const candidates: Buffer[] = [];
    if (req.rawBody?.length) candidates.push(req.rawBody);
    if (req.body && typeof req.body === 'object') candidates.push(Buffer.from(JSON.stringify(req.body)));

    const ok = candidates.some((body) => safeEqual(sign(secret, body), received));
    if (!ok) {
      this.logger.warn(`Signature Tally tidak valid dari ${req.ip}`);
      throw new UnauthorizedException('Invalid signature');
    }
    return true;
  }
}

export function sign(secret: string, body: Buffer | string): string {
  return createHmac('sha256', secret).update(body).digest('base64');
}

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}
