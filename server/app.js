import compression from 'compression';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import helmet from 'helmet';
import hpp from 'hpp';
import { readFileSync } from 'node:fs';
import { env } from './config/env.js';
import { errorHandler, notFound } from './middleware/errorMiddleware.js';
import adminRoutes from './routes/adminRoutes.js';
import authRoutes from './routes/authRoutes.js';
import dashboardRoutes from './routes/dashboardRoutes.js';
import iisPersonnelRoutes from './routes/iisPersonnelRoutes.js';
import iisMonitoringSummaryRoutes from './routes/iisMonitoringSummaryRoutes.js';
import iisTransactionRoutes from './routes/iisTransactionRoutes.js';
import iisTransactionRecordRoutes from './routes/iisTransactionRecordRoutes.js';
import veraRoutes from './routes/veraRoutes.js';
import { verifyAuthToken } from './utils/tokenUtils.js';

const app = express();

// Budget requests per signed-in account, falling back to the client IP for
// anonymous traffic. Keyed on IP alone, every workstation behind one office NAT
// shared a single allowance: once the admin screens' polling used it up, every
// request from that office — sign-in and upload chunks included — got a 429.
const rateLimitKey = (req) => {
  const token = req.cookies?.embr3_session;
  if (token) {
    try {
      return `user:${verifyAuthToken(token).sub}`;
    } catch {
      // Expired or forged session: count it against the IP like any anonymous call.
    }
  }
  return ipKeyGenerator(req.ip);
};

app.set('trust proxy', 1);
app.use(helmet());
app.use(hpp());

// Response compression. Registered before the routes so every JSON payload is
// gzipped on the way out — measured across the heaviest endpoints this cuts
// 4.5 MB down to 0.37 MB (92%): the transaction list alone goes 2.9 MB → 290 KB,
// the dashboard 663 KB → 28 KB. The CPU cost is 3-31ms per response, which is a
// clear win over shipping tens of megabytes to a browser on an office LAN.
//
// The 1 KB threshold keeps small responses (auth replies, status checks)
// uncompressed, where the header overhead would outweigh the saving.
app.use(compression({
  threshold: 1024,
  // Honour a client opting out, which keeps `curl`/debugging output readable.
  filter: (req, res) => (req.headers['x-no-compression'] ? false : compression.filter(req, res)),
}));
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
    keyGenerator: rateLimitKey,
    skip: (req) => req.path === '/api/health',
    standardHeaders: true,
    legacyHeaders: false,
    // JSON like every other API error. The default plain-text body is invisible
    // to the client's getApiMessage, so a 429 surfaced as "Something went wrong".
    message: { message: 'Too many requests. Please wait a few minutes and try again.' }
  })
);

// Release version; the deploy pipeline polls /api/health until it reports the
// version that was just tagged, so a stale process can't pass as deployed.
const { version: apiVersion } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', service: 'EMBR3 IIS Monitoring API', version: apiVersion });
});

app.use('/api/auth', authRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/iis-personnel', iisPersonnelRoutes);
app.use('/api/iis-monitoring', iisMonitoringSummaryRoutes);
app.use('/api/iis-transactions', iisTransactionRoutes);
app.use('/api/admin/iis-records', iisTransactionRecordRoutes);
app.use('/api/vera', veraRoutes);
app.use(notFound);
app.use(errorHandler);

export default app;
