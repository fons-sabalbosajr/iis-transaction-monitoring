import nodemailer from 'nodemailer';
import { env } from '../config/env.js';

const transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: {
    user: env.emailHost,
    pass: env.emailAppPassword
  }
});

const baseEmailTemplate = ({ title, preview, body }) => `
  <!doctype html>
  <html lang="en">
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <title>${title}</title>
    </head>
    <body style="margin:0;background:#f4f7fb;font-family:Arial,sans-serif;color:#172033;">
      <span style="display:none;visibility:hidden;opacity:0;height:0;width:0;overflow:hidden;">${preview}</span>
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f4f7fb;padding:32px 16px;">
        <tr>
          <td align="center">
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:620px;background:#ffffff;border:1px solid #dfe7f3;border-radius:8px;overflow:hidden;">
              <tr>
                <td style="background:#0f172a;color:#ffffff;padding:24px 28px;">
                  <div style="font-size:18px;font-weight:700;letter-spacing:.2px;">EMBR3 IIS Monitoring System</div>
                  <div style="font-size:13px;color:#b9c7dc;margin-top:4px;">Secure access notification</div>
                </td>
              </tr>
              <tr>
                <td style="padding:28px;">
                  ${body}
                </td>
              </tr>
              <tr>
                <td style="padding:18px 28px;background:#f8fafc;color:#64748b;font-size:12px;">
                  This message was sent by EMBR3 IIS Monitoring System. If you did not request it, you can safely ignore it.
                </td>
              </tr>
            </table>
          </td>
        </tr>
      </table>
    </body>
  </html>
`;

export const sendWelcomeEmail = ({ to, name }) =>
  transporter.sendMail({
    from: `"${env.emailFromName}" <${env.emailHost}>`,
    to,
    subject: 'Welcome to EMBR3 IIS Monitoring System',
    html: baseEmailTemplate({
      title: 'Welcome to EMBR3 IIS Monitoring System',
      preview: 'Your monitoring account is ready.',
      body: `
        <h1 style="margin:0 0 12px;font-size:24px;color:#0f172a;">Welcome, ${name}</h1>
        <p style="margin:0 0 18px;line-height:1.6;color:#334155;">Your account has been created. You can now access the corporate IIS monitoring dashboard.</p>
        <a href="${env.clientUrl}" style="display:inline-block;background:#1677ff;color:#ffffff;text-decoration:none;padding:12px 18px;border-radius:6px;font-weight:700;">Open Dashboard</a>
      `
    })
  });

export const sendApprovalRequestEmail = ({ to, name, email }) =>
  transporter.sendMail({
    from: `"${env.emailFromName}" <${env.emailHost}>`,
    to,
    subject: 'New EMBR3 account awaiting approval',
    html: baseEmailTemplate({
      title: 'New account request',
      preview: 'A new EMBR3 account is waiting for developer approval.',
      body: `
        <h1 style="margin:0 0 12px;font-size:24px;color:#0f172a;">Developer approval required</h1>
        <p style="margin:0 0 18px;line-height:1.6;color:#334155;">A new user requested access to EMBR3 IIS Monitoring System.</p>
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f8fafc;border:1px solid #dfe7f3;border-radius:8px;margin-bottom:18px;">
          <tr><td style="padding:10px 14px;color:#64748b;width:110px;">Name</td><td style="padding:10px 14px;color:#0f172a;font-weight:700;">${name}</td></tr>
          <tr><td style="padding:10px 14px;color:#64748b;width:110px;">Email</td><td style="padding:10px 14px;color:#0f172a;font-weight:700;">${email}</td></tr>
        </table>
        <a href="${env.clientUrl}/developer" style="display:inline-block;background:#1677ff;color:#ffffff;text-decoration:none;padding:12px 18px;border-radius:6px;font-weight:700;">Review User Accounts</a>
      `
    })
  });

export const sendAccountApprovedEmail = ({ to, name }) =>
  transporter.sendMail({
    from: `"${env.emailFromName}" <${env.emailHost}>`,
    to,
    subject: 'Your EMBR3 account has been approved',
    html: baseEmailTemplate({
      title: 'Account approved',
      preview: 'Your EMBR3 account is now approved and ready for sign in.',
      body: `
        <h1 style="margin:0 0 12px;font-size:24px;color:#0f172a;">Access approved</h1>
        <p style="margin:0 0 18px;line-height:1.6;color:#334155;">Hello ${name}, your EMBR3 IIS Monitoring account has been approved. You can now sign in using your registered email and password.</p>
        <a href="${env.clientUrl}/login" style="display:inline-block;background:#1677ff;color:#ffffff;text-decoration:none;padding:12px 18px;border-radius:6px;font-weight:700;">Sign in</a>
      `
    })
  });

export const sendPasswordResetEmail = ({ to, name, code }) =>
  transporter.sendMail({
    from: `"${env.emailFromName}" <${env.emailHost}>`,
    to,
    subject: 'Reset your EMBR3 IIS Monitoring password',
    html: baseEmailTemplate({
      title: 'Reset your password',
      preview: 'Use the secure recovery code to reset your password.',
      body: `
        <h1 style="margin:0 0 12px;font-size:24px;color:#0f172a;">Password recovery</h1>
        <p style="margin:0 0 20px;line-height:1.6;color:#334155;">Hello ${name}, enter the 6-digit code below on the password reset page. This code expires in ${env.resetTokenMinutes} minutes.</p>
        <div style="background:#f1f5f9;border:1px solid #dfe7f3;border-radius:8px;padding:20px 28px;text-align:center;margin-bottom:20px;">
          <span style="font-size:36px;font-weight:700;letter-spacing:10px;color:#0f172a;">${code}</span>
        </div>
        <a href="${env.clientUrl}/reset-password" style="display:inline-block;background:#1677ff;color:#ffffff;text-decoration:none;padding:12px 18px;border-radius:6px;font-weight:700;">Open Reset Page</a>
      `
    })
  });

export const sendVerificationEmail = ({ to, name, code }) =>
  transporter.sendMail({
    from: `"${env.emailFromName}" <${env.emailHost}>`,
    to,
    subject: 'Verify your EMBR3 IIS Monitoring account',
    html: baseEmailTemplate({
      title: 'Verify your email',
      preview: 'Enter the verification code to activate your account.',
      body: `
        <h1 style="margin:0 0 12px;font-size:24px;color:#0f172a;">Verify your email</h1>
        <p style="margin:0 0 20px;line-height:1.6;color:#334155;">Hello ${name}, enter the 6-digit code below to verify your account. This code expires in 15 minutes.</p>
        <div style="background:#f1f5f9;border:1px solid #dfe7f3;border-radius:8px;padding:20px 28px;text-align:center;margin-bottom:20px;">
          <span style="font-size:36px;font-weight:700;letter-spacing:10px;color:#0f172a;">${code}</span>
        </div>
        <p style="margin:0;line-height:1.6;color:#64748b;font-size:13px;">If you did not create an account, you can safely ignore this email.</p>
      `
    })
  });

