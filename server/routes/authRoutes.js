import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { body } from 'express-validator';
import {
  forgotPassword,
  guestLogin,
  login,
  logout,
  me,
  register,
  resendVerification,
  resetPassword,
  updatePreferences,
  verifyEmail
} from '../controllers/authController.js';
import { getHolidayDecor } from '../controllers/adminController.js';
import { optionalProtect, protect } from '../middleware/authMiddleware.js';
import { validate } from '../middleware/validate.js';
import { env } from '../config/env.js';

const router = Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: env.authRateLimit,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Too many authentication attempts. Please try again later.' }
});

const passwordRule = body('password')
  .isStrongPassword({
    minLength: 10,
    minLowercase: 1,
    minUppercase: 1,
    minNumbers: 1,
    minSymbols: 1
  })
  .withMessage('Password must be at least 10 characters and include uppercase, lowercase, number, and symbol.');

router.post(
  '/register',
  authLimiter,
  [
    body('name').trim().isLength({ min: 2, max: 80 }).withMessage('Name must be 2 to 80 characters.'),
    body('email').isEmail().normalizeEmail().withMessage('Enter a valid email address.'),
    passwordRule
  ],
  validate,
  register
);

router.post(
  '/login',
  authLimiter,
  [body('email').isEmail().normalizeEmail().withMessage('Enter a valid email address.'), body('password').notEmpty()],
  validate,
  login
);

router.post('/guest', authLimiter, guestLogin);

router.post(
  '/forgot-password',
  authLimiter,
  [body('email').isEmail().normalizeEmail().withMessage('Enter a valid email address.')],
  validate,
  forgotPassword
);

router.post(
  '/reset-password',
  authLimiter,
  [body('email').isEmail().normalizeEmail(), body('code').isLength({ min: 6, max: 6 }).isNumeric().withMessage('Enter the 6-digit recovery code.'), passwordRule],
  validate,
  resetPassword
);

router.post('/logout', protect, logout);
router.get('/me', optionalProtect, me);
// Public: whether the Christmas decorations are on (the sign-in page shows them).
router.get('/holiday-decor', getHolidayDecor);
router.patch('/me/preferences', protect, updatePreferences);

router.post(
  '/verify-email',
  authLimiter,
  [
    body('email').isEmail().normalizeEmail().withMessage('Enter a valid email address.'),
    body('code').isLength({ min: 6, max: 6 }).isNumeric().withMessage('Enter the 6-digit code.')
  ],
  validate,
  verifyEmail
);

router.post(
  '/resend-verification',
  authLimiter,
  [body('email').isEmail().normalizeEmail().withMessage('Enter a valid email address.')],
  validate,
  resendVerification
);

export default router;
