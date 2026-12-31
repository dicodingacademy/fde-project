import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import { dirname, join } from 'node:path';
import { AppModule } from './app.module';
import { HttpExceptionFilter } from './common/http-exception.filter';
import { securityHeaders } from './common/security-headers';
import { sessionMiddleware } from './common/session';
import { etaExpressEngine, VIEWS_DIR } from './common/view.service';
import { ensureUploadDir, UPLOAD_DIR } from './uploads/banner.storage';

async function bootstrap() {
  // rawBody: true → req.rawBody tersedia untuk verifikasi HMAC webhook Tally.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true });
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) throw new Error('SESSION_SECRET wajib diisi (minimal 32 karakter).');

  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(securityHeaders);
  app.use(cookieParser(secret));
  app.use(sessionMiddleware);
  app.useStaticAssets(join(__dirname, '..', 'public'), { prefix: '/static/' });
  // htmx disajikan sendiri dari node_modules (bukan CDN). URL di layout memuat ?v=<versi> → cache panjang aman.
  for (const [name, file] of [['htmx', 'htmx.org/dist/htmx.min.js'], ['htmx-ext-sse', 'htmx-ext-sse/sse.js']]) {
    app.useStaticAssets(dirname(require.resolve(file)), { prefix: `/static/vendor/${name}/`, maxAge: '30d', index: false });
  }
  // Foto unggahan admin. Nama file UUID (tak pernah ditimpa) → cache panjang; nosniff agar browser
  // tidak menebak tipe konten dari isi file.
  await ensureUploadDir();
  app.useStaticAssets(UPLOAD_DIR, {
    prefix: '/uploads/',
    immutable: true,
    maxAge: '365d',
    dotfiles: 'deny',
    setHeaders: (res) => res.setHeader('X-Content-Type-Options', 'nosniff'),
  });
  app.engine('eta', etaExpressEngine);
  app.setBaseViewsDir(VIEWS_DIR);
  app.setViewEngine('eta');
  app.useGlobalFilters(new HttpExceptionFilter());
  app.enableShutdownHooks();

  const port = Number(process.env.PORT ?? 3000);
  await app.listen(port);
  Logger.log(`FDE UMKM berjalan di http://localhost:${port}`, 'Bootstrap');
}
void bootstrap();
