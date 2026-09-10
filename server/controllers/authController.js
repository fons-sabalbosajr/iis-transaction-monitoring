import xss from 'xss';
import { randomUUID } from 'crypto';
import { env } from '../config/env.js';
import { logActivity } from '../models/Log.js';
import { User } from '../models/User.js';
import {
  sendApprovalRequestEmail,
  sendPasswordChangedEmail,
  sendPasswordResetEmail,
  sendVerificationEmail,
  sendWelcomeEmail
} from '../services/emailService.js';
import { createAuthToken, createVerificationCode, hashVerificationCode } from '../utils/tokenUtils.js';

const cookieOptions = {
  httpOnly: true,
  secure: env.cookieSecure,
  sameSite: env.cookieSecure ? 'none' : 'lax',
  path: env.cookiePath,
  maxAge: 7 * 24 * 60 * 60 * 1000
};

const publicUser = (user) => ({
  id: user._id,
  name: user.name,
  email: user.email,
  role: user.role,
  accessPolicy: user.accessPolicy || {},
  preferences: user.preferences || {},
  emailVerified: user.emailVerified,
  approvalStatus: user.approvalStatus || 'approved',
  lastLoginAt: user.lastLoginAt,
  createdAt: user.createdAt
});

const setSessionCookie = (res, user) => {
  const token = createAuthToken(user);
  res.cookie('embr3_session', token, cookieOptions);
};

const GUEST_ACCESS_POLICY = Object.freeze({
  page_dashboard: 'view',
  page_table_manager: 'view',
  page_iis_accounts: 'hidden',
  page_iis_transactions: 'hidden',
  page_settings: 'hidden',
  page_developer: 'hidden',
  iis_personnel_view: 'hidden',
  iis_personnel_details: 'hidden',
  iis_personnel_sync: 'hidden',
  iis_transactions_upload: 'hidden',
  iis_transactions_details: 'hidden'
});

const issueVerificationCode = async (user) => {
  const { code, codeHash } = createVerificationCode();
  user.emailVerificationCode = codeHash;
  user.emailVerificationExpires = new Date(Date.now() + 15 * 60 * 1000);
  await user.save();
  return code;
};

export const register = async (req, res, next) => {
  try {
    const name = xss(req.body.name.trim());
    const email = req.body.email.trim().toLowerCase();
    const existingUser = await User.findOne({ email })
      .select('+emailVerificationCode +emailVerificationExpires');

    if (existingUser) {
      if (existingUser.approvalStatus === 'pending') {
        return res.status(200).json({ pendingApproval: true, email });
      }
      if (!existingUser.emailVerified) {
        const code = await issueVerificationCode(existingUser);
        sendVerificationEmail({ to: existingUser.email, name: existingUser.name, code });
        return res.status(200).json({ requiresVerification: true, email });
      }
      return res.status(409).json({ message: 'An account with this email already exists.' });
    }

    const passwordHash = await User.hashPassword(req.body.password);
    const user = await User.create({
      name,
      email,
      passwordHash,
      emailVerified: false,
      approvalStatus: 'pending'
    });

    // Notify every approver; fall back to the system mailbox so a request is
    // never lost when no admin/developer account exists yet (first-run setup).
    const approvers = await User.find({ role: { $in: ['admin', 'developer'] }, approvalStatus: { $ne: 'rejected' } }).distinct('email');
    const recipients = approvers.length > 0 ? approvers : [env.emailHost];
    sendApprovalRequestEmail({ to: recipients, name: user.name, email: user.email });

    logActivity({
      action: 'auth.register.pending',
      actor: user.email,
      details: `New account request from ${user.name} awaiting approval.`,
      ip: req.ip,
      meta: { notified: recipients.length }
    });

    return res.status(201).json({ pendingApproval: true, email });
  } catch (error) {
    return next(error);
  }
};

export const verifyEmail = async (req, res, next) => {
  try {
    const email = req.body.email.trim().toLowerCase();
    const codeHash = hashVerificationCode(req.body.code.trim());

    const user = await User.findOne({
      email,
      emailVerificationCode: codeHash,
      emailVerificationExpires: { $gt: new Date() }
    }).select('+emailVerificationCode +emailVerificationExpires');

    if (!user) {
      return res.status(400).json({ message: 'Invalid or expired verification code.' });
    }

    user.emailVerified = true;
    user.emailVerificationCode = undefined;
    user.emailVerificationExpires = undefined;

    // Proving control of the mailbox is NOT the same as being allowed in.
    // Without this gate a pending account could request a verification code,
    // enter it here, and receive a session cookie — walking straight past the
    // developer-approval check that `login` enforces.
    const approvalStatus = user.approvalStatus || 'approved';
    if (approvalStatus !== 'approved') {
      await user.save();
      logActivity({
        level: 'warn',
        action: 'auth.verify.blocked_unapproved',
        actor: user.email,
        details: `Email verified but account is ${approvalStatus}; no session issued.`,
        ip: req.ip
      });
      return res.status(403).json({
        message: approvalStatus === 'pending'
          ? 'Your email is verified. Your account is still waiting for developer approval.'
          : 'This account request was not approved.',
        pendingApproval: approvalStatus === 'pending',
        email
      });
    }

    user.lastLoginAt = new Date();
    await user.save();

    setSessionCookie(res, user);

    sendWelcomeEmail({ to: user.email, name: user.name });

    return res.json({ user: publicUser(user) });
  } catch (error) {
    return next(error);
  }
};

export const resendVerification = async (req, res, next) => {
  try {
    const email = req.body.email.trim().toLowerCase();
    // Approved accounts only. Issuing codes to pending/rejected requests gave an
    // unapproved user a working credential for the verification endpoint.
    const user = await User.findOne({ email, emailVerified: false, approvalStatus: 'approved' })
      .select('+emailVerificationCode +emailVerificationExpires');

    if (user) {
      const code = await issueVerificationCode(user);
      sendVerificationEmail({ to: user.email, name: user.name, code });
    }

    return res.json({ message: 'If the account exists and is unverified, a new code has been sent.' });
  } catch (error) {
    return next(error);
  }
};

export const login = async (req, res, next) => {
  try {
    const email = req.body.email.trim().toLowerCase();
    const user = await User.findOne({ email }).select('+passwordHash');

    if (!user || !(await user.comparePassword(req.body.password))) {
      return res.status(401).json({ message: 'Invalid email or password.' });
    }

    if ((user.approvalStatus || 'approved') === 'pending') {
      return res.status(403).json({ message: 'Your account is waiting for developer approval.', pendingApproval: true, email });
    }

    if (user.approvalStatus === 'rejected') {
      return res.status(403).json({ message: 'This account request was not approved.' });
    }

    if (!user.emailVerified) {
      return res.status(403).json({
        message: 'Please verify your email before signing in.',
        requiresVerification: true,
        email
      });
    }

    user.lastLoginAt = new Date();
    await user.save();

    setSessionCookie(res, user);
    return res.json({ user: publicUser(user) });
  } catch (error) {
    return next(error);
  }
};

export const guestLogin = async (req, res, next) => {
  try {
    const email = 'public.guest@embr3.local';
    let user = await User.findOne({ email });

    if (!user) {
      user = await User.create({
        name: 'Public Guest',
        email,
        passwordHash: await User.hashPassword(randomUUID()),
        role: 'guest',
        accessPolicy: GUEST_ACCESS_POLICY,
        emailVerified: true,
        approvalStatus: 'approved',
        approvedAt: new Date(),
        approvedBy: 'system'
      });
    } else {
      user.name = 'Public Guest';
      user.role = 'guest';
      user.accessPolicy = GUEST_ACCESS_POLICY;
      user.emailVerified = true;
      user.approvalStatus = 'approved';
    }

    user.lastLoginAt = new Date();
    await user.save();

    logActivity({
      level: 'info',
      action: 'auth.guest.visit',
      actor: user.email,
      details: 'Guest mode visit recorded.',
      ip: req.ip,
      meta: {
        visitId: randomUUID(),
        userAgent: req.get('user-agent') || '',
        referrer: req.get('referer') || ''
      }
    });

    setSessionCookie(res, user);
    return res.json({ user: publicUser(user) });
  } catch (error) {
    return next(error);
  }
};

export const logout = (req, res) => {
  res.clearCookie('embr3_session', cookieOptions);
  res.json({ message: 'Logged out successfully.' });
};

export const me = (req, res) => {
  res.json({ user: req.user ? publicUser(req.user) : null });
};

export const updatePreferences = async (req, res, next) => {
  try {
    const allowed = ['dashboardSettings', 'defaultTrendSection', 'themeSettings'];
    const updates = Object.fromEntries(
      Object.entries(req.body).filter(([key]) => allowed.includes(key))
    );
    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ message: 'No valid preference fields provided.' });
    }
    // Merge into existing preferences
    const setOps = Object.fromEntries(
      Object.entries(updates).map(([key, value]) => [`preferences.${key}`, value])
    );
    const user = await User.findByIdAndUpdate(
      req.user._id,
      { $set: setOps },
      { new: true }
    );
    return res.json({ user: publicUser(user) });
  } catch (error) {
    return next(error);
  }
};

export const forgotPassword = async (req, res, next) => {
  try {
    const email = req.body.email.trim().toLowerCase();
    const user = await User.findOne({ email, emailVerified: true }).select('+resetPasswordTokenHash +resetPasswordExpiresAt');

    if (user) {
      const { code, codeHash } = createVerificationCode();
      user.resetPasswordTokenHash = codeHash;
      user.resetPasswordExpiresAt = new Date(Date.now() + env.resetTokenMinutes * 60 * 1000);
      await user.save();

      // Not awaited: a Gmail hiccup used to surface as HTTP 500 on a request the
      // user made correctly, and the extra round-trip made the "does this email
      // exist?" timing difference measurable.
      sendPasswordResetEmail({ to: user.email, name: user.name, code });
    }

    return res.json({ message: 'If the email exists, a password recovery code has been sent.' });
  } catch (error) {
    return next(error);
  }
};

export const resetPassword = async (req, res, next) => {
  try {
    const email = req.body.email.trim().toLowerCase();
    const tokenHash = hashVerificationCode(req.body.code || req.body.token);
    const user = await User.findOne({
      email,
      resetPasswordTokenHash: tokenHash,
      resetPasswordExpiresAt: { $gt: new Date() }
    }).select('+resetPasswordTokenHash +resetPasswordExpiresAt');

    if (!user) {
      return res.status(400).json({ message: 'Password reset code is invalid or expired.' });
    }

    user.passwordHash = await User.hashPassword(req.body.password);
    user.resetPasswordTokenHash = undefined;
    user.resetPasswordExpiresAt = undefined;
    await user.save();

    // Tell the owner their password moved. Without this, an attacker who reaches
    // the mailbox can take the account over silently.
    sendPasswordChangedEmail({ to: user.email, name: user.name, ip: req.ip });
    logActivity({
      level: 'warn',
      action: 'auth.password.reset',
      actor: user.email,
      details: 'Password reset completed with a valid recovery code.',
      ip: req.ip
    });

    return res.json({ message: 'Password has been reset successfully.' });
  } catch (error) {
    return next(error);
  }
};
