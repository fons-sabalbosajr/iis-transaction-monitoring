// Email design system for the EMBR3 IIS Monitoring System.
//
// Every template is built from the same primitives below so the whole mail
// stream reads as one system. The constraints that shaped them:
//
//   * Inline styles only for anything structural — Gmail (and most webmail)
//     strips <style> blocks, so the <style> head is progressive enhancement
//     (dark mode, mobile stacking) and never the difference between a readable
//     and an unreadable email.
//   * Nested <table> layout, not flex/grid — Outlook renders through Word.
//   * CTA buttons carry a VML fallback so Outlook draws the filled pill instead
//     of a bare blue link.
//   * No remote images. The brandmark is a table cell, so nothing depends on
//     the recipient clicking "display images" and nothing leaks a tracking
//     signal when they don't.

const BRAND = {
  ink: '#0b1220',
  inkSoft: '#1e293b',
  body: '#334155',
  muted: '#64748b',
  faint: '#94a3b8',
  primary: '#1677ff',
  primaryDeep: '#0b5ed7',
  accent: '#38bdf8',
  surface: '#ffffff',
  surfaceAlt: '#f8fafc',
  page: '#eef2f8',
  border: '#dbe3ef',
  success: '#16a34a',
  warning: '#d97706',
  danger: '#dc2626',
};

// Accent per message intent — the only thing that changes between templates, so
// a recipient can tell an approval from a security alert at a glance.
const TONES = {
  info: { color: BRAND.primary, deep: BRAND.primaryDeep, label: 'Notification' },
  success: { color: BRAND.success, deep: '#15803d', label: 'Approved' },
  warning: { color: BRAND.warning, deep: '#b45309', label: 'Action required' },
  danger: { color: BRAND.danger, deep: '#b91c1c', label: 'Security notice' },
};

const esc = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

/* ── Primitives ─────────────────────────────────────────────────── */

/** Body copy paragraph. */
export const p = (html, { muted = false, size = 15 } = {}) => `
  <p style="margin:0 0 16px;font-size:${size}px;line-height:1.65;color:${muted ? BRAND.muted : BRAND.body};">${html}</p>`;

/** Section heading inside the card. */
export const h1 = (text) => `
  <h1 style="margin:0 0 10px;font-size:23px;line-height:1.3;font-weight:700;color:${BRAND.ink};letter-spacing:-0.2px;">${esc(text)}</h1>`;

/**
 * Bulletproof CTA. The VML block is invisible to every client except Outlook
 * for Windows, which ignores the <a> padding and would otherwise render a plain
 * text link where the primary action should be.
 */
export const button = (label, href, tone = 'info') => {
  const t = TONES[tone] || TONES.info;
  return `
  <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:4px 0 8px;">
    <tr><td align="center" bgcolor="${t.color}" style="border-radius:8px;">
      <!--[if mso]>
      <v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word"
        href="${esc(href)}" style="height:46px;v-text-anchor:middle;width:230px;" arcsize="18%" stroke="f" fillcolor="${t.color}">
        <w:anchorlock/><center style="color:#ffffff;font-family:Arial,sans-serif;font-size:15px;font-weight:bold;">${esc(label)}</center>
      </v:roundrect>
      <![endif]-->
      <!--[if !mso]><!-- -->
      <a href="${esc(href)}" style="display:inline-block;padding:14px 30px;font-family:Arial,Helvetica,sans-serif;font-size:15px;font-weight:700;line-height:1;color:#ffffff;text-decoration:none;border-radius:8px;background:${t.color};">${esc(label)}</a>
      <!--<![endif]-->
    </td></tr>
  </table>`;
};

/**
 * One-time code block. Rendered large, monospaced and letter-spaced so it can be
 * read off a phone screen and re-typed without transcription errors.
 */
export const codeBlock = (code, { expiresIn = '' } = {}) => `
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:4px 0 20px;">
    <tr><td align="center" bgcolor="${BRAND.surfaceAlt}" style="border:1px solid ${BRAND.border};border-radius:10px;padding:22px 16px;">
      <div style="font-family:'SFMono-Regular',Consolas,'Liberation Mono',Menlo,monospace;font-size:34px;font-weight:700;letter-spacing:11px;color:${BRAND.ink};line-height:1.1;">${esc(code)}</div>
      ${expiresIn ? `<div style="margin-top:10px;font-size:12px;color:${BRAND.muted};letter-spacing:.4px;text-transform:uppercase;">Expires in ${esc(expiresIn)}</div>` : ''}
    </td></tr>
  </table>`;

/** Label/value detail rows (account requests, audit context). */
export const detailRows = (rows) => `
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 20px;background:${BRAND.surfaceAlt};border:1px solid ${BRAND.border};border-radius:10px;">
    ${rows
      .map(
        ([label, value], index) => `
    <tr>
      <td style="padding:12px 16px;font-size:13px;color:${BRAND.muted};width:34%;${index ? `border-top:1px solid ${BRAND.border};` : ''}">${esc(label)}</td>
      <td style="padding:12px 16px;font-size:14px;color:${BRAND.ink};font-weight:600;word-break:break-word;${index ? `border-top:1px solid ${BRAND.border};` : ''}">${esc(value)}</td>
    </tr>`,
      )
      .join('')}
  </table>`;

/** Quiet advisory strip — security reminders, "ignore this if…" notes. */
export const notice = (html, tone = 'info') => {
  const t = TONES[tone] || TONES.info;
  return `
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 18px;">
    <tr>
      <td style="padding:13px 16px;background:${BRAND.surfaceAlt};border-left:3px solid ${t.color};border-radius:0 8px 8px 0;font-size:13px;line-height:1.6;color:${BRAND.body};">${html}</td>
    </tr>
  </table>`;
};

/** Numbered next-steps list. */
export const steps = (items) => `
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 18px;">
    ${items
      .map(
        (item, index) => `
    <tr>
      <td width="26" valign="top" style="padding:0 10px 12px 0;">
        <div style="width:22px;height:22px;border-radius:11px;background:${BRAND.primary};color:#ffffff;font-size:12px;font-weight:700;text-align:center;line-height:22px;">${index + 1}</div>
      </td>
      <td valign="top" style="padding:0 0 12px;font-size:14px;line-height:1.6;color:${BRAND.body};">${item}</td>
    </tr>`,
      )
      .join('')}
  </table>`;

/* ── Shell ──────────────────────────────────────────────────────── */

/**
 * Wrap rendered body HTML in the branded shell.
 *
 * @param {object}  options
 * @param {string}  options.title    <title> + accessible document name.
 * @param {string}  options.preview  Inbox preview line (hidden in the body).
 * @param {string}  options.eyebrow  Small label above the heading in the header.
 * @param {string}  options.body     Rendered inner HTML.
 * @param {string}  options.tone     info | success | warning | danger.
 * @param {string}  options.footNote Extra line above the standard footer.
 */
export const shell = ({ title, preview, eyebrow = '', body, tone = 'info', footNote = '' }) => {
  const t = TONES[tone] || TONES.info;
  const year = new Date().getFullYear();
  return `<!doctype html>
<html lang="en" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<meta name="x-apple-disable-message-reformatting" />
<meta name="color-scheme" content="light dark" />
<meta name="supported-color-schemes" content="light dark" />
<title>${esc(title)}</title>
<!--[if mso]><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml><![endif]-->
<style>
  /* Progressive enhancement only — Gmail strips this block, and every template
     is required to stay readable without it. */
  a { color: ${t.color}; }
  @media only screen and (max-width:620px) {
    .shell { padding: 16px 10px !important; }
    .card-pad { padding: 24px 20px !important; }
    .head-pad { padding: 22px 20px !important; }
    .code-lg { font-size: 27px !important; letter-spacing: 7px !important; }
  }
  @media (prefers-color-scheme: dark) {
    .bg-page   { background: #0b1220 !important; }
    .bg-card   { background: #131c2e !important; border-color: #24314a !important; }
    .bg-soft   { background: #182131 !important; border-color: #2a374f !important; }
    .t-ink     { color: #f1f5f9 !important; }
    .t-body    { color: #cbd5e1 !important; }
    .t-muted   { color: #94a3b8 !important; }
  }
</style>
</head>
<body class="bg-page" style="margin:0;padding:0;background:${BRAND.page};-webkit-font-smoothing:antialiased;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">${esc(preview)}</div>
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">&#8199;&#65279;&#847;&#8199;&#65279;&#847;&#8199;&#65279;&#847;&#8199;&#65279;&#847;&#8199;&#65279;&#847;</div>

  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" class="bg-page" style="background:${BRAND.page};">
    <tr>
      <td align="center" class="shell" style="padding:34px 16px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,Helvetica,sans-serif;">

        <table role="presentation" width="600" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:600px;">

          <!-- Header -->
          <tr>
            <td class="bg-card" style="background:${BRAND.ink};border-radius:14px 14px 0 0;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                <tr><td style="height:4px;line-height:4px;font-size:0;background:${t.color};border-radius:14px 14px 0 0;">&nbsp;</td></tr>
                <tr>
                  <td class="head-pad" style="padding:24px 32px;">
                    <table role="presentation" cellspacing="0" cellpadding="0" border="0">
                      <tr>
                        <td width="42" valign="middle" style="padding-right:13px;">
                          <div style="width:42px;height:42px;border-radius:11px;background:${t.color};color:#ffffff;font-size:15px;font-weight:800;text-align:center;line-height:42px;letter-spacing:-0.5px;">R3</div>
                        </td>
                        <td valign="middle">
                          <div style="font-size:15px;font-weight:700;color:#ffffff;line-height:1.3;letter-spacing:.1px;">EMBR3 IIS Monitoring System</div>
                          <div style="font-size:12px;color:#93a4bf;line-height:1.4;margin-top:2px;">Environmental Management Bureau &mdash; Region III</div>
                        </td>
                      </tr>
                    </table>
                    ${eyebrow
                      ? `<div style="margin-top:18px;display:inline-block;padding:5px 11px;border-radius:999px;background:rgba(255,255,255,.09);font-size:11px;font-weight:700;letter-spacing:1.1px;text-transform:uppercase;color:${t.color};">${esc(eyebrow)}</div>`
                      : ''}
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Card -->
          <tr>
            <td class="bg-card" style="background:${BRAND.surface};border-left:1px solid ${BRAND.border};border-right:1px solid ${BRAND.border};">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                <tr><td class="card-pad" style="padding:32px;">${body}</td></tr>
              </table>
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td class="bg-soft" style="background:${BRAND.surfaceAlt};border:1px solid ${BRAND.border};border-top:none;border-radius:0 0 14px 14px;padding:20px 32px;">
              ${footNote ? `<div class="t-muted" style="font-size:12px;line-height:1.6;color:${BRAND.muted};margin-bottom:10px;">${footNote}</div>` : ''}
              <div class="t-muted" style="font-size:12px;line-height:1.6;color:${BRAND.faint};">
                Automated message from the <strong style="color:${BRAND.muted};">EMBR3 IIS Monitoring System</strong>. Replies to this address are not monitored.
              </div>
              <div class="t-muted" style="font-size:11px;line-height:1.6;color:${BRAND.faint};margin-top:8px;">
                &copy; ${year} Environmental Management Bureau Region III &middot; Sent ${esc(
                  new Date().toLocaleString('en-PH', { timeZone: 'Asia/Manila', dateStyle: 'medium', timeStyle: 'short' }),
                )} PHT
              </div>
            </td>
          </tr>

        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
};

/**
 * Plain-text alternative. Sending HTML alone raises a spam score and leaves
 * text-only clients with an empty message; every sender in emailService.js is
 * required to pass one.
 */
export const textShell = (lines) =>
  [
    'EMBR3 IIS MONITORING SYSTEM',
    'Environmental Management Bureau - Region III',
    '='.repeat(52),
    '',
    ...lines,
    '',
    '='.repeat(52),
    'Automated message. Replies to this address are not monitored.',
  ].join('\n');

export { BRAND, TONES, esc };
