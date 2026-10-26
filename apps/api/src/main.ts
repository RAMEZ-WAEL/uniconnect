import { buildApp } from './app.js';
import { purgeExpiredSessions } from './auth/sessions.js';
import { loadConfig } from './config.js';
import { createPool } from './db/pool.js';
import { createAdapterFactory } from './integrations/registry.js';
import { listSources, saveHealth, settingsOf } from './modules/sources-repo.js';

const config = loadConfig();
const db = createPool(config.databaseUrl);
const adapterFor = createAdapterFactory(config);
const app = await buildApp({ config, db, adapterFor });

const interrupted = await app.runner.recoverInterrupted();
if (interrupted)
  app.log.warn({ interrupted }, 'marked runs interrupted by the previous shutdown as failed');

async function checkAllSources() {
  try {
    for (const source of await listSources(db)) {
      await saveHealth(
        db,
        source.id,
        await adapterFor(source.key, settingsOf(source)).checkHealth(),
      );
    }
    await purgeExpiredSessions(db);
  } catch (error) {
    app.log.warn({ err: error }, 'background health check failed');
  }
}

let timer: NodeJS.Timeout | undefined;
if (config.healthCheckIntervalMs > 0) {
  void checkAllSources();
  timer = setInterval(checkAllSources, config.healthCheckIntervalMs);
  timer.unref();
}

const shutdown = async (signal: string) => {
  app.log.info({ signal }, 'shutting down');
  if (timer) clearInterval(timer);
  await app.close(); // waits for in-flight sync runs
  await db.end();
  process.exit(0);
};
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

await app.listen({ host: config.host, port: config.port });
