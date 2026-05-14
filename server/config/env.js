import dotenv from 'dotenv';

dotenv.config();

const requiredEnv = ['MONGO_URI', 'EMAIL_HOST', 'EMAIL_APP_PASSWORD', 'JWT_SECRET'];
const missingEnv = requiredEnv.filter((key) => !process.env[key]);

if (missingEnv.length > 0) {
  throw new Error(`Missing required environment variables: ${missingEnv.join(', ')}`);
}

export const env = {
  mongoUri:           process.env.MONGO_URI,
  hrpmsMongoUri:      process.env.MONGO_URI_HRPMS || '',
  port:               process.env.PORT || 5000,
  host:               process.env.HOST || '0.0.0.0',
  clientUrl:          process.env.CLIENT_URL || 'http://localhost:5173',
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
