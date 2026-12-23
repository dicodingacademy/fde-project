import { createHash } from 'node:crypto';
import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { and, eq, isNull } from 'drizzle-orm';
import type { Request, Response } from 'express';
import { DB, type Database } from '../db/db.module';
import { apiKeys } from '../db/schema';

export const API_SCOPES = {
  read: 'Membaca proyek, alokasi, proposal, dan peserta.',
  'contacts:read': 'Ikut membaca kontak PIC UMKM (data pribadi).',
  'students:write': 'Menambah dan memperbarui whitelist peserta.',
} as const;
export type ApiScope = keyof typeof API_SCOPES;

export const hashApiKey = (token: string) => createHash('sha256').update(token).digest('hex');

const SCOPE_KEY = 'api:scope';
/** Scope yang wajib dimiliki API key untuk endpoint ini. */
export const RequireScope = (scope: ApiScope) => SetMetadata(SCOPE_KEY, scope);

export const RATE_LIMIT_PER_MIN = 120;

export interface ApiClient {
  id: string;
  name: string;
  scopes: string[];
}

declare module 'express-serve-static-core' {
  interface Request {
    apiClient?: ApiClient;
  }
}

/**
 * Autentikasi REST `/api/v1`: `Authorization: Bearer fde_…`. Tidak memakai cookie sesi sama sekali,
 * sehingga tidak terpengaruh login admin di browser (dan tidak rawan CSRF).
 * Rate limit sederhana per key (jendela tetap 1 menit, per instance).
 */
@Injectable()
export class ApiKeyGuard implements CanActivate {
  private readonly windows = new Map<string, { start: number; count: number }>();
  private readonly lastTouched = new Map<string, number>();

  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<Request>();
    const res = ctx.switchToHttp().getResponse<Response>();
    const m = /^Bearer\s+(\S+)$/i.exec(req.get('authorization') ?? '');
    if (!m) throw new UnauthorizedException('Sertakan header Authorization: Bearer <API key>.');

    const [key] = await this.db
      .select({ id: apiKeys.id, name: apiKeys.name, scopes: apiKeys.scopes })
      .from(apiKeys)
      .where(and(eq(apiKeys.keyHash, hashApiKey(m[1]!)), isNull(apiKeys.revokedAt)));
    if (!key) throw new UnauthorizedException('API key tidak valid atau sudah dicabut.');

    const now = Date.now();
    const w = this.windows.get(key.id);
    const win = w && now - w.start < 60_000 ? w : { start: now, count: 0 };
    win.count++;
    this.windows.set(key.id, win);
    res.set('X-RateLimit-Limit', String(RATE_LIMIT_PER_MIN));
    res.set('X-RateLimit-Remaining', String(Math.max(0, RATE_LIMIT_PER_MIN - win.count)));
    if (win.count > RATE_LIMIT_PER_MIN) {
      res.set('Retry-After', String(Math.ceil((win.start + 60_000 - now) / 1000)));
      throw new HttpException('Batas 120 request per menit terlampaui.', HttpStatus.TOO_MANY_REQUESTS);
    }

    const scope = this.reflector.getAllAndOverride<ApiScope | undefined>(SCOPE_KEY, [ctx.getHandler(), ctx.getClass()]);
    if (scope && !key.scopes.includes(scope)) {
      throw new ForbiddenException(`API key ini tidak memiliki scope "${scope}".`);
    }
    // last_used_at cukup diperbarui paling sering sekali per menit.
    if (now - (this.lastTouched.get(key.id) ?? 0) > 60_000) {
      this.lastTouched.set(key.id, now);
      void this.db.update(apiKeys).set({ lastUsedAt: new Date() }).where(eq(apiKeys.id, key.id)).catch(() => {});
    }
    req.apiClient = key;
    return true;
  }
}
