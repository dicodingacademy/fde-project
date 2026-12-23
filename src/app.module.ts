import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AdminModule } from './admin/admin.module';
import { AuthModule } from './auth/auth.module';
import { CommonModule } from './common/common.module';
import { DbModule } from './db/db.module';
import { DesignPreviewModule } from './design-preview/design-preview.module';
import { HealthController } from './health.controller';
import { IntegrationsModule } from './integrations/integrations.module';
import { NotificationsModule } from './notifications/notifications.module';
import { DefaultBannerController } from './uploads/default-banner.controller';
import { EventsModule } from './events/events.module';
import { ProjectsModule } from './projects/projects.module';
import { WebhooksModule } from './webhooks/webhooks.module';

@Module({
  imports: [
    NotificationsModule,
    IntegrationsModule,
    ConfigModule.forRoot({ isGlobal: true }),
    DbModule,
    CommonModule,
    EventsModule,
    AuthModule,
    WebhooksModule,
    ProjectsModule,
    AdminModule,
    ...(process.env.NODE_ENV === 'production' ? [] : [DesignPreviewModule]),
  ],
  controllers: [HealthController, DefaultBannerController],
})
export class AppModule {}
