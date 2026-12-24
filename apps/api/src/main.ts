import { type App, buildApp } from './app.js';
import { purgeExpiredSessions } from './auth/sessions.js';
import { loadConfig } from './config.js';
import { createPool } from './db/pool.js';
import { createAdapterFactory } from './integrations/registry.js';
import { listSources, saveHealth, settingsOf } from './modules/sources-repo.js';

const config = loadConfig();
let log: Pick<App['log'], 'warn'> = console;
const db = createPool(config.databaseUrl, undefined, (error) =>
  log.warn({ err: error }, 'database connection lost, the pool opens a new one'),
);
const adapterFor = createAdapterFactory(config);
const app = await buildApp({ config, db, adapterFor });
log = app.log;

const interrupted = await app.runner.recoverInterrupted();
if (interrupted)
  app.log.warn({ interrupted }, 'marked runs interrupted by the previous shutdown as failed');

let checking = false;
async function checkAllSources() {
  if (checking) return; // a slow source must not pile up checks
  checking = true;
  try {
    // Another API process may have died in the middle of a run. This one takes over the cleaning up.
    const abandoned = await app.runner.recoverInterrupted();
    if (abandoned) app.log.warn({ abandoned }, 'marked abandoned runs as failed');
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
  } finally {
    checking = false;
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
