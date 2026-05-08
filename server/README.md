# EMBR3 IIS Monitoring API

Express API for secure registration, login, logout, current-user lookup, and password recovery.

## Scripts

- `npm run dev` - Start the API with nodemon.
- `npm start` - Start the API with Node.js.
- `npm run check` - Syntax-check the server source files.

## Environment

Use `.env.example` as the template for `server/.env`. Keep `.env` out of source control.

Required variables:

- `MONGO_URI`
- `PORT`
- `CLIENT_URL`
- `JWT_SECRET`
- `EMAIL_HOST`
- `EMAIL_APP_PASSWORD`

## Auth Flow

The API issues a JWT in an httpOnly cookie. The frontend asks `/api/auth/me` for the current user instead of reading a token from storage.

Password recovery uses a 6-digit email code, while only the SHA-256 hash is stored in MongoDB.
