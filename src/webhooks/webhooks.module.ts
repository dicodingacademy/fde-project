import { Module } from '@nestjs/common';
import { TallySignatureGuard } from './tally-signature.guard';
import { WebhooksController } from './webhooks.controller';
import { WebhooksService } from './webhooks.service';

@Module({
  controllers: [WebhooksController],
  providers: [WebhooksService, TallySignatureGuard],
})
export class WebhooksModule {}
