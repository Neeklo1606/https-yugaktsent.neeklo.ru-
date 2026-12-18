import './instrument';
import { NestFactory } from '@nestjs/core';
import { resolveMediaRoot } from './common/media-storage.util';
import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { rateLimitedPathsMiddleware } from './common/rate-limited-paths.middleware';

// BigInt JSON serialization (Nest / Express JSON)
Object.assign(BigInt.prototype, {
  toJSON(this: bigint) {
    return Number(this);
  },
});

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  const config = app.get(ConfigService);
  const isProduction = process.env.NODE_ENV === 'production';

  // Не раскрываем фреймворк в заголовке X-Powered-By
  app.disable('x-powered-by');
  // Варианты адресов входа и заявок мимо limit_req nginx (регистр, «/» в конце) → 404
  app.use(rateLimitedPathsMiddleware);

  const mediaRoot = resolveMediaRoot(config.get<string>('MEDIA_ROOT'));
  app.useStaticAssets(mediaRoot, { prefix: '/uploads/', index: false });

  const prefix = config.get<string>('API_PREFIX', '/api/v1');
  app.setGlobalPrefix(prefix);

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    }),
  );

  const corsOrigins = config
    .get<string>('CORS_ORIGINS', 'http://localhost:5173,http://localhost:5174')
    .split(',');
  app.enableCors({ origin: corsOrigins, credentials: true });

  // Swagger в продакшене выключен (карта всего API); включить временно: SWAGGER_ENABLED=1
  const swaggerEnabled = !isProduction || config.get<string>('SWAGGER_ENABLED') === '1';
  if (swaggerEnabled) {
    const swaggerConfig = new DocumentBuilder()
      .setTitle('Южный акцент API')
      .setDescription('API агрегатора недвижимости')
      .setVersion('0.1.0')
      .addBearerAuth()
      .build();
    const document = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup('docs', app, document);
  }

  const port = config.get<number>('API_PORT', 3000);
  // API_HOST=127.0.0.1 — порт API слушает только локально (снаружи только через nginx)
  const host = config.get<string>('API_HOST')?.trim();
  if (host) await app.listen(port, host);
  else await app.listen(port);
  console.log(`API running on http://${host || 'localhost'}:${port}${prefix}`);
  if (swaggerEnabled) console.log(`Swagger: http://localhost:${port}/docs`);
}

bootstrap();
