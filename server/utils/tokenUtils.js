import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';

export const createAuthToken = (user) =>
  jwt.sign(
    {
      sub: user._id.toString(),
      role: user.role
    },
    env.jwtSecret,
    { expiresIn: env.jwtExpiresIn }
  );

export const verifyAuthToken = (token) => jwt.verify(token, env.jwtSecret);

export const createVerificationCode = () => {
  const code = crypto.randomInt(100000, 1000000).toString();
  const codeHash = crypto.createHash('sha256').update(code).digest('hex');
  return { code, codeHash };
};

export const hashVerificationCode = (code) => crypto.createHash('sha256').update(code).digest('hex');
