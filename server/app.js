import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import hpp from 'hpp';
import morgan from 'morgan';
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
app.use(
  cors({
    origin: env.clientUrl,
    credentials: true
  })
);
app.use(express.json({ limit: '75mb' }));
app.use(express.urlencoded({ extended: false, limit: '75mb' }));
app.use(cookieParser());
app.use(morgan(process.env.NODE_ENV === 'production' ? 'combined' : 'dev'));
app.use(
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 300,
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
