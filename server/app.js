import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import hpp from 'hpp';
import { env } from './config/env.js';
import { errorHandler, notFound } from './middleware/errorMiddleware.js';
import adminRoutes from './routes/adminRoutes.js';
import authRoutes from './routes/authRoutes.js';
import dashboardRoutes from './routes/dashboardRoutes.js';
import iisPersonnelRoutes from './routes/iisPersonnelRoutes.js';
import iisMonitoringSummaryRoutes from './routes/iisMonitoringSummaryRoutes.js';
import iisTransactionRoutes from './routes/iisTransactionRoutes.js';
import iisTransactionRecordRoutes from './routes/iisTransactionRecordRoutes.js';

const app = express();

app.set('trust proxy', 1);
app.use(helmet());
app.use(hpp());
// CORS must be registered before the API routes. The origin callback allows
// any origin in the configured allow-list (env.allowedOrigins) so the Vite dev
// server on port 5173 works across localhost, loopback, and the LAN IP.
app.use(
  cors({
    origin(origin, callback) {
      // Allow same-origin / non-browser requests (no Origin header) and any
      // explicitly allow-listed origin.
      if (!origin || env.allowedOrigins.includes(origin)) {
        callback(null, true);
      } else {
        callback(new Error(`CORS blocked for origin: ${origin}`));
      }
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization']
  })
);
app.use(express.json({ limit: '75mb' }));
app.use(express.urlencoded({ extended: false, limit: '75mb' }));
app.use(cookieParser());
app.use(
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: env.generalRateLimit,
    skip: (req) => req.path === '/api/health',
    standardHeaders: true,
    legacyHeaders: false
  })
);

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', service: 'EMBR3 IIS Monitoring API' });
});

app.use('/api/auth', authRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/iis-personnel', iisPersonnelRoutes);
app.use('/api/iis-monitoring', iisMonitoringSummaryRoutes);
app.use('/api/iis-transactions', iisTransactionRoutes);
app.use('/api/admin/iis-records', iisTransactionRecordRoutes);
app.use(notFound);
app.use(errorHandler);

export default app;
