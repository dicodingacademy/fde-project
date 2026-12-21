import { Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import { TallySignatureGuard } from './tally-signature.guard';
import type { TallyWebhookPayload } from './tally.types';
import { WebhooksService } from './webhooks.service';

@Controller('api/webhooks')
export class WebhooksController {
  constructor(private readonly webhooks: WebhooksService) {}

  /**
   * Selalu 200 untuk payload yang sah (termasuk duplikat) agar Tally berhenti retry.
   * 401 bila signature salah; 5xx bila DB gagal → Tally akan retry otomatis.
   */
  @Post('tally')
  @HttpCode(200)
  @UseGuards(TallySignatureGuard)
  async tally(@Body() payload: TallyWebhookPayload) {
    const result = await this.webhooks.ingestTally(payload);
    return { ok: true, ...result };
  }
}
