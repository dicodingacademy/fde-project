import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { ProposalsService } from './proposals.service';

/** Tiap 30 detik: kirim pengingat menjelang tenggat, lalu lepas slot yang tenggatnya lewat (ProposalsService). */
@Injectable()
export class ProposalExpiryScheduler implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(ProposalExpiryScheduler.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly proposals: ProposalsService) {}

  onApplicationBootstrap() {
    this.timer = setInterval(() => void this.tick(), 30_000);
    void this.tick();
  }

  onApplicationShutdown() {
    clearInterval(this.timer);
  }

  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      const r = await this.proposals.sendReminders();
      if (r) this.logger.log(`${r} pengingat proposal dikirim`);
      const n = await this.proposals.expireOverdue();
      if (n) this.logger.log(`${n} slot dilepas karena proposal tidak dikirim tepat waktu`);
    } catch (e) {
      this.logger.error('Gagal memproses batas waktu proposal', e as Error);
    } finally {
      this.running = false;
    }
  }
}
