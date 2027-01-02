import { Logger, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { MicroserviceOptions, Transport } from '@nestjs/microservices';
import { InboxHandlerRegistry, InboxReceiver, InboxRmqServer } from '@sellgar/outbox';
import { HealthService } from './health/health.service';
import { AppModule } from './app.module';
import { RpcHttpExceptionFilter } from './common/rpc-http-exception.filter';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);
  app.enableShutdownHooks();
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  app.useGlobalFilters(new RpcHttpExceptionFilter());
  const config = app.get(ConfigService);
  const urls = [
    {
      port: Number(config.get('AMQP_PORT')),
      hostname: config.getOrThrow<string>('AMQP_HOSTNAME'),
      username: config.getOrThrow<string>('AMQP_USERNAME'),
      password: config.getOrThrow<string>('AMQP_PASSWORD'),
    },
  ];
  const commands = app.connectMicroservice<MicroserviceOptions>(
    {
      transport: Transport.RMQ,
      options: {
        urls,
        persistent: true,
        queue: config.getOrThrow('AMQP_STORE_SRV_COMMAND_QUEUE'),
        queueOptions: { durable: true },
      },
    },
    { inheritAppConfig: true },
  );
  const events = app.connectMicroservice({
    strategy: new InboxRmqServer(
      {
        urls,
        persistent: true,
        queue: config.getOrThrow('AMQP_STORE_SRV_EVENT_QUEUE'),
        exchange: config.getOrThrow('AMQP_EVENTS_EXCHANGE'),
      },
      app.get(InboxReceiver),
      app.get(InboxHandlerRegistry),
    ),
  });
  const health = app.get(HealthService);
  commands.status.subscribe((status) => {
    health.setConsumerConnected('commands', status === 'connected' || status === 'unblocked');
  });
  events.status.subscribe((status) => {
    health.setConsumerConnected('events', status === 'connected' || status === 'unblocked');
  });
  const port = Number(config.get('PORT') ?? '8080');
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT must be a valid TCP port');
  }
  await app.init();
  await app.startAllMicroservices();
  await app.listen(port);
  Logger.log('Store service started', 'Bootstrap');
}
void bootstrap().catch((error) => {
  Logger.error(error instanceof Error ? error.message : 'Store bootstrap failed', 'Bootstrap');
  process.exitCode = 1;
});
