import { buildApp } from './app';
import { loadConfig } from './config';

async function main(): Promise<void> {
  const config = loadConfig();
  const app = await buildApp({ config });

  const sweepEvery = 60_000;
  const timer = setInterval(() => {
    try {
      app.sweep();
    } catch (err) {
      app.fastify.log.error({ err: (err as Error).message }, 'sweep failed');
    }
  }, sweepEvery);
  timer.unref();

  app.sweep();

  const shutdown = async (signal: string) => {
    app.fastify.log.warn({ signal }, 'shutting down');
    clearInterval(timer);
    app.waiters.clear();
    await app.fastify.close();
    app.db.close();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  await app.fastify.listen({ host: config.host, port: config.port });
  app.fastify.log.warn(
    { port: config.port, name: config.serverName, tls: config.tls !== null },
    'relay listening (zero-knowledge mode: no plaintext location data is ever stored)',
  );
}

main().catch((err) => {
  console.error('fatal:', (err as Error).message);
  process.exit(1);
});
