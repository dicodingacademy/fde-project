import { Module } from '@nestjs/common';
import { ApiKeyGuard } from './api-key.guard';
import { IntegrationsApiController } from './api.controller';
import { IntegrationsApiService } from './api.service';
import { IntegrationsController } from './integrations.controller';
import { IntegrationsService } from './integrations.service';
import { WebhookDispatcher } from './webhook.dispatcher';

/**
 * Integrasi pihak luar: REST API `/api/v1` (API key), webhook keluar (outbox + dispatcher),
 * halaman admin /admin/integrations, dan dokumentasi /docs/api. Event dicatat lewat fungsi
 * `recordEvent()` (events.ts) di transaksi masing-masing modul, tanpa dependensi ke modul ini.
 */
@Module({
  controllers: [IntegrationsApiController, IntegrationsController],
  providers: [ApiKeyGuard, IntegrationsApiService, IntegrationsService, WebhookDispatcher],
})
export class IntegrationsModule {}
