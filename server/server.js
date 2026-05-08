import { testHrpmsOnStartup } from './controllers/iisPersonnelController.js';
import { connectDb } from './config/db.js';
import { env } from './config/env.js';
import app from './app.js';

const startServer = async () => {
  try {
    await connectDb();

    app.listen(env.port, env.host, () => {
      console.log(`EMBR3 IIS Monitoring API running at http://${env.host}:${env.port}`);
      testHrpmsOnStartup(); // fire-and-forget startup health check
    });
  } catch (error) {
    console.error('Failed to start server:', error.message);
    process.exit(1);
  }
};

startServer();
