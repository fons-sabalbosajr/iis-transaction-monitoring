import mongoose from 'mongoose';
import { testHrpmsOnStartup } from './controllers/iisPersonnelController.js';
import { warmIisDataCaches } from './services/iisDataCacheService.js';
import { backfillTransactionDates } from './services/iisTransactionMaintenance.js';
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

    httpServer = app.listen(env.port, env.host, () => {
      testHrpmsOnStartup(); // fire-and-forget startup health check
      warmIisDataCaches(); // pre-warm IIS dashboard/data caches so first request is instant
      backfillTransactionDates(); // fire-and-forget: normalize legacy transactionDate values
    });
  } catch (error) {
    console.error('Failed to start server:', error.message);
    process.exit(1);
  }
};

startServer();
