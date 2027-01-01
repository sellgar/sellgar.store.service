#!/usr/bin/env node
// One-time/recovery operation. Storefront reads never invoke this script or Product.
require('reflect-metadata');
const { DataSource } = require('typeorm');
const { ClientProxyFactory, Transport } = require('@nestjs/microservices');
const { firstValueFrom, timeout } = require('rxjs');
const { StoreDatabaseOptions } = require('../dist/database/store-database.options');

async function main() {
  const env = process.env;
  const source = new DataSource(StoreDatabaseOptions.create(env));
  const proxy = ClientProxyFactory.create({
    transport: Transport.RMQ,
    options: {
      urls: [{ hostname: env.AMQP_HOSTNAME, port: Number(env.AMQP_PORT), username: env.AMQP_USERNAME, password: env.AMQP_PASSWORD }],
      queue: env.AMQP_STORE_SRV_COMMAND_QUEUE,
      queueOptions: { durable: true },
      persistent: true,
    },
  });
  try {
    await source.initialize();
    const products = await source.query('SELECT product_uuid FROM product_snapshot ORDER BY product_uuid');
    let completed = 0;
    for (const { product_uuid } of products) {
      await firstValueFrom(proxy.send({ cmd: 'store.catalog.synchronize' }, { productUuid: product_uuid }).pipe(timeout(30000)));
      completed++;
    }
    console.log(`Store catalog display data synchronized: ${completed} products`);
  } finally {
    await proxy.close();
    if (source.isInitialized) await source.destroy();
  }
}
main().catch(error => { console.error(error instanceof Error ? error.message : 'Catalog synchronization failed'); process.exitCode = 1; });
