import { Module } from '@nestjs/common';
import { DesignPreviewController } from './design-preview.controller';

/** Pratinjau desain di /design — hanya untuk pengembangan (tidak dimuat saat NODE_ENV=production). */
@Module({ controllers: [DesignPreviewController] })
export class DesignPreviewModule {}
