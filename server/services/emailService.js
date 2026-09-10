// Outgoing mail for the EMBR3 IIS Monitoring System.
//
// Every template is composed from the shared design system in
// ./emailTemplates.js, and every send goes through `deliver()` so a failure is
// recorded in the activity log instead of vanishing into a console line that
// nobody reads. Senders resolve their promise with { ok, messageId } rather than
// rejecting, so an SMTP outage can never turn a successful registration or
// password reset into an HTTP 500 for the user.

import nodemailer from 'nodemailer';
import { env } from '../config/env.js';
import { logActivity } from '../models/Log.js';
import {
  button,
  codeBlock,
  detailRows,
  esc,
  h1,
  notice,
  p,
  shell,
  steps,
  textShell,
} from './emailTemplates.js';

// Gmail throttles aggressively on burst opens; pooling keeps one authenticated
// connection alive across the approval fan-out instead of dialling per message.
const transporter = nodemailer.createTransport({
  service: 'gmail',
  pool: true,
  maxConnections: 2,
  maxMessages: 50,
  auth: {
    user: env.emailHost,
    pass: env.emailAppPassword,
  },
});

const FROM = `"${env.emailFromName}" <${env.emailHost}>`;

/** Authenticate against the SMTP server without sending anything. */
export const verifyEmailTransport = () => transporter.verify();

/**
 * Send one message and record the outcome.
 *
 * Resolves `{ ok:false, error }` instead of rejecting: mail is a side effect of
 * the auth flows, never their success condition.
 */
const deliver = async ({ to, subject, html, text, kind }) => {
  const recipients = Array.isArray(to) ? to.filter(Boolean) : [to].filter(Boolean);
  if (recipients.length === 0) {
    logActivity({ level: 'warn', action: `email.${kind}.skipped`, details: 'No recipient resolved.' });
    return { ok: false, error: 'no-recipient' };
  }

  try {
    const info = await transporter.sendMail({ from: FROM, to: recipients, subject, html, text });
    logActivity({
      action: `email.${kind}.sent`,
      details: `Sent "${subject}" to ${recipients.length} recipient${recipients.length === 1 ? '' : 's'}.`,
      meta: { to: recipients, messageId: info.messageId },
    });
    return { ok: true, messageId: info.messageId };
  } catch (error) {
    logActivity({
      level: 'error',
      action: `email.${kind}.failed`,
      details: `Failed to send "${subject}": ${error.message}`,
      meta: { to: recipients, code: error.code, responseCode: error.responseCode },
    });
    console.error(`[email:${kind}] delivery failed:`, error.message);
    return { ok: false, error: error.message };
  }
};

const signInUrl = `${env.clientUrl}/login`;
const resetUrl = `${env.clientUrl}/reset-password`;
const firstName = (name) => String(name || '').trim().split(/\s+/)[0] || 'there';

/* ── Account verification ───────────────────────────────────────── */

export const sendVerificationEmail = ({ to, name, code }) =>
  deliver({
    kind: 'verification',
    to,
    subject: `${code} is your EMBR3 IIS verification code`,
    html: shell({
      title: 'Verify your email',
      preview: `Your verification code is ${code}. It expires in 15 minutes.`,
      eyebrow: 'Verify email',
      tone: 'info',
      body: [
        h1('Confirm your email address'),
        p(`Hi ${esc(firstName(name))}, enter this code on the verification screen to activate your EMBR3 IIS Monitoring account.`),
        codeBlock(code, { expiresIn: '15 minutes' }),
        notice(
          'EMB Region III will never ask you for this code by phone, chat, or email reply. If someone does, do not share it.',
          'warning',
        ),
        p('If you did not request an account, no action is needed — the code expires on its own and nothing is created.', { muted: true, size: 13 }),
      ].join(''),
    }),
    text: textShell([
      `Hi ${firstName(name)},`,
      '',
      `Your EMBR3 IIS Monitoring verification code is: ${code}`,
      'It expires in 15 minutes.',
      '',
      'Never share this code. EMB Region III will never ask you for it.',
      'If you did not request an account, you can ignore this message.',
    ]),
  });

/* ── Registration → developer approval ──────────────────────────── */

export const sendApprovalRequestEmail = ({ to, name, email }) =>
  deliver({
    kind: 'approval_request',
    to,
    subject: `Access request: ${name} needs approval`,
    html: shell({
      title: 'New account request',
      preview: `${name} (${email}) requested access to the IIS Monitoring System.`,
      eyebrow: 'Action required',
      tone: 'warning',
      body: [
        h1('An account is waiting for approval'),
        p('Someone registered for the EMBR3 IIS Monitoring System. The account stays locked and cannot sign in until an administrator or developer approves it.'),
        detailRows([
          ['Name', name],
          ['Email', email],
          ['Requested', new Date().toLocaleString('en-PH', { timeZone: 'Asia/Manila', dateStyle: 'full', timeStyle: 'short' })],
          ['Status', 'Pending approval'],
        ]),
        button('Review user accounts', `${env.clientUrl}/developer`, 'warning'),
        notice(
          'Approve only if you recognise this person as EMB Region III personnel. Approving grants access to IIS transaction records and employee monitoring data.',
          'warning',
        ),
      ].join(''),
    }),
    text: textShell([
      'A new account is waiting for approval.',
      '',
      `Name:      ${name}`,
      `Email:     ${email}`,
      `Requested: ${new Date().toISOString()}`,
      '',
      `Review it here: ${env.clientUrl}/developer`,
      '',
      'Approve only if you recognise this person as EMB Region III personnel.',
    ]),
  });

/* ── Approval outcome ───────────────────────────────────────────── */

export const sendAccountApprovedEmail = ({ to, name, approvedBy = '' }) =>
  deliver({
    kind: 'account_approved',
    to,
    subject: 'Your EMBR3 IIS Monitoring access is approved',
    html: shell({
      title: 'Account approved',
      preview: 'Your account has been approved. You can sign in now.',
      eyebrow: 'Approved',
      tone: 'success',
      body: [
        h1('Your access has been approved'),
        p(`Hi ${esc(firstName(name))}, an administrator approved your EMBR3 IIS Monitoring account. You can sign in with the email and password you registered.`),
        button('Sign in to the dashboard', signInUrl, 'success'),
        steps([
          'Sign in with your registered email address and password.',
          'Open <strong>Dashboard</strong> for the current IIS transaction totals and processing trends.',
          'Use <strong>IIS Monitoring</strong> and <strong>IIS Transactions</strong> to review per-employee pending work.',
          'Ask <strong>VERA</strong>, the built-in assistant, whenever you are unsure where something lives.',
        ]),
        approvedBy ? p(`Approved by ${esc(approvedBy)}.`, { muted: true, size: 13 }) : '',
      ].join(''),
      footNote: 'Your access level is set by an administrator. If a page you need is hidden, ask them to adjust your role.',
    }),
    text: textShell([
      `Hi ${firstName(name)},`,
      '',
      'Your EMBR3 IIS Monitoring account has been approved.',
      `Sign in: ${signInUrl}`,
      '',
      approvedBy ? `Approved by ${approvedBy}.` : '',
    ]),
  });

export const sendAccountRejectedEmail = ({ to, name, reason = '' }) =>
  deliver({
    kind: 'account_rejected',
    to,
    subject: 'About your EMBR3 IIS Monitoring access request',
    html: shell({
      title: 'Access request not approved',
      preview: 'Your access request was not approved.',
      eyebrow: 'Not approved',
      tone: 'danger',
      body: [
        h1('Your access request was not approved'),
        p(`Hi ${esc(firstName(name))}, your request for access to the EMBR3 IIS Monitoring System was reviewed and not approved at this time.`),
        reason ? detailRows([['Reason', reason]]) : '',
        p(
          `If you believe this was a mistake, reply to your EMB Region III supervisor or contact the system administrator at <a href="mailto:${esc(env.emailHost)}" style="color:#1677ff;">${esc(env.emailHost)}</a> with your division and section.`,
        ),
        p('No account data is retained for a rejected request beyond the audit record of the decision.', { muted: true, size: 13 }),
      ].join(''),
    }),
    text: textShell([
      `Hi ${firstName(name)},`,
      '',
      'Your request for access to the EMBR3 IIS Monitoring System was not approved.',
      reason ? `Reason: ${reason}` : '',
      '',
      `To appeal, contact ${env.emailHost} with your division and section.`,
    ]),
  });

/* ── Welcome ────────────────────────────────────────────────────── */

export const sendWelcomeEmail = ({ to, name }) =>
  deliver({
    kind: 'welcome',
    to,
    subject: 'Welcome to the EMBR3 IIS Monitoring System',
    html: shell({
      title: 'Welcome',
      preview: 'Your monitoring workspace is active.',
      eyebrow: 'Welcome',
      tone: 'success',
      body: [
        h1(`Welcome, ${esc(firstName(name))}`),
        p('Your email is verified and your EMBR3 IIS Monitoring workspace is active. It tracks IIS transaction volume, per-employee pending work, processing aging, and data-quality glitches across Region III.'),
        button('Open the dashboard', `${env.clientUrl}/dashboard`, 'success'),
        steps([
          '<strong>Dashboard</strong> — current totals, monthly trend, and average days from last acted.',
          '<strong>IIS Monitoring</strong> — the weekly extract, per employee and per section.',
          '<strong>IIS Glitches</strong> — stale, undated, and mismatched transactions inflating an employee\'s average.',
          '<strong>VERA</strong> — the built-in assistant, available on every page.',
        ]),
      ].join(''),
    }),
    text: textShell([
      `Welcome, ${firstName(name)}.`,
      '',
      'Your EMBR3 IIS Monitoring workspace is active.',
      `Open the dashboard: ${env.clientUrl}/dashboard`,
    ]),
  });

/* ── Password recovery ──────────────────────────────────────────── */

export const sendPasswordResetEmail = ({ to, name, code }) =>
  deliver({
    kind: 'password_reset',
    to,
    subject: `${code} is your EMBR3 IIS password recovery code`,
    html: shell({
      title: 'Reset your password',
      preview: `Your recovery code is ${code}. It expires in ${env.resetTokenMinutes} minutes.`,
      eyebrow: 'Password recovery',
      tone: 'warning',
      body: [
        h1('Reset your password'),
        p(`Hi ${esc(firstName(name))}, use this recovery code on the password reset page to set a new password.`),
        codeBlock(code, { expiresIn: `${env.resetTokenMinutes} minutes` }),
        button('Open the reset page', resetUrl, 'warning'),
        notice(
          '<strong>You did not ask for this?</strong> Your password has not changed and no action is required — the code expires on its own. If you keep receiving these, tell an administrator: someone may know your email address.',
          'danger',
        ),
        p('Your new password must be at least 10 characters with an uppercase letter, a lowercase letter, a number, and a symbol.', { muted: true, size: 13 }),
      ].join(''),
    }),
    text: textShell([
      `Hi ${firstName(name)},`,
      '',
      `Your EMBR3 IIS password recovery code is: ${code}`,
      `It expires in ${env.resetTokenMinutes} minutes.`,
      '',
      `Reset page: ${resetUrl}`,
      '',
      'If you did not request this, your password has not changed and no action is needed.',
    ]),
  });

/**
 * Confirmation that a password actually changed. This is the control that turns
 * a silent account takeover into something the real owner finds out about, so it
 * is sent on every successful reset — including ones the user performed
 * themselves.
 */
export const sendPasswordChangedEmail = ({ to, name, ip = '' }) =>
  deliver({
    kind: 'password_changed',
    to,
    subject: 'Your EMBR3 IIS password was changed',
    html: shell({
      title: 'Password changed',
      preview: 'The password on your account was just changed.',
      eyebrow: 'Security notice',
      tone: 'danger',
      body: [
        h1('Your password was changed'),
        p(`Hi ${esc(firstName(name))}, the password for your EMBR3 IIS Monitoring account was changed successfully. You can sign in with the new password now.`),
        detailRows(
          [
            ['When', new Date().toLocaleString('en-PH', { timeZone: 'Asia/Manila', dateStyle: 'full', timeStyle: 'short' })],
            ip ? ['Request origin', ip] : null,
          ].filter(Boolean),
        ),
        notice(
          `<strong>Was this not you?</strong> Contact an administrator immediately at <a href="mailto:${esc(env.emailHost)}" style="color:#dc2626;">${esc(env.emailHost)}</a>. Someone with access to your inbox may have reset your password.`,
          'danger',
        ),
        button('Sign in', signInUrl, 'info'),
      ].join(''),
    }),
    text: textShell([
      `Hi ${firstName(name)},`,
      '',
      'The password on your EMBR3 IIS Monitoring account was just changed.',
      `When: ${new Date().toISOString()}`,
      ip ? `Origin: ${ip}` : '',
      '',
      `If this was not you, contact ${env.emailHost} immediately.`,
    ]),
  });
