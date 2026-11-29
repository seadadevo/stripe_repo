import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { AppModule } from './app.module';

/**
 * SAP_MAPPING: SAP NetWeaver AS ABAP System Startup / ICM & SICF HTTP Dispatcher Bootstrap.
 * Enables rawBody preservation for Stripe webhook HMAC signature verification (SICF raw payload)
 * and registers a global ValidationPipe analogous to ABAP DDIC input type conversion & checks.
 */
async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, { rawBody: true });

  app.enableCors({
    origin: true,
    credentials: true,
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
    }),
  );

  const port = process.env.PORT ?? 3000;
  await app.listen(port);
}

void bootstrap();
