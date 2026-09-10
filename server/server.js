import cluster from 'node:cluster';
import { availableParallelism } from 'node:os';
import mongoose from 'mongoose';
import { attachPrimaryRelay, attachWorkerListener } from './services/clusterBus.js';
import { testHrpmsOnStartup } from './controllers/iisPersonnelController.js';
import { warmGlitchCandidateCache } from './controllers/iisTransactionController.js';
import { warmIisDataCaches } from './services/iisDataCacheService.js';
import { backfillTransactionDates } from './services/iisTransactionMaintenance.js';
import { refreshVeraConfig } from './services/veraConfigService.js';
import { connectDb } from './config/db.js';
import { env } from './config/env.js';
import app from './app.js';

let httpServer = null;
let shuttingDown = false;

// Gracefully shut down so nodemon restarts (and normal termination) never leave
// a zombie `node` process behind. On Windows, nodemon frequently fails to hard-
// kill the previous child; without this handler each dev file-save would leave a
// process holding the Mongo connection + timers alive, and they accumulate until
// the machine runs out of memory ("Fatal process out of memory: Zone" on the
// next spawn). Closing the handles here lets every old process exit cleanly.
const shutdown = async (signal) => {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\n[server] Received ${signal}. Shutting down gracefully...`);

  // Force-exit fallback in case something refuses to close in time.
  const forceExit = setTimeout(() => {
    console.error('[server] Forced exit after timeout.');
    process.exit(0);
  }, 8000);
  forceExit.unref();

  try {
    if (httpServer) {
      await new Promise((resolve) => httpServer.close(resolve));
    }
    await mongoose.connection.close(false);
  } catch (error) {
    console.error('[server] Error during shutdown:', error.message);
  } finally {
    clearTimeout(forceExit);
    process.exit(0);
  }
};

// SIGUSR2 is the signal nodemon uses to trigger a restart.
['SIGINT', 'SIGTERM', 'SIGUSR2'].forEach((signal) => {
  process.once(signal, () => shutdown(signal));
});

const startServer = async () => {
  try {
    await connectDb();
    // Load VERA's saved configuration before serving: the provider layer reads it
    // synchronously, and without this the first requests after a restart would
    // silently run on the environment defaults rather than what an administrator
    // configured in Settings.
    await refreshVeraConfig();

    attachWorkerListener(); // apply cache invalidations announced by sibling workers

    httpServer = app.listen(env.port, env.host, () => {
      testHrpmsOnStartup(); // fire-and-forget startup health check
      // Stagger the warm-up across workers. Every worker holds its own snapshot,
      // so without this N workers would each pull the same ~30 MB from Atlas at
      // the same instant on every restart.
      const stagger = (cluster.worker?.id ? cluster.worker.id - 1 : 0) * 1500;
      setTimeout(() => {
        warmIisDataCaches(); // pre-warm IIS dashboard/data caches so first request is instant
        warmGlitchCandidateCache(); // IIS Glitches has its own snapshot — warm it too
      }, stagger).unref();
      backfillTransactionDates(); // fire-and-forget: normalize legacy transactionDate values
    });
  } catch (error) {
    console.error('Failed to start server:', error.message);
    process.exit(1);
  }
};

/**
 * Optional in-process load balancing.
 *
 * `CLUSTER_WORKERS` forks N request-handling workers behind the OS's own socket
 * balancer, with the primary supervising restarts and relaying cache
 * invalidations between them.
 *
 * Default is 1 — a single process, i.e. exactly the previous behaviour.
 *
 * Raise it DELIBERATELY, because clustering is not free here. Each worker keeps
 * its OWN copy of the IIS snapshot, so N workers means N× the memory and N×
 * the cold Atlas transfer. It buys concurrency on CPU-bound work and isolation
 * from a crash; it does not make the snapshot load faster. On the measured
 * profile — warm responses of 31-125ms, and a cold path that is network transfer
 * rather than CPU — 2 workers is a sensible ceiling for this dataset, and 1 is
 * genuinely fine.
 */
const workerCount = Math.max(1, Math.min(Number(process.env.CLUSTER_WORKERS) || 1, availableParallelism()));

if (workerCount > 1 && cluster.isPrimary) {
  console.log(`[cluster] primary ${process.pid} starting ${workerCount} workers`);
  attachPrimaryRelay();
  for (let i = 0; i < workerCount; i += 1) cluster.fork();

  cluster.on('exit', (worker, code, signal) => {
    if (shuttingDown) return;
    console.warn(`[cluster] worker ${worker.process.pid} exited (${signal || code}) — restarting`);
    cluster.fork();
  });

  // Forward shutdown signals so workers close their Mongo connections cleanly
  // instead of being orphaned (the same problem the single-process handler
  // above already solves for nodemon restarts).
  ['SIGINT', 'SIGTERM', 'SIGUSR2'].forEach((signal) => {
    process.once(signal, () => {
      shuttingDown = true;
      Object.values(cluster.workers).forEach((worker) => worker?.kill(signal));
      setTimeout(() => process.exit(0), 3000).unref();
    });
  });
} else {
  startServer();
}
