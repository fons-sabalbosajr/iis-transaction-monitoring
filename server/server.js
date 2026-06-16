import { testHrpmsOnStartup } from './controllers/iisPersonnelController.js';
import { warmIisDataCaches } from './services/iisDataCacheService.js';
import { warmJsonMonitoringCache } from './services/jsonMonitoringSourceService.js';
import { connectDb } from './config/db.js';
import { env } from './config/env.js';
import app from './app.js';

const startServer = async () => {
  try {
    await connectDb();

    app.listen(env.port, env.host, () => {
      testHrpmsOnStartup(); // fire-and-forget startup health check
      warmIisDataCaches(); // pre-warm IIS dashboard/data caches so first request is instant
      warmJsonMonitoringCache(); // pre-warm JSON dashboard/data cache so file-backed mode is instant
    });
  } catch (error) {
    console.error('Failed to start server:', error.message);
    process.exit(1);
  }
};

startServer();
