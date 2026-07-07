import dotenv from 'dotenv';

dotenv.config();

const requiredEnv = ['MONGO_URI', 'EMAIL_HOST', 'EMAIL_APP_PASSWORD', 'JWT_SECRET'];
const missingEnv = requiredEnv.filter((key) => !process.env[key]);

if (missingEnv.length > 0) {
  throw new Error(`Missing required environment variables: ${missingEnv.join(', ')}`);
}

// Parse a comma-separated origin list from an env var.
const parseOriginList = (value) =>
  (value || '')
    .split(',')
    .map((origin) => origin.trim().replace(/\/$/, ''))
    .filter(Boolean);

// Dev origins that are always permitted (official dev port is 5173 across
// localhost, loopback, and the LAN IP).
const DEFAULT_DEV_ORIGINS = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://10.14.77.183:5173'
];

// Single canonical client URL (used for links in outgoing emails).
const clientUrl = (process.env.CLIENT_URL || 'http://localhost:5173').replace(/\/$/, '');

// Full allow-list for CORS: CLIENT_URL (supports comma-separated), the optional
// FRONTEND_URL, plus the default dev origins — de-duplicated.
const allowedOrigins = Array.from(
  new Set([
    ...parseOriginList(process.env.CLIENT_URL),
    ...parseOriginList(process.env.FRONTEND_URL),
    ...DEFAULT_DEV_ORIGINS
  ])
);

export const env = {
  mongoUri:           process.env.MONGO_URI,
  hrpmsMongoUri:      process.env.MONGO_URI_HRPMS || '',
  port:               process.env.PORT || 5000,
  host:               process.env.HOST || '0.0.0.0',
  clientUrl,
  allowedOrigins,
  jwtSecret:          process.env.JWT_SECRET,
  jwtExpiresIn:       process.env.JWT_EXPIRES_IN || '7d',
  cookieSecure:       process.env.COOKIE_SECURE === 'true',
  cookiePath:         process.env.COOKIE_PATH || '/',
  generalRateLimit:   Number(process.env.GENERAL_RATE_LIMIT || 2000),
  authRateLimit:      Number(process.env.AUTH_RATE_LIMIT || 100),
  resetTokenMinutes:  Number(process.env.RESET_TOKEN_MINUTES || 15),
  emailHost:          process.env.EMAIL_HOST,
  emailAppPassword:   process.env.EMAIL_APP_PASSWORD,
  emailFromName:      process.env.EMAIL_FROM_NAME || 'EMBR3 IIS Monitoring System'
};
