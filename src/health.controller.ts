import { Controller, Get, Inject, Res } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Response } from 'express';
import { DB, type Database } from './db/db.module';

/** Liveness/readiness untuk Docker HEALTHCHECK & load balancer: 200 bila DB bisa dijangkau. */
@Controller()
export class HealthController {
  constructor(@Inject(DB) private readonly db: Database) {}

  @Get('healthz')
  async health(@Res() res: Response) {
    try {
      await this.db.execute(sql`select 1`);
      res.set('Cache-Control', 'no-store').json({ status: 'ok' });
    } catch {
      res.status(503).set('Cache-Control', 'no-store').json({ status: 'error', db: 'unreachable' });
    }
  }
}
