import { NestFactory, Reflector } from '@nestjs/core';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { RequestGuard } from './request.guard';
import { allowedOrigins } from './auth';
import { randomUUID } from 'node:crypto';
import { AppModule } from './app.module';
import { validateRuntime } from './core/config';
import { ValidationPipe, ClassSerializerInterceptor } from '@nestjs/common';
import { observeHttp } from './metrics/http';
import { log, startTracing, metrics } from './core/telemetry';
import { HttpExceptionFilter } from './common/filters/http-exception.filter';

import { Server as IOServer } from 'socket.io';
import { AuctionGateway } from './realtime';

export async function createApp() {
  startTracing('api');
  const adapter = new FastifyAdapter({
    bodyLimit: 65536,
    genReqId: () => randomUUID(),
    requestIdHeader: false,
  });
  observeHttp(adapter.getInstance());
  const app = await NestFactory.create<NestFastifyApplication>(AppModule, adapter, {
    logger: false,
    abortOnError: false,
  });
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }),
  );
  app.useGlobalInterceptors(new ClassSerializerInterceptor(app.get(Reflector)));
  app.useGlobalFilters(new HttpExceptionFilter());

  app.useGlobalGuards(app.get(RequestGuard));
  app.enableCors({
    origin: allowedOrigins,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'X-CSRF-Token',
      'X-Organization-Id',
      'Idempotency-Key',
      'Cookie',
    ],
  });

  app.setGlobalPrefix('/api/v1');
  await app.enableShutdownHooks();

  // Подключаем Socket.IO к тому же HTTP-серверу, что и Fastify
  const io = new IOServer(adapter.getInstance().server, {
    cors: { origin: allowedOrigins, credentials: true },
    allowRequest: (req, done) => done(null, allowedOrigins.includes(req.headers.origin ?? '')),
    maxHttpBufferSize: 65536,
    path: '/socket.io',
    transports: ['websocket', 'polling'],
  });

  // Инициализируем auction gateway с экземпляром Socket.IO
  const auctionGateway = app.get(AuctionGateway);
  io.on('connection', (socket) => {
    metrics.sockets.inc();
    socket.once('disconnect', () => metrics.sockets.dec());
  });
  auctionGateway.setIo(io);

  return app;
}
async function bootstrap() {
  const { port } = validateRuntime('api');
  const app = await createApp();
  await app.listen(port, process.env.NODE_ENV === 'development' ? '127.0.0.1' : '0.0.0.0');
  log.info({ operation: 'api.start', port, outcome: 'ok' });
}

if (require.main === module)
  bootstrap().catch(() => {
    log.error({ operation: 'api.start', code: 'BOOTSTRAP_FAILED' });
    process.exit(1);
  });
