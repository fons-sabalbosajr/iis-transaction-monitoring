/**
 * iisPlaywrightService.js
 *
 * Headless-browser approach for scraping the IIS DMS transaction listing.
 * Uses Playwright/Chromium to replicate a real browser session so that the
 * IIS CodeIgniter application cannot distinguish it from a normal login.
 *
 * Security guarantees:
 *  - Credentials are read ONLY from process.env; never echoed back in responses.
 *  - Cookies and raw session tokens are NEVER included in API responses.
 *  - Every browser context is fully isolated (no shared user-data directory).
 *  - Browser instances are always closed in a finally-block to prevent leaks.
 *  - OTP challenge entries expire after 5 minutes and are purged on every access.
 *  - Response objects are sanitized before being returned to the caller.
 */

import { chromium } from 'playwright';
import { randomUUID } from 'node:crypto';
import { getIisLinkStatus } from './iisLinkService.js';
import IISTransactionRecord from '../models/IISTransactionRecord.js';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const OTP_CHALLENGE_TTL_MS = 5 * 60 * 1000; // 5 minutes
// Authenticated session store for sync reuse (expires independently of OTP challenges)
const SESSION_TTL_MS = 4 * 60 * 60 * 1000; // 4 hours — long enough to cover multiple auto-syncs

const USER_ENV_KEYS = [
  'IIS_USERNAME', 'IIS_USER', 'IIS_ACCOUNT_USERNAME', 'IIS_ACCOUNT_USER',
  'IIS_ACCOUNTS_USERNAME', 'IIS_ACCOUNTS_USER', 'EMBIS_USERNAME', 'EMBIS_USER'
];

const PASSWORD_ENV_KEYS = [
  'IIS_PASSWORD', 'IIS_PASS', 'IIS_ACCOUNT_PASSWORD', 'IIS_ACCOUNT_PASS',
  'IIS_ACCOUNTS_PASSWORD', 'IIS_ACCOUNTS_PASS', 'EMBIS_PASSWORD', 'EMBIS_PASS'
];

// ---------------------------------------------------------------------------
// OTP challenge store  (challengeId → { browser, context, page, base, expiresAt })
// ---------------------------------------------------------------------------

const otpChallenges = new Map();

const cleanupExpired = () => {
  const now = Date.now();
  for (const [id, ch] of otpChallenges) {
    if (ch.expiresAt < now) {
      ch.browser?.close().catch(() => {});
      otpChallenges.delete(id);
    }
  }
};

const getChallenge = (id) => {
  cleanupExpired();
  return otpChallenges.get(id) || null;
};

// ---------------------------------------------------------------------------
// Authenticated session store  (sessionId → { cookies, ajaxEndpoint, expiresAt })
// Populated after a successful probe so the sync endpoint can reuse the session
// without re-launching the browser.
// ---------------------------------------------------------------------------

const sessionStore = new Map();

const storeSession = (cookies, ajaxEndpoint, pageUrl = '', dateFilter = getIisTransactionDateFilter()) => {
  const id = randomUUID();
  // Clean expired entries first
  for (const [k, v] of sessionStore) if (v.expiresAt < Date.now()) sessionStore.delete(k);
  sessionStore.set(id, { cookies, ajaxEndpoint, pageUrl, dateFilter: publicDateFilter(dateFilter), expiresAt: Date.now() + SESSION_TTL_MS });
  return id;
};

export const getStoredSession = (id) => {
  const entry = sessionStore.get(id);
  if (!entry || entry.expiresAt < Date.now()) { sessionStore.delete(id); return null; }
  return entry;
};

export const listStoredSessions = () =>
  [...sessionStore.entries()]
    .filter(([, v]) => v.expiresAt > Date.now())
    .map(([id, v]) => ({ sessionId: id, ajaxEndpoint: v.ajaxEndpoint, dateFilter: v.dateFilter, expiresAt: new Date(v.expiresAt).toISOString() }));

// Return the most recently stored valid session (used by auto-sync)
export const getLatestStoredSession = () => {
  let latest = null;
  for (const [id, v] of sessionStore) {
    if (v.expiresAt > Date.now()) {
      if (!latest || v.expiresAt > latest.expiresAt) latest = { sessionId: id, ...v };
    }
  }
  return latest;
};

// ---------------------------------------------------------------------------
// Credential helpers
// ---------------------------------------------------------------------------

const firstEnvValue = (keys) => keys.map((k) => process.env[k]).find(Boolean) || '';

// ---------------------------------------------------------------------------
// Page-content classifiers
// ---------------------------------------------------------------------------

const looksLikeOtpPage = (url = '', content = '') =>
  /\/security\/checkpoint|\/verifyotp/i.test(url) ||
  /\botp\b|one[- ]time[- ]pass|verification[- ]code|security[- ]code/i.test(content.slice(0, 4000));

const looksLikeLoginPage = (url = '', content = '') => {
  if (/\/auth\/login|\/login(?:\/|$)/i.test(url)) return true;
  const snippet = content.slice(0, 4000);
  return /type=["']password["']|name=["']password["']/i.test(snippet) &&
    /type=["'](?:text|email)["']|name=["'](?:username|user|email)/i.test(snippet) &&
    !/\/security\/checkpoint|\/verifyotp/i.test(url);
};

const looksLikeSessionTimeout = (content = '') =>
  /Session Timeout|session has expired|Please Re-Login|Please Relogin/i.test(content);

// ---------------------------------------------------------------------------
// DOM extraction (runs inside the browser page via page.evaluate)
// ---------------------------------------------------------------------------

const extractTableFromPage = (page, limit = 25) =>
  page.evaluate((maxRows) => {
    // Helper: get the best text from a cell — prefer title attribute on spans (used for Remarks)
    const cellText = (el) => {
      if (!el) return '';
      const spanWithTitle = el.querySelector('span[title]');
      if (spanWithTitle) {
        const title = (spanWithTitle.getAttribute('title') || '').trim();
        if (title) return title;
      }
      return (el.textContent || '').replace(/\s+/g, ' ').trim();
    };

    // Helper: get DataTables total from the _info div
    const getDataTablesTotal = (tableId) => {
      if (!tableId) return 0;
      const infoEl = document.getElementById(`${tableId}_info`);
      if (!infoEl) return 0;
      const m = infoEl.textContent.match(/of\s+([\d,]+)\s+entr/i);
      return m ? parseInt(m[1].replace(/,/g, ''), 10) : 0;
    };

    // Get headers from a table element.
    // DataTables scroll wrapping puts visible headers in a CLONED table inside
    // dataTables_scrollHead, while the REAL table (#transMonitorTable) sits in
    // dataTables_scrollBody with only a zero-height sizing row in its own thead.
    // Strategy: read the .dataTables_sizing div text from the sizing row cells —
    // those divs always contain the column label even when height is 0.
    const getHeaders = (table) => {
      const ths = Array.from(table.querySelectorAll('thead th, thead td'));
      if (ths.length === 0) return [];
      const labels = ths.map((th) => {
        // dataTables_sizing div holds the label in the invisible sizing row
        const sizing = th.querySelector('.dataTables_sizing');
        return ((sizing || th).textContent || '').replace(/\s+/g, ' ').trim();
      });
      // Trim trailing empty labels (button-only columns like "View")
      while (labels.length > 0 && !labels[labels.length - 1]) labels.pop();
      return labels;
    };

    // Also try the companion scrollHead table to get headers if the main table's
    // sizing row divs are empty (some CI3 versions zero-out even .dataTables_sizing)
    const getHeadersFromScrollHead = (table) => {
      const wrapper = table.closest('.dataTables_scroll, .dataTables_wrapper');
      if (!wrapper) return [];
      const scrollHead = wrapper.querySelector('.dataTables_scrollHead table, .dataTables_scrollHeadInner table');
      if (!scrollHead || scrollHead === table) return [];
      const ths = Array.from(scrollHead.querySelectorAll('thead th, thead td'));
      const labels = ths.map((th) => (th.textContent || '').replace(/\s+/g, ' ').trim());
      while (labels.length > 0 && !labels[labels.length - 1]) labels.pop();
      return labels;
    };

    // Prefer the named IIS transaction table; fall back to any dataTable
    const candidates = [
      document.getElementById('transMonitorTable'),
      ...Array.from(document.querySelectorAll('table.dataTable')),
      ...Array.from(document.querySelectorAll('table'))
    ].filter(Boolean);

    const seen = new Set();
    for (const table of candidates) {
      if (seen.has(table)) continue;
      seen.add(table);

      const bodyRows = Array.from(table.querySelectorAll('tbody tr'));
      if (bodyRows.length === 0) continue;
      // Skip DataTables empty-state row
      if (bodyRows.length === 1 && bodyRows[0].querySelector('td.dataTables_empty')) continue;

      let headers = getHeaders(table);
      if (headers.length === 0) headers = getHeadersFromScrollHead(table);
      if (headers.length === 0) continue;

      const totalFromInfo = getDataTablesTotal(table.id);
      const rows = bodyRows.slice(0, maxRows).map((row) => {
        const cells = Array.from(row.querySelectorAll('td, th'));
        const obj = {};
        headers.forEach((h, i) => {
          obj[h || `Column ${i + 1}`] = cellText(cells[i]);
        });
        return obj;
      }).filter((r) => Object.values(r).some((v) => v.length > 0));

      if (rows.length > 0) {
        return { headers, rowCount: totalFromInfo || bodyRows.length, previewRows: rows };
      }
    }
    return null;
  }, limit);

// ---------------------------------------------------------------------------
// AJAX response parsing  (DataTables / generic JSON arrays)
// ---------------------------------------------------------------------------

const stripHtml = (v) => String(v ?? '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

const parseAjaxJson = (text = '', limit = 25) => {
  try {
    const json = JSON.parse(text);

    // DataTables server-side format: {data:[...]} or {aaData:[...]}
    const dataArray = json.data ?? json.aaData ?? null;
    if (Array.isArray(dataArray) && dataArray.length > 0) {
      const firstRow = dataArray[0];
      const isArray = Array.isArray(firstRow);

      // CI3 DataTables sometimes returns numeric-keyed objects {"0":"val","1":"val",...}
      // Treat those as arrays
      const isNumericObj = !isArray && firstRow && typeof firstRow === 'object' &&
        Object.keys(firstRow).every((k) => /^\d+$/.test(k));

      const headers = (isArray || isNumericObj)
        ? Object.keys(isArray ? firstRow.map((_, i) => i) : firstRow).map((_, i) => `Column ${i + 1}`)
        : Object.keys(firstRow);

      const normaliseRow = (row) => {
        if (Array.isArray(row)) {
          return Object.fromEntries(row.map((v, i) => [`Column ${i + 1}`, stripHtml(v)]));
        }
        if (isNumericObj) {
          return Object.fromEntries(Object.values(row).map((v, i) => [`Column ${i + 1}`, stripHtml(v)]));
        }
        return Object.fromEntries(Object.entries(row).map(([k, v]) => [k, stripHtml(v)]));
      };

      const previewRows = dataArray.slice(0, limit).map(normaliseRow);
      return {
        headers,
        rowCount: Number(json.recordsFiltered ?? json.iTotalDisplayRecords ?? json.recordsTotal ?? json.iTotalRecords ?? json.total ?? dataArray.length),
        previewRows,
        endpoint: ''
      };
    }

    // Generic top-level array of objects
    if (Array.isArray(json) && json.length > 0 && typeof json[0] === 'object') {
      const headers = Object.keys(json[0]);
      const previewRows = json.slice(0, limit).map((row) =>
        Object.fromEntries(Object.entries(row).map(([k, v]) => [k, stripHtml(v)]))
      );
      return { headers, rowCount: json.length, previewRows, endpoint: '' };
    }
  } catch { /* not valid JSON */ }
  return null;
};

// ---------------------------------------------------------------------------
// Browser launch helpers
// ---------------------------------------------------------------------------

const launchBrowser = () =>
  chromium.launch({
    headless: true,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-extensions',
      '--disable-gpu',
      '--disable-background-networking',
      '--disable-sync',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-blink-features=AutomationControlled'
    ]
  });

const createContext = (browser) =>
  browser.newContext({
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    locale: 'en-US',
    timezoneId: 'Asia/Manila',
    viewport: { width: 1280, height: 800 },
    // No permissions needed; never expose devtools
    ignoreHTTPSErrors: false
  });

// ---------------------------------------------------------------------------
// AJAX response collector (sets up listener BEFORE navigation)
// ---------------------------------------------------------------------------

// Known static resource extensions to skip entirely
const SKIP_URL_PATTERN = /\.(?:css|js|png|jpe?g|gif|svg|ico|woff2?|ttf|eot|map)(\?|$)/i;

const attachAjaxCollector = (page) => {
  const collected = [];

  // Use 'requestfinished' instead of 'response' — fires after the complete body
  // has been received, so response.text() is always available and never dropped.
  page.on('requestfinished', (request) => {
    const url = request.url();
    if (SKIP_URL_PATTERN.test(url)) return;

    const p = (async () => {
      try {
        const response = await request.response();
        if (!response) return null;
        const ct = response.headers()['content-type'] || '';
        if (ct.includes('text/css') || ct.includes('font/') || ct.includes('image/')) return null;
        const text = await response.text();
        const trimmed = text.trimStart();
        if (!trimmed.startsWith('[') && !trimmed.startsWith('{')) return null;
        return { url, text, status: response.status(), contentType: ct };
      } catch { return null; }
    })();

    collected.push(p);
  });

  // Returns a function that resolves all captured responses
  return () => Promise.all(collected).then((results) => results.filter(Boolean));
};

// ---------------------------------------------------------------------------
// Wait for DataTables server-side data to load
// Reliable indicator: the _info text changes from empty to "Showing X to Y of Z entries"
// ---------------------------------------------------------------------------

const waitForDataTableEntries = async (page, timeout = 45000) => {
  try {
    await page.waitForFunction(
      () => {
        // Check the DataTables info text — it shows "Showing 1 to N of M entries" when loaded
        const info = document.getElementById('transMonitorTable_info');
        if (info && /Showing\s+\d+\s+to\s+\d+\s+of\s+[\d,]+/.test(info.textContent || '')) return true;
        // Fallback: tbody has rows that are NOT the DataTables empty-state row
        const tbody = document.querySelector('#transMonitorTable tbody');
        if (!tbody) return false;
        const rows = tbody.querySelectorAll('tr');
        return rows.length > 0 && !tbody.querySelector('td.dataTables_empty');
      },
      { timeout }
    );
    return true;
  } catch { return false; }
};

// ---------------------------------------------------------------------------
// OTP form filler
// ---------------------------------------------------------------------------

const fillOtpForm = async (page, otpDigits) => {
  // Prefer named otp[] inputs (one per digit)
  const namedInputs = await page.$$('input[name="otp[]"]');
  if (namedInputs.length > 0) {
    for (let i = 0; i < Math.min(namedInputs.length, otpDigits.length); i++) {
      await namedInputs[i].fill(otpDigits[i]);
    }
    return;
  }
  // Single OTP input
  const singleInput = await page.$('input[name="otp"], input[type="number"][maxlength], input[type="text"][maxlength]');
  if (singleInput) {
    await singleInput.fill(otpDigits);
    return;
  }
  // Last-resort: first visible text/number input
  const fallback = await page.$('input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="password"])');
  if (fallback) await fallback.fill(otpDigits);
};

// ---------------------------------------------------------------------------
// Submit form and wait for navigation
// ---------------------------------------------------------------------------

const submitAndWait = async (page, timeout = 30000) => {
  const submitBtn = await page.$('button[type="submit"], input[type="submit"]');
  if (submitBtn) {
    await Promise.all([
      page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout }).catch(() => {}),
      submitBtn.click()
    ]);
  } else {
    await page.keyboard.press('Enter');
    await page.waitForLoadState('domcontentloaded', { timeout }).catch(() => {});
  }
};

// ---------------------------------------------------------------------------
// Safe page metadata (no cookie or session values)
// ---------------------------------------------------------------------------

const safePageMeta = async (page, responseOrNull = null) => ({
  status: responseOrNull?.status() ?? null,
  title: await page.title().catch(() => ''),
  url: page.url()
});

// Build a cookie header string from stored Playwright cookies
const buildCookieHeader = (cookies) =>
  cookies.map((c) => `${c.name}=${c.value}`).join('; ');

// ---------------------------------------------------------------------------
// Silent session health check — verifies stored cookies still work on IIS
// by doing a minimal DataTables AJAX fetch (length=1).  Returns the AJAX
// endpoint if healthy, null otherwise.
// ---------------------------------------------------------------------------

const testStoredSession = async (sessionId) => {
  const session = getStoredSession(sessionId);
  if (!session) return null;
  try {
    const cookieHeader = buildCookieHeader(session.cookies);
    const params = buildDataTableParams({ draw: 1, start: 0, length: 1 });
    const referer = session.pageUrl || session.ajaxEndpoint;
    const res = await fetch(session.ajaxEndpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        'X-Requested-With': 'XMLHttpRequest',
        'Cookie': cookieHeader,
        'Referer': referer,
      },
      body: params,
      signal: AbortSignal.timeout(20000),
    });
    const text = await res.text();
    const json = JSON.parse(text);
    const data = json.data ?? json.aaData;
    if (Array.isArray(data)) return { sessionId, endpoint: session.ajaxEndpoint, total: Number(json.recordsFiltered ?? json.iTotalDisplayRecords ?? json.recordsTotal ?? json.iTotalRecords ?? 0) };
    return null;
  } catch { return null; }
};

// ---------------------------------------------------------------------------
// Main export
// ---------------------------------------------------------------------------

export const probeIisTransactionListingBrowser = async ({ limit = 25, challengeId = '', otp = '', sessionId: reuseSessionId = '' } = {}) => {
  const status = getIisLinkStatus();
  const warnings = [];
  const dateFilter = getIisTransactionDateFilter();
  warnings.push(`Filtering IIS transactions by ${dateFilter.label}.`);

  if (!status.credentialsConfigured) {
    return {
      ok: false, connected: false,
      message: 'IIS credentials are not configured in the backend environment.',
      ...status, warnings
    };
  }

  const tableLimit = Math.min(100, Math.max(1, Number(limit) || 25));

  // ── Session reuse: if caller supplies a still-valid sessionId, skip browser ─
  // This is the "never ask for OTP again for new data" path.
  // We test the stored IIS cookies with a lightweight AJAX probe.
  // If the IIS session is still live we return immediately without any Playwright.
  if (reuseSessionId && !challengeId && !otp) {
    const probe = await testStoredSession(reuseSessionId).catch(() => null);
    if (probe) {
      const session = getStoredSession(reuseSessionId);
      const preview = session
        ? await fetchDataTablePreview(probe.endpoint, session.cookies, tableLimit, session.pageUrl).catch((err) => ({
            ok: false,
            reason: err.message || 'Preview fetch failed'
          }))
        : null;
      const table = preview?.ok && preview.table
        ? preview.table
        : { headers: [], rowCount: probe.total, previewRows: [], endpoint: probe.endpoint };
      return {
        ok: true, connected: true,
        message: preview?.ok
          ? 'IIS session is active. Loaded the first page of the transaction table.'
          : 'IIS session is active, but the first table page could not be refreshed.',
        ...status,
        base: { status: 200, title: 'Session reused' },
        target: {
          status: 200, browserMode: false, sessionReused: true,
          ajaxEndpoint: probe.endpoint,
          sessionId: reuseSessionId,
          dateFilter: publicDateFilter(dateFilter),
          tableCount: table.previewRows.length > 0 ? 1 : 0,
          rowCount: table.rowCount,
          headers: table.headers,
          previewRows: table.previewRows,
        },
        warnings: [
          `Reused existing session (${reuseSessionId.slice(0, 8)}…). ${probe.total.toLocaleString()} records available.`,
          preview?.ok ? `Loaded ${table.previewRows.length.toLocaleString()} row(s) from the first IIS table page.` : `First-page preview failed: ${preview?.reason || 'unknown response'}`,
        ],
      };
    }
    // Session expired on IIS side — fall through to fresh browser launch below
  }

  // ── Case A: Pending OTP challenge — return current challenge status ────────
  if (challengeId && !String(otp).trim()) {
    const ch = getChallenge(challengeId);
    if (!ch) {
      return {
        ok: false, connected: false, needsOtp: true,
        message: 'The IIS OTP session expired. Start the IIS load again to request a new OTP.',
        ...status,
        base: { status: null, title: '' },
        target: { status: null, tableCount: 0, rowCount: 0, headers: [], previewRows: [] },
        warnings: ['OTP sessions are kept for 5 minutes for security.']
      };
    }
    return {
      ok: false, connected: false, needsOtp: true, challengeId,
      message: 'IIS requires OTP verification before the transaction listing can be loaded.',
      ...status,
      base: ch.base,
      target: { status: null, tableCount: 0, rowCount: 0, headers: [], previewRows: [] },
      warnings: ['Enter the OTP sent by IIS to your registered email address, then click Verify & Load.']
    };
  }

  // ── Case B: OTP submission — complete the browser session ─────────────────
  if (challengeId && String(otp).trim()) {
    const ch = getChallenge(challengeId);
    if (!ch) {
      return {
        ok: false, connected: false, needsOtp: true,
        message: 'The IIS OTP session expired. Start the IIS load again to request a new OTP.',
        ...status,
        base: { status: null, title: '' },
        target: { status: null, tableCount: 0, rowCount: 0, headers: [], previewRows: [] },
        warnings: ['OTP sessions are kept for 5 minutes for security.']
      };
    }

    const { browser, context, page, base } = ch;
    const otpDigits = String(otp).replace(/\D/g, '');

    try {
      // Fill and submit the OTP form
      await fillOtpForm(page, otpDigits);
      await submitAndWait(page, 60000);

      const afterOtpUrl = page.url();
      const afterOtpContent = await page.content().catch(() => '');

      // If still on OTP page, verification failed
      if (looksLikeOtpPage(afterOtpUrl, afterOtpContent)) {
        // Leave the challenge alive so the user can retry
        return {
          ok: false, connected: false, needsOtp: true, challengeId,
          message: 'The IIS OTP was not accepted. Check the code and try again before it expires.',
          ...status, base,
          target: { status: null, tableCount: 0, rowCount: 0, headers: [], previewRows: [] },
          warnings: ['IIS returned the OTP checkpoint page after verification. The code may be incorrect or expired.']
        };
      }

      warnings.push('IIS OTP verification was accepted.');

      // Wait for the post-OTP page to settle before navigating
      await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});

      // Fast path: try a direct DataTables POST to quickly get a preview row count.
      // NOTE: we do NOT return early here — we always navigate to the actual page
      // afterwards so the AJAX interceptor captures the real endpoint URL and real
      // recordsTotal (the test endpoint may return a filtered/limited row count).
      const otpCookies = await context.cookies().catch(() => []);
      const directPreview = await fetchDataTablePreview(status.targetUrl, otpCookies, tableLimit, status.pageUrl).catch((err) => ({
        ok: false,
        reason: err.message || 'Direct DataTables fetch failed'
      }));

      if (directPreview.ok && directPreview.table) {
        warnings.push(`Preview via direct POST: ${directPreview.table.rowCount.toLocaleString()} records (navigating page to capture real endpoint)…`);
      } else {
        warnings.push(`Direct DataTables fetch after OTP not ready: ${directPreview.reason || 'unknown response'}${directPreview.textSnippet ? ` — ${directPreview.textSnippet}` : ''}`);
      }

      // Scan the current page for a DMS / transaction-monitoring nav link
      const dmsNavLinkOtp = await page.evaluate(() => {
        const links = Array.from(document.querySelectorAll('a[href]'));
        for (const a of links) {
          const href = (a.href || '').toLowerCase();
          const text = (a.textContent || '').replace(/\s+/g, ' ').toLowerCase().trim();
          if (
            (href.includes('/dms') || href.includes('trans_monitor') ||
             href.includes('trans-monitor') || href.includes('trans_monitoring') ||
             href.includes('transmonitor')) &&
            text.length < 120
          ) {
            return { href: a.href, text: (a.textContent || '').replace(/\s+/g, ' ').trim() };
          }
        }
        return null;
      }).catch(() => null);

      // Attach AJAX collector BEFORE navigating (captures DataTables server-side AJAX calls)
      const resolveAjax = attachAjaxCollector(page);

      const targetNavigateUrlOtp = dmsNavLinkOtp ? dmsNavLinkOtp.href : (status.pageUrl || status.targetUrl);
      warnings.push(
        dmsNavLinkOtp
          ? `Found DMS nav link (post-OTP): "${dmsNavLinkOtp.text}" → ${dmsNavLinkOtp.href}`
          : `No DMS nav link found; using configured page URL: ${status.pageUrl || status.targetUrl}`
      );

      // Navigate to the transaction listing page
      const navResponse = await page.goto(targetNavigateUrlOtp, {
        waitUntil: 'domcontentloaded',
        timeout: 60000
      }).catch(async () => {
        await page.waitForLoadState('domcontentloaded', { timeout: 30000 }).catch(() => {});
        return null;
      });

      // Wait for DataTables server-side AJAX to load entries (checks info text "Showing X to Y of Z")
      const dtLoaded = await waitForDataTableEntries(page, 30000);
      await page.waitForTimeout(2000).catch(() => {});

      const targetMeta = await safePageMeta(page, navResponse);
      const targetContent = await page.content().catch(() => '');

      // Discard the challenge now that the browser session is complete
      otpChallenges.delete(challengeId);

      // Page-state diagnostic
      const pageDiag = await page.evaluate(() => {
        const info = document.getElementById('transMonitorTable_info');
        const tbody = document.querySelector('#transMonitorTable tbody');
        const bodyRows = tbody ? tbody.querySelectorAll('tr') : [];
        const tables = document.querySelectorAll('table');
        return {
          url: window.location.href,
          infoText: info ? (info.textContent || '').trim() : 'not found',
          bodyRowCount: bodyRows.length,
          tableCount: tables.length,
          tableIds: Array.from(tables).map((t) => t.id || '(no id)').slice(0, 5),
        };
      }).catch(() => ({}));
      warnings.push(
        `DOM state (post-OTP): dtLoaded=${dtLoaded} | url=${pageDiag.url || '?'} | ` +
        `info="${pageDiag.infoText || ''}" | bodyRows=${pageDiag.bodyRowCount ?? '?'} | ` +
        `tables=${pageDiag.tableCount ?? '?'} [${(pageDiag.tableIds || []).join(', ')}]`
      );

      // Session timeout detection
      if (looksLikeSessionTimeout(targetContent)) {
        warnings.push('IIS returned a session-timeout response on the transaction page even after OTP verification via headless browser.');
        return {
          ok: false, connected: false,
          message: 'IIS transaction page could not be loaded as an authenticated page.',
          ...status, base,
          target: {
            ...targetMeta,
            sessionTimeout: true, browserMode: true,
            tableCount: 0, rowCount: 0, headers: [], previewRows: []
          },
          warnings
        };
      }

      // Login-page redirect detection
      if (looksLikeLoginPage(targetMeta.url, targetContent)) {
        warnings.push('IIS redirected to the login page instead of the transaction listing after OTP verification.');
        return {
          ok: false, connected: false,
          message: 'IIS transaction page could not be loaded as an authenticated page.',
          ...status, base,
          target: {
            ...targetMeta,
            loginPageDetected: true, browserMode: true,
            tableCount: 0, rowCount: 0, headers: [], previewRows: []
          },
          warnings
        };
      }

      // ── Data extraction ─────────────────────────────────────────────────

      // 1. Prefer intercepted AJAX (DataTables server-side: gives total count + clean JSON)
      const capturedAjax = await resolveAjax();
      let tableResult = null;

      // Sort: prefer responses whose URL matches transaction-related paths
      const sortedAjax = [...capturedAjax].sort((a, b) => {
        const score = (u) => (/trans|monitor|dms|document/i.test(u.url) ? 1 : 0);
        return score(b) - score(a);
      });

      warnings.push(`Intercepted ${capturedAjax.length} AJAX response(s): ${sortedAjax.map((r) => r.url.replace(/^https?:\/\/[^/]+/, '')).join(', ') || 'none'}`);

      for (const { url: ajaxUrl, text, contentType } of sortedAjax) {
        const parsed = parseAjaxJson(text, tableLimit);
        if (!parsed || parsed.previewRows.length === 0) {
          // Debug: explain why this response was skipped
          let reason = 'not a recognised DataTables JSON structure';
          try {
            const j = JSON.parse(text);
            const keys = Object.keys(j).slice(0, 6).join(', ');
            reason = `JSON keys: [${keys}]${j.data !== undefined ? ` data.length=${Array.isArray(j.data) ? j.data.length : 'n/a'}` : ''}${j.aaData !== undefined ? ` aaData.length=${Array.isArray(j.aaData) ? j.aaData.length : 'n/a'}` : ''}`;
          } catch { reason = `not valid JSON (ct=${contentType}, first 80: ${text.slice(0, 80)})`; }
          warnings.push(`Skipped AJAX ${ajaxUrl.replace(/^https?:\/\/[^/]+/, '')}: ${reason}`);
          continue;
        }
        tableResult = { ...parsed, endpoint: ajaxUrl };
        warnings.push(`Captured IIS DataTables AJAX response: ${ajaxUrl}`);
        break;
      }

      // 2. Fall back to DOM extraction (works even if AJAX was not intercepted)
      if (!tableResult) {
        tableResult = await extractTableFromPage(page, tableLimit).catch(() => null);
        if (tableResult) warnings.push('Data extracted from page DOM (DataTables AJAX was not intercepted).');
      }

      const table = tableResult || { headers: [], rowCount: 0, previewRows: [], endpoint: '' };
      if (!tableResult) {
        warnings.push('Connected to the target page, but no table data was detected from the DOM or intercepted AJAX responses.');
      }

      // Store authenticated session cookies so the sync endpoint can reuse them
      let sessionId = null;
      if (table.endpoint) {
        const cookies = await context.cookies().catch(() => []);
        sessionId = storeSession(cookies, table.endpoint, status.pageUrl, dateFilter);
        warnings.push(`Session stored for sync (${sessionId.slice(0, 8)}…). Valid for 4 hours.`);
      }

      return {
        ok: true, connected: true,
        message: 'IIS transaction page loaded via browser session.',
        ...status, base,
        target: {
          ...targetMeta,
          sessionTimeout: false, loginPageDetected: false, browserMode: true,
          ajaxEndpoint: table.endpoint || '',
          sessionId: sessionId || undefined,
          dateFilter: publicDateFilter(dateFilter),
          tableCount: tableResult ? 1 : 0,
          rowCount: table.rowCount,
          headers: table.headers,
          previewRows: table.previewRows
        },
        warnings
      };
    } catch (err) {
      otpChallenges.delete(challengeId);
      return {
        ok: false, connected: false,
        message: 'A browser session error occurred while loading the IIS transaction page.',
        ...status,
        base: ch.base,
        target: { status: null, tableCount: 0, rowCount: 0, headers: [], previewRows: [] },
        warnings: [`Browser error: ${err.message || 'Unknown error'}`]
      };
    } finally {
      // Always close the browser to release resources
      await browser.close().catch(() => {});
    }
  }

  // ── Case C: Fresh probe — launch browser and perform login ────────────────
  let browser = null;
  try {
    browser = await launchBrowser();
    const context = await createContext(browser);
    const page = await context.newPage();

    // Override navigator.webdriver so the site cannot detect headless Chromium
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
      window.chrome = { runtime: {} };
    });

    const username = firstEnvValue(USER_ENV_KEYS);
    const password = firstEnvValue(PASSWORD_ENV_KEYS);

    // Navigate to the IIS base URL — IIS can be very slow; use a generous timeout
    // and fall back to waiting for load state if goto itself times out.
    const baseResponse = await page.goto(status.baseUrl, {
      waitUntil: 'domcontentloaded',
      timeout: 90000
    }).catch(async (err) => {
      // If we timed out but the page has already started loading, wait a bit more
      if (/timeout/i.test(err.message || '')) {
        await page.waitForLoadState('domcontentloaded', { timeout: 60000 }).catch(() => {});
        return null;
      }
      throw err;
    });
    let base = await safePageMeta(page, baseResponse);

    // Locate the login form fields — some IIS deployments protect the root with 403
    // and expose the login form only at a sub-path (CodeIgniter convention).
    const LOGIN_FIELD_SELECTOR = 'input[name*="user" i]:not([type="hidden"]), input[name*="email" i]:not([type="hidden"]), input[type="email"]';
    let usernameInput = await page.$(LOGIN_FIELD_SELECTOR);
    let passwordInput = await page.$('input[type="password"]');

    if (!usernameInput || !passwordInput) {
      // Base URL did not show a login form (e.g. returned 403). Try known CI3 login paths.
      const baseOrigin = (() => { try { return new URL(status.baseUrl).origin; } catch { return ''; } })();
      const basePath   = (() => { try { return new URL(status.baseUrl).pathname.replace(/\/+$/, ''); } catch { return ''; } })();
      const fallbackLoginUrls = [
        `${baseOrigin}${basePath}/auth/login`,
        `${baseOrigin}${basePath}/user/auth`,
        `${baseOrigin}${basePath}/login`,
        `${baseOrigin}${basePath}/admin/auth/login`,
      ];

      let foundLoginForm = false;
      for (const loginUrl of fallbackLoginUrls) {
        const loginResponse = await page.goto(loginUrl, {
          waitUntil: 'domcontentloaded', timeout: 30000
        }).catch(() => null);
        usernameInput = await page.$(LOGIN_FIELD_SELECTOR);
        passwordInput = await page.$('input[type="password"]');
        if (usernameInput && passwordInput) {
          base = await safePageMeta(page, loginResponse);
          foundLoginForm = true;
          break;
        }
      }

      if (!foundLoginForm) {
        await browser.close();
        browser = null;
        return {
          ok: false, connected: false,
          message: 'No login form detected on the IIS base page.',
          ...status, base,
          target: { status: null, tableCount: 0, rowCount: 0, headers: [], previewRows: [] },
          warnings: ['The IIS base URL did not present a recognisable login form on the root or any known sub-path.']
        };
      }
    }

    // Fill credentials — only from environment variables, never from API input
    await usernameInput.fill(username);
    await passwordInput.fill(password);
    await submitAndWait(page, 60000);

    const afterLoginUrl = page.url();
    const afterLoginContent = await page.content().catch(() => '');

    // ── OTP checkpoint detected immediately after login ────────────────────
    if (looksLikeOtpPage(afterLoginUrl, afterLoginContent)) {
      // Try to click the "Send OTP" button so the email is dispatched
      const loginOtpInfo = await page.evaluate(() => {
        const allBtns = Array.from(document.querySelectorAll('button, a[href], input[type="button"], input[type="submit"]'));
        const sendBtn = allBtns.find((el) => /send\s*otp|resend|get\s*otp|request\s*otp|generate\s*otp/i.test((el.textContent || el.value || '')));
        return { sendBtnText: sendBtn ? (sendBtn.textContent || sendBtn.value || '').trim() : null };
      }).catch(() => ({ sendBtnText: null }));
      if (loginOtpInfo.sendBtnText) {
        // noWaitAfter: true prevents the 30s navigation-wait timeout — the click may trigger
        // an AJAX call (not a page navigation), so we must not wait for navigation.
        await page.getByText(new RegExp(loginOtpInfo.sendBtnText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'))
          .first().click({ noWaitAfter: true, timeout: 10000 }).catch(() => {});
        await page.waitForTimeout(2000).catch(() => {});
      }

      const id = randomUUID();
      otpChallenges.set(id, {
        browser,          // keep alive for OTP submission
        context,
        page,
        base,
        expiresAt: Date.now() + OTP_CHALLENGE_TTL_MS
      });
      browser = null; // prevent the finally-block from closing it
      return {
        ok: false, connected: false, needsOtp: true, challengeId: id,
        message: 'IIS requires OTP verification before the transaction listing can be loaded.',
        ...status, base,
        target: { status: null, tableCount: 0, rowCount: 0, headers: [], previewRows: [] },
        warnings: ['Enter the OTP sent by IIS to your registered email address, then click Verify & Load.']
      };
    }

    // ── Login failed (returned to login page) ─────────────────────────────
    if (looksLikeLoginPage(afterLoginUrl, afterLoginContent)) {
      return {
        ok: false, connected: false,
        message: 'IIS login failed. Verify that the credentials are correct in the server environment.',
        ...status, base,
        target: { status: null, tableCount: 0, rowCount: 0, headers: [], previewRows: [] },
        warnings: ['IIS returned the login page after submitting credentials. The username or password may be incorrect.']
      };
    }

    // ── Logged in without OTP — navigate directly to target ──────────────
    warnings.push('IIS login succeeded without OTP challenge.');

    // Wait for the post-login home page to fully settle before navigating away.
    // Without this, a second goto() can race against the login redirect and
    // Playwright ends up still on the home page (url never changes to target).
    await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});

    // Always navigate to the actual transaction page so the AJAX interceptor
    // captures the real DataTables endpoint URL and real recordsTotal.
    // (The direct-POST test endpoint may return a filtered/limited row count.)
    const loginCookies = await context.cookies().catch(() => []);
    // Scan the logged-in landing page for a DMS / transaction-monitoring nav link.
    // This is more robust than a hard-coded target URL — CI3 routes vary and IIS
    // silently redirects unknown paths to the home page with HTTP 200.
    const dmsNavLink = await page.evaluate(() => {
      const links = Array.from(document.querySelectorAll('a[href]'));
      for (const a of links) {
        const href = (a.href || '').toLowerCase();
        const text = (a.textContent || '').replace(/\s+/g, ' ').toLowerCase().trim();
        // Match hrefs that look like the DMS transaction monitoring controller path
        if (
          (href.includes('/dms') || href.includes('trans_monitor') ||
           href.includes('trans-monitor') || href.includes('trans_monitoring') ||
           href.includes('transmonitor')) &&
          text.length < 120
        ) {
          return { href: a.href, text: (a.textContent || '').replace(/\s+/g, ' ').trim() };
        }
      }
      return null;
    }).catch(() => null);

    // Attach AJAX collector BEFORE navigating so DataTables requests are captured
    const resolveAjax = attachAjaxCollector(page);

    // Prefer the nav link; fall back to the configured page URL
    const targetNavigateUrl = dmsNavLink ? dmsNavLink.href : (status.pageUrl || status.targetUrl);
    warnings.push(
      dmsNavLink
        ? `Found DMS nav link: "${dmsNavLink.text}" → ${dmsNavLink.href}`
        : `No DMS nav link found on home page; using configured page URL: ${status.pageUrl || status.targetUrl}`
    );

    const navResponse = await page.goto(targetNavigateUrl, {
      waitUntil: 'domcontentloaded',
      timeout: 60000
    }).catch(async () => {
      await page.waitForLoadState('domcontentloaded', { timeout: 30000 }).catch(() => {});
      return null;
    });

    // Wait for DataTables server-side AJAX to load entries (checks info text "Showing X to Y of Z")
    const dtLoaded = await waitForDataTableEntries(page, 30000);
    // Extra settle time so any late renders complete
    await page.waitForTimeout(2000).catch(() => {});

    // Page-state diagnostic: always log DOM state so we can debug extraction failures
    const pageDiag = await page.evaluate(() => {
      const info = document.getElementById('transMonitorTable_info');
      const tbody = document.querySelector('#transMonitorTable tbody');
      const bodyRows = tbody ? tbody.querySelectorAll('tr') : [];
      const tables = document.querySelectorAll('table');
      return {
        url: window.location.href,
        title: document.title,
        infoText: info ? (info.textContent || '').trim() : 'not found',
        bodyRowCount: bodyRows.length,
        firstRowSnippet: bodyRows[0] ? (bodyRows[0].textContent || '').replace(/\s+/g, ' ').trim().slice(0, 120) : 'n/a',
        tableCount: tables.length,
        tableIds: Array.from(tables).map((t) => t.id || '(no id)').slice(0, 5),
      };
    }).catch(() => ({}));
    warnings.push(
      `DOM state: dtLoaded=${dtLoaded} | url=${pageDiag.url || '?'} | ` +
      `info="${pageDiag.infoText || ''}" | bodyRows=${pageDiag.bodyRowCount ?? '?'} | ` +
      `tables=${pageDiag.tableCount ?? '?'} [${(pageDiag.tableIds || []).join(', ')}]`
    );

    const targetMeta = await safePageMeta(page, navResponse);
    const targetContent = await page.content().catch(() => '');

    if (looksLikeSessionTimeout(targetContent)) {
      warnings.push('IIS returned a session-timeout response on the transaction page.');
      return {
        ok: false, connected: false,
        message: 'IIS transaction page could not be loaded as an authenticated page.',
        ...status, base,
        target: { ...targetMeta, sessionTimeout: true, browserMode: true, tableCount: 0, rowCount: 0, headers: [], previewRows: [] },
        warnings
      };
    }

    if (looksLikeLoginPage(targetMeta.url, targetContent)) {
      warnings.push('IIS redirected to the login page instead of the transaction listing.');
      return {
        ok: false, connected: false,
        message: 'IIS transaction page could not be loaded as an authenticated page.',
        ...status, base,
        target: { ...targetMeta, loginPageDetected: true, browserMode: true, tableCount: 0, rowCount: 0, headers: [], previewRows: [] },
        warnings
      };
    }

    // ── OTP checkpoint on the target page (IIS DMS requires per-section OTP) ──
    // The checkpoint fires when accessing the target resource, even when login succeeded.
    if (looksLikeOtpPage(targetMeta.url, targetContent)) {
      // Try to click "Send OTP" / "Resend OTP" / "Get OTP" button on the checkpoint page.
      // IIS does NOT auto-email the OTP on page load — a button click is required.
      const otpTriggerInfo = await page.evaluate(() => {
        // Collect all buttons/links on the page for diagnostic
        const allBtns = Array.from(document.querySelectorAll('button, a[href], input[type="button"], input[type="submit"]'));
        const btnTexts = allBtns.map((el) => (el.textContent || el.value || el.href || '').replace(/\s+/g, ' ').trim()).filter(Boolean);

        // Look for a "Send / Resend / Get OTP" trigger
        const sendBtn = allBtns.find((el) => {
          const t = (el.textContent || el.value || '').toLowerCase();
          return /send\s*otp|resend|get\s*otp|request\s*otp|generate\s*otp/i.test(t);
        });

        return { btnTexts: btnTexts.slice(0, 10), sendBtnText: sendBtn ? (sendBtn.textContent || sendBtn.value || '').trim() : null };
      }).catch(() => ({ btnTexts: [], sendBtnText: null }));

      warnings.push(`Checkpoint page buttons: [${otpTriggerInfo.btnTexts.join(' | ')}]`);

      if (otpTriggerInfo.sendBtnText) {
        // noWaitAfter: true — the click triggers an AJAX dispatch, NOT a page navigation.
        // Without this flag Playwright waits 30s for a navigation that never happens.
        await page.getByText(new RegExp(otpTriggerInfo.sendBtnText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'))
          .first().click({ noWaitAfter: true, timeout: 10000 }).catch(() => {});
        await page.waitForTimeout(2000).catch(() => {});
        warnings.push(`Clicked OTP trigger button: "${otpTriggerInfo.sendBtnText}". OTP email should be dispatched.`);
      } else {
        warnings.push('No "Send OTP" button found on checkpoint page. OTP email may have been sent automatically, or the page structure is unexpected.');
      }

      warnings.push('IIS presented an OTP checkpoint when navigating to the transaction listing page.');
      const id = randomUUID();
      otpChallenges.set(id, {
        browser,   // keep alive so OTP can be submitted later
        context,
        page,
        base,
        expiresAt: Date.now() + OTP_CHALLENGE_TTL_MS
      });
      browser = null; // prevent finally-block from closing the browser
      return {
        ok: false, connected: false, needsOtp: true, challengeId: id,
        message: 'IIS requires OTP verification to access the transaction listing. Enter the OTP sent to your registered email.',
        ...status, base,
        target: { ...targetMeta, otpRequired: true, browserMode: true, tableCount: 0, rowCount: 0, headers: [], previewRows: [] },
        warnings
      };
    }

    // 1. Prefer intercepted AJAX (DataTables server-side gives total count + clean JSON)
    const capturedAjax = await resolveAjax();
    let tableResult = null;

    const sortedAjax = [...capturedAjax].sort((a, b) => {
      const score = (u) => (/trans|monitor|dms|document/i.test(u.url) ? 1 : 0);
      return score(b) - score(a);
    });

    warnings.push(`Intercepted ${capturedAjax.length} AJAX response(s): ${sortedAjax.map((r) => r.url.replace(/^https?:\/\/[^/]+/, '')).join(', ') || 'none'}`);

    for (const { url: ajaxUrl, text, contentType } of sortedAjax) {
      const parsed = parseAjaxJson(text, tableLimit);
      if (!parsed || parsed.previewRows.length === 0) {
        let reason = 'not a recognised DataTables JSON structure';
        try {
          const j = JSON.parse(text);
          const keys = Object.keys(j).slice(0, 6).join(', ');
          reason = `JSON keys: [${keys}]${j.data !== undefined ? ` data.length=${Array.isArray(j.data) ? j.data.length : 'n/a'}` : ''}${j.aaData !== undefined ? ` aaData.length=${Array.isArray(j.aaData) ? j.aaData.length : 'n/a'}` : ''}`;
        } catch { reason = `not valid JSON (ct=${contentType}, first 80: ${text.slice(0, 80)})`; }
        warnings.push(`Skipped AJAX ${ajaxUrl.replace(/^https?:\/\/[^/]+/, '')}: ${reason}`);
        continue;
      }
      tableResult = { ...parsed, endpoint: ajaxUrl };
      warnings.push(`Captured IIS DataTables AJAX response: ${ajaxUrl}`);
      break;
    }

    // 2. Fall back to DOM extraction
    if (!tableResult) {
      tableResult = await extractTableFromPage(page, tableLimit).catch(() => null);
      if (tableResult) warnings.push('Data extracted from page DOM (DataTables AJAX was not intercepted).');
    }

    // 3. If page navigation was redirected (CI3 permission check) and yielded nothing,
    //    fall back to a direct DataTables POST using the login cookies we already have.
    //    The cookies are valid — CI3 just doesn't allow GET navigation to that controller
    //    without going through the proper menu flow; the AJAX endpoint accepts POST directly.
    if (!tableResult) {
      warnings.push('Browser page navigation did not expose the DataTables rows; using the direct IIS DataTables endpoint with login cookies.');
      const directFetch = await fetchDataTablePreview(
        status.targetUrl,
        loginCookies,
        tableLimit,
        status.pageUrl
      ).catch((err) => ({ ok: false, reason: err.message || 'fetch error' }));

      if (directFetch.ok && directFetch.table) {
        tableResult = { ...directFetch.table, directPost: true }; // endpoint is already set to status.targetUrl
        warnings.push(
          `Direct DataTables POST succeeded: ${tableResult.rowCount.toLocaleString()} records found; ` +
          `loaded ${tableResult.previewRows.length.toLocaleString()} preview row(s) matching the date filter.`
        );
      } else {
        warnings.push(`Direct DataTables POST also failed: ${directFetch.reason || 'unknown response'}${directFetch.textSnippet ? ` — ${directFetch.textSnippet}` : ''}`);
      }
    }

    const table = tableResult || { headers: [], rowCount: 0, previewRows: [], endpoint: '' };
    if (!tableResult) {
      warnings.push('Connected to IIS but no table data could be retrieved via page navigation or direct AJAX POST.');
    }

    // Store authenticated session cookies so the sync endpoint can reuse them
    let sessionId = null;
    if (table.endpoint) {
      const cookies = loginCookies.length > 0 ? loginCookies : await context.cookies().catch(() => []);
      sessionId = storeSession(cookies, table.endpoint, status.pageUrl, dateFilter);
      warnings.push(`Session stored for sync (${sessionId.slice(0, 8)}…). Valid for 4 hours.`);
    }

    const responseWarnings = table.directPost
      ? warnings.filter((warning) => !(
          warning.startsWith('No DMS nav link found') ||
          warning.startsWith('DOM state:') ||
          warning.startsWith('Intercepted ') ||
          warning.startsWith('Browser page navigation did not expose')
        ))
      : warnings;

    return {
      ok: !!tableResult, connected: !!tableResult,
      message: tableResult
        ? table.directPost
          ? 'IIS login succeeded and the transaction listing was loaded through the direct DataTables endpoint.'
          : 'IIS login succeeded and transaction data is accessible.'
        : 'IIS login succeeded but no transaction data could be retrieved.',
      ...status, base,
      target: {
        ...targetMeta,
        sessionTimeout: false, loginPageDetected: false, browserMode: !table.directPost, directPost: !!table.directPost,
        ajaxEndpoint: table.endpoint || '',
        sessionId: sessionId || undefined,
        dateFilter: publicDateFilter(dateFilter),
        tableCount: tableResult ? 1 : 0,
        rowCount: table.rowCount,
        headers: table.headers,
        previewRows: table.previewRows
      },
      warnings: responseWarnings
    };
  } catch (err) {
    return {
      ok: false, connected: false,
      message: 'A browser error occurred while connecting to IIS.',
      ...status,
      base: { status: null, title: '' },
      target: { status: null, tableCount: 0, rowCount: 0, headers: [], previewRows: [] },
      warnings: [`Browser error: ${err.message || 'Unknown error'}`]
    };
  } finally {
    // Close only if OTP did not claim ownership (browser = null in that case)
    await browser?.close().catch(() => {});
  }
};

// ---------------------------------------------------------------------------
// Sync status tracker  (one active sync at a time per process)
// ---------------------------------------------------------------------------

let activeSyncJob = null; // { jobId, status, progress, total, inserted, updated, errors, startedAt, finishedAt }

export const getSyncStatus = () => activeSyncJob ? { ...activeSyncJob } : null;

export const cancelSync = () => {
  if (!activeSyncJob || activeSyncJob.status !== 'running') {
    return { ok: false, message: 'No sync is currently running.' };
  }
  activeSyncJob.stopRequested = true;
  return { ok: true, message: 'Stop requested. The sync will finish the current batch and halt.' };
};

// ---------------------------------------------------------------------------
// Column mapper: maps raw DataTables column array to model fields
// Columns: 0=iisNo 1=company 2=transaction 3=sender 4=receiver 5=startDate
//          6=workingDays 7=dateLastActed 8=daysFromLastActed 9=action 10=remarks
// ---------------------------------------------------------------------------

const COL_KEYS = [
  'iisNo', 'companyDetails', 'transactionDetails', 'sender', 'receiver',
  'startDate', 'workingDaysProcessed', 'dateLastActed', 'daysFromLastActed',
  'action', 'remarks'
];

const START_DATE_COLUMN_INDEX = 5;
const TRANSACTION_FILTER_START_ISO = '2026-01-01';
const RECEIVER_FILTER = /R3/i;  // Keep only rows whose receiver contains "R3"

// Returns true if a normalised row passes the import filter:
//   • startDate ≥ Jan 1 2026
//   • receiver matches RECEIVER_FILTER
const rowPassesFilter = (row) => {
  // --- start-date check ---
  const ts = parseIisDateToUtc(rowStartDateValue(row));
  if (!ts) return false;                              // no parseable date: skip
  const filterStart = isoToUtcDate(TRANSACTION_FILTER_START_ISO);
  if (new Date(ts) < filterStart) return false;      // before Jan 2026: skip

  // --- receiver check ---
  const receiver = String(row?.receiver ?? row?.Receiver ?? row?.['Column 5'] ?? '').trim();
  if (!RECEIVER_FILTER.test(receiver)) return false; // doesn’t contain R3: skip

  return true;
};

const dateOnlyIso = (date = new Date()) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const isoToUtcDate = (iso, endOfDay = false) => {
  const [year, month, day] = String(iso).split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day, endOfDay ? 23 : 0, endOfDay ? 59 : 0, endOfDay ? 59 : 0, endOfDay ? 999 : 0));
};

const getIisTransactionDateFilter = () => {
  const endIso = dateOnlyIso();
  return {
    startIso: TRANSACTION_FILTER_START_ISO,
    endIso,
    startDate: isoToUtcDate(TRANSACTION_FILTER_START_ISO),
    endDate: isoToUtcDate(endIso, true),
    label: `Start Date: ${TRANSACTION_FILTER_START_ISO} to present`,
    columnIndex: START_DATE_COLUMN_INDEX,
  };
};

const publicDateFilter = (dateFilter = getIisTransactionDateFilter()) => ({
  start: dateFilter.startIso,
  end: dateFilter.endIso,
  label: dateFilter.label,
  column: 'startDate',
});

const parseIisDateToUtc = (value) => {
  const clean = stripHtml(value).replace(/\bSept\b/gi, 'Sep').trim();
  if (!clean) return null;

  const iso = clean.match(/\b(\d{4})[-/](\d{1,2})[-/](\d{1,2})\b/);
  if (iso) {
    const [, year, month, day] = iso.map(Number);
    return Date.UTC(year, month - 1, day);
  }

  const numeric = clean.match(/\b(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})\b/);
  if (numeric) {
    let [, month, day, year] = numeric.map(Number);
    if (month > 12 && day <= 12) [day, month] = [month, day];
    if (year < 100) year += 2000;
    return Date.UTC(year, month - 1, day);
  }

  const parsed = new Date(clean);
  if (Number.isNaN(parsed.getTime())) return null;
  return Date.UTC(parsed.getFullYear(), parsed.getMonth(), parsed.getDate());
};

const rowStartDateValue = (row) => {
  if (Array.isArray(row)) return row[START_DATE_COLUMN_INDEX];
  return row?.startDate
    ?? row?.StartDate
    ?? row?.['Start Date']
    ?? row?.[String(START_DATE_COLUMN_INDEX)]
    ?? row?.[START_DATE_COLUMN_INDEX]
    ?? row?.[`Column ${START_DATE_COLUMN_INDEX + 1}`]
    ?? '';
};

const rowDateDecision = (row, dateFilter = getIisTransactionDateFilter()) => {
  const timestamp = parseIisDateToUtc(rowStartDateValue(row));
  if (!timestamp) return { inRange: false, beforeRange: false, parsed: false };
  const date = new Date(timestamp);
  return {
    inRange: date >= dateFilter.startDate && date <= dateFilter.endDate,
    beforeRange: date < dateFilter.startDate,
    parsed: true,
  };
};

const rowPassesDateFilter = (row, dateFilter = getIisTransactionDateFilter()) =>
  rowDateDecision(row, dateFilter).inRange;

const mapRowToDoc = (row, batchId) => {
  // row may be { 'Column 1': ..., 'Column 2': ... } or { iisNo: ... }
  let cols;
  const keys = Object.keys(row);
  if (keys[0]?.startsWith('Column ')) {
    // Numeric-keyed: Column 1, Column 2, ...
    cols = keys.sort((a, b) => {
      const n = (s) => parseInt(s.replace(/\D/g, ''), 10) || 0;
      return n(a) - n(b);
    }).map((k) => String(row[k] ?? '').trim());
  } else if (keys.length > 0 && keys.every((key) => /^\d+$/.test(key))) {
    cols = keys
      .sort((a, b) => Number(a) - Number(b))
      .map((key) => String(row[key] ?? '').trim());
  } else {
    // Already named
    cols = COL_KEYS.map((k) => String(row[k] ?? '').trim());
  }
  const doc = { rawColumns: cols.slice(0, 12) };
  COL_KEYS.forEach((k, i) => { doc[k] = cols[i] || ''; });
  if (!doc.iisNo) return null;
  const startDateTimestamp = parseIisDateToUtc(doc.startDate);
  if (startDateTimestamp) doc.startDateIso = new Date(startDateTimestamp);
  doc.syncBatchId = batchId;
  doc.lastSyncedAt = new Date();
  return doc;
};

// ---------------------------------------------------------------------------
// Fetch one DataTables page via authenticated HTTP (using stored cookies)
// ---------------------------------------------------------------------------

const DT_BATCH_SIZE = 500; // records per request

const buildDataTableParams = ({ start = 0, length = DT_BATCH_SIZE, draw = 1, dateFilter = getIisTransactionDateFilter() } = {}) => {
  const params = new URLSearchParams({
    draw: String(draw),
    start: String(start),
    length: String(length),
    'search[value]': '',
    'search[regex]': 'false',
    'order[0][column]': String(START_DATE_COLUMN_INDEX),
    'order[0][dir]': 'desc',
  });

  for (let i = 0; i < COL_KEYS.length; i++) {
    params.set(`columns[${i}][data]`, String(i));
    params.set(`columns[${i}][name]`, '');
    params.set(`columns[${i}][searchable]`, 'true');
    params.set(`columns[${i}][orderable]`, 'true');
    params.set(`columns[${i}][search][value]`, '');
    params.set(`columns[${i}][search][regex]`, 'false');
  }

  // No date_from / date_to params — let IIS return all records unfiltered.
  // Date-range enforcement happens during sync via rowDateDecision.
  return params;
};

const normalizeDataTableRow = (raw) => {
  if (Array.isArray(raw)) {
    return Object.fromEntries(raw.map((value, index) => [`Column ${index + 1}`, stripHtml(value)]));
  }
  if (raw && typeof raw === 'object') {
    const entries = Object.entries(raw);
    if (entries.length > 0 && entries.every(([key]) => /^\d+$/.test(key))) {
      return Object.fromEntries(
        entries
          .sort(([left], [right]) => Number(left) - Number(right))
          .map(([key, value]) => [`Column ${Number(key) + 1}`, stripHtml(value)])
      );
    }
    return Object.fromEntries(entries.map(([key, value]) => [key, stripHtml(value)]));
  }
  return {};
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const fetchDataTablePage = async (ajaxEndpoint, cookieHeader, start, draw = 1, length = DT_BATCH_SIZE, referer = '') => {
  const params = buildDataTableParams({ start, length, draw });
  const MAX_RETRIES = 4;
  let lastErr;
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      const response = await fetch(ajaxEndpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          'X-Requested-With': 'XMLHttpRequest',
          'Cookie': cookieHeader,
          'Referer': referer || ajaxEndpoint,
          'Connection': 'keep-alive',
        },
        body: params,
        signal: AbortSignal.timeout(90000),
      });
      const text = await response.text();
      return JSON.parse(text);
    } catch (err) {
      lastErr = err;
      const isSocketErr = err?.cause?.code === 'UND_ERR_SOCKET' || err?.cause?.code === 'UND_ERR_CONNECT_TIMEOUT';
      if (!isSocketErr || attempt === MAX_RETRIES) throw err;
      const delay = attempt * 1200;
      console.warn(`[iisPlaywrightService] fetchDataTablePage attempt ${attempt} failed (${err.cause?.code}), retrying in ${delay}ms...`);
      await sleep(delay);
    }
  }
  throw lastErr;
};

const fetchDataTablePreview = async (ajaxEndpoint, cookies, limit = 25, referer = '') => {
  const cookieHeader = buildCookieHeader(cookies);
  const previewLimit = Math.min(100, Math.max(1, Number(limit) || 25));
  const params = buildDataTableParams({ start: 0, length: previewLimit, draw: 1 });

  const response = await fetch(ajaxEndpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      'X-Requested-With': 'XMLHttpRequest',
      'Cookie': cookieHeader,
      'Referer': referer || ajaxEndpoint,
    },
    body: params,
    signal: AbortSignal.timeout(30000),
  });

  const text = await response.text();
  const parsed = parseAjaxJson(text, previewLimit);
  if (!parsed || parsed.previewRows.length === 0) {
    const contentType = response.headers.get('content-type') || '';
    const reason = text.trimStart().startsWith('<')
      ? `IIS returned HTML instead of DataTables JSON (${contentType || 'unknown content-type'})`
      : `IIS did not return a recognised DataTables JSON payload (${contentType || 'unknown content-type'})`;
    return { ok: false, status: response.status, url: response.url, reason, textSnippet: stripHtml(text).slice(0, 180) };
  }

  // Note: preview shows whatever IIS returns (ordered by IIS default).
  // Date filtering is applied only during the actual sync, not the preview.
  const dateFilter = getIisTransactionDateFilter();
  return {
    ok: true,
    status: response.status,
    url: response.url,
    table: { ...parsed, previewRows: parsed.previewRows, endpoint: ajaxEndpoint, dateFilter: publicDateFilter(dateFilter) },
  };
};

// ---------------------------------------------------------------------------
// Main sync export
// ---------------------------------------------------------------------------

export const syncIisTransactionsToMongo = async ({ sessionId, mode = 'incremental' } = {}) => {
  if (activeSyncJob?.status === 'running') {
    return { ok: false, message: 'A sync is already in progress.', job: { ...activeSyncJob } };
  }

  const session = getStoredSession(sessionId);
  if (!session) {
    return { ok: false, message: 'No valid IIS session found. Run "Load Listing" again to authenticate.' };
  }

  const jobId = randomUUID();
  const dateFilter = getIisTransactionDateFilter();
  activeSyncJob = {
    jobId,
    status: 'running',
    mode,
    dateFilter: publicDateFilter(dateFilter),
    progress: 0,
    total: 0,
    fetched: 0,
    scanned: 0,
    inserted: 0,
    updated: 0,
    skipped: 0,
    stopRequested: false,
    errors: [],
    startedAt: new Date().toISOString(),
    finishedAt: null,
  };

  // Run async — caller receives immediate job handle, polls getSyncStatus()
  setImmediate(async () => {
    const batchId = jobId.slice(0, 8);
    const cookieHeader = buildCookieHeader(session.cookies);
    const { ajaxEndpoint } = session;
    const pageReferer = session.pageUrl || ajaxEndpoint;

    try {
      // ── Step 1: get total record count from first page ──────────────────
      const firstPage = await fetchDataTablePage(ajaxEndpoint, cookieHeader, 0, 1, DT_BATCH_SIZE, pageReferer);
      const total = Number(firstPage.recordsFiltered ?? firstPage.iTotalDisplayRecords ?? firstPage.recordsTotal ?? firstPage.iTotalRecords ?? 0);
      activeSyncJob.total = total;

      if (total === 0) {
        activeSyncJob.status = 'done';
        activeSyncJob.finishedAt = new Date().toISOString();
        return;
      }

      // ── Step 2: incremental — find the IIS Nos already in the DB ────────
      let knownIisNos = new Set();
      if (mode === 'incremental') {
        const existingNos = await IISTransactionRecord.distinct('iisNo').lean();
        knownIisNos = new Set(existingNos);
      }

      // ── Step 3: paginate through all records ────────────────────────────
      let start = 0;
      let draw = 2;
      let consecutiveKnown = 0;
      const STOP_AFTER_KNOWN = mode === 'incremental' ? 30 : Infinity;

      while (start < total) {
        const page = await fetchDataTablePage(ajaxEndpoint, cookieHeader, start, draw++, DT_BATCH_SIZE, pageReferer);
        const dataArray = page.data ?? page.aaData ?? [];
        if (!Array.isArray(dataArray) || dataArray.length === 0) break;

        // Build upsert operations
        const ops = [];
        for (const raw of dataArray) {
          const rowObj = normalizeDataTableRow(raw);

          activeSyncJob.scanned++;

          const doc = mapRowToDoc(rowObj, batchId);
          if (!doc) continue;
          if (!rowPassesFilter(rowObj)) continue; // skip rows outside filter criteria

          if (mode === 'incremental' && knownIisNos.has(doc.iisNo)) {
            consecutiveKnown++;
            activeSyncJob.skipped++;
          } else {
            consecutiveKnown = 0;
            ops.push({
              updateOne: {
                filter: { iisNo: doc.iisNo },
                update: { $set: doc, $setOnInsert: { firstSeenAt: new Date() } },
                upsert: true,
              },
            });
          }
          activeSyncJob.fetched++;
        }

        if (ops.length > 0) {
          const result = await IISTransactionRecord.bulkWrite(ops, { ordered: false });
          activeSyncJob.inserted += result.upsertedCount || 0;
          activeSyncJob.updated  += result.modifiedCount || 0;
        }

        start += dataArray.length;
        activeSyncJob.progress = Math.round((start / total) * 100);

        // Brief pause between pages to prevent the IIS server from closing the TLS connection
        await sleep(300);

        // Incremental early-exit: stop when we've seen many consecutive known records
        if (consecutiveKnown >= STOP_AFTER_KNOWN) break;

        // The request orders Start Date descending. If IIS ignored the date filter but
        // User-requested stop
        if (activeSyncJob.stopRequested) break;
      }

      activeSyncJob.status = activeSyncJob.stopRequested ? 'stopped' : 'done';
      activeSyncJob.finishedAt = new Date().toISOString();
    } catch (err) {
      activeSyncJob.status = 'error';
      activeSyncJob.errors.push(err.message || 'Unknown error');
      activeSyncJob.finishedAt = new Date().toISOString();
    }
  });

  return { ok: true, message: 'Sync started.', job: { ...activeSyncJob } };
};

// ---------------------------------------------------------------------------
// Auto-sync scheduler
// Runs an incremental sync automatically while a valid IIS session exists.
// The interval and enabled flag can be changed at runtime via the controller.
// ---------------------------------------------------------------------------

let autoSyncTimer  = null;
let autoSyncConfig = { enabled: false, intervalMs: 30 * 60 * 1000 }; // default: every 30 min

// Notifications store — lightweight in-process list consumed by the frontend
// (frontend polls GET /api/admin/iis-records/notifications)
const syncNotifications = [];

const pushSyncNotification = (payload) => {
  syncNotifications.unshift({ ...payload, id: randomUUID(), createdAt: new Date().toISOString() });
  // Keep only the last 50
  if (syncNotifications.length > 50) syncNotifications.length = 50;
};

export const getSyncNotifications = (since) => {
  if (!since) return syncNotifications.slice(0, 20);
  return syncNotifications.filter((n) => n.createdAt > since);
};

const runAutoSyncOnce = async () => {
  // Find the newest valid session
  const latest = getLatestStoredSession();
  if (!latest) return; // nothing to do — no authenticated session

  if (activeSyncJob?.status === 'running') return; // already syncing

  // Kick off an incremental sync
  const result = await syncIisTransactionsToMongo({ sessionId: latest.sessionId, mode: 'incremental' });
  if (!result.ok) return;

  // Wait for the job to finish (poll internally)
  await new Promise((resolve) => {
    const check = setInterval(() => {
      if (activeSyncJob?.status !== 'running') { clearInterval(check); resolve(); }
    }, 3000);
    // Safety timeout: 20 min
    setTimeout(() => { clearInterval(check); resolve(); }, 20 * 60 * 1000);
  });

  if (activeSyncJob) {
    const { inserted = 0, updated = 0, total = 0, status: jobStatus } = activeSyncJob;
    const newCount = inserted + updated;
    pushSyncNotification({
      type: newCount > 0 ? 'success' : 'info',
      title: newCount > 0 ? `IIS Sync: ${newCount.toLocaleString()} new/updated record${newCount !== 1 ? 's' : ''}` : 'IIS Auto-Sync: no new records',
      message: `Incremental sync completed. Total in DB: ${total.toLocaleString()}. Status: ${jobStatus}.`,
      source: 'IIS Auto-Sync',
    });
  }
};

export const getAutoSyncConfig = () => ({ ...autoSyncConfig });

export const configureAutoSync = ({ enabled, intervalMs } = {}) => {
  if (typeof enabled === 'boolean')  autoSyncConfig.enabled    = enabled;
  if (typeof intervalMs === 'number' && intervalMs >= 5 * 60 * 1000) autoSyncConfig.intervalMs = intervalMs;

  // Reset timer
  if (autoSyncTimer) { clearInterval(autoSyncTimer); autoSyncTimer = null; }
  if (autoSyncConfig.enabled) {
    autoSyncTimer = setInterval(runAutoSyncOnce, autoSyncConfig.intervalMs);
  }
  return autoSyncConfig;
};

export const fetchIisOnePage = async ({ sessionId, start = 0, pageSize = 50 } = {}) => {
  const session = getStoredSession(sessionId);
  if (!session) {
    return { ok: false, message: 'No stored session. Run "Load Listing" first to authenticate.' };
  }
  const { ajaxEndpoint, cookies } = session;
  const cookieHeader = buildCookieHeader(cookies);
  const pageReferer = session.pageUrl || ajaxEndpoint;
  const safePage = Math.max(1, Math.min(500, Number(pageSize) || 50));
  const safeStart = Math.max(0, Number(start) || 0);

  const pageData = await fetchDataTablePage(ajaxEndpoint, cookieHeader, safeStart, 1, safePage, pageReferer);
  const total = Number(
    pageData.recordsFiltered ?? pageData.iTotalDisplayRecords ??
    pageData.recordsTotal  ?? pageData.iTotalRecords ?? 0
  );
  const dataArray = pageData.data ?? pageData.aaData ?? [];
  const rows = dataArray.map(normalizeDataTableRow).filter(rowPassesDateFilter);
  return { ok: true, rows, total, totalOnIis: total, start: safeStart, pageSize: safePage };
};

export const fetchAllIisRows = async ({ sessionId } = {}) => {
  const session = getStoredSession(sessionId);
  if (!session) {
    return { ok: false, message: 'No stored session. Run "Load Listing" first to authenticate.' };
  }
  const { ajaxEndpoint, cookies } = session;
  const cookieHeader = buildCookieHeader(cookies);
  const pageReferer = session.pageUrl || ajaxEndpoint;

  // Probe total — use a smaller batch size to avoid the server closing on us
  const FETCH_BATCH = 250;
  const firstPage = await fetchDataTablePage(ajaxEndpoint, cookieHeader, 0, 1, FETCH_BATCH, pageReferer);
  const total = Number(firstPage.recordsFiltered ?? firstPage.iTotalDisplayRecords ?? firstPage.recordsTotal ?? firstPage.iTotalRecords ?? 0);
  if (total === 0) return { ok: true, rows: [], total: 0 };

  // Collect first-page rows
  const allRows = [];
  const firstData = firstPage.data ?? firstPage.aaData ?? [];
  for (const raw of firstData) {
    const row = normalizeDataTableRow(raw);
    if (rowPassesFilter(row)) allRows.push(row);
  }

  let start = firstData.length;
  let draw = 2;
  while (start < total) {
    await sleep(300); // brief pause — prevents server from closing TLS connection
    const page = await fetchDataTablePage(ajaxEndpoint, cookieHeader, start, draw++, FETCH_BATCH, pageReferer);
    const dataArray = page.data ?? page.aaData ?? [];
    if (!Array.isArray(dataArray) || dataArray.length === 0) break;
    for (const raw of dataArray) {
      const row = normalizeDataTableRow(raw);
      if (rowPassesFilter(row)) allRows.push(row);
    }
    start += dataArray.length;
  }
  return { ok: true, rows: allRows, total: allRows.length, totalOnIis: total };
};

export const getIisTransactionRecordStats = async () => {
  const [total, lastDoc] = await Promise.all([
    IISTransactionRecord.countDocuments({}),
    IISTransactionRecord.findOne().sort({ lastSyncedAt: -1 }).select('lastSyncedAt syncBatchId').lean(),
  ]);
  return {
    total,
    lastSyncedAt: lastDoc?.lastSyncedAt || null,
    lastBatchId: lastDoc?.syncBatchId || null,
  };
};

export const queryIisTransactionRecords = async ({ page = 1, pageSize = 25, search = '', sortField = 'iisNo', sortOrder = 'ascend' } = {}) => {
  const filter = search
    ? {
        $or: [
          { iisNo:              { $regex: search, $options: 'i' } },
          { companyDetails:     { $regex: search, $options: 'i' } },
          { transactionDetails: { $regex: search, $options: 'i' } },
          { sender:             { $regex: search, $options: 'i' } },
          { receiver:           { $regex: search, $options: 'i' } },
          { action:             { $regex: search, $options: 'i' } },
          { remarks:            { $regex: search, $options: 'i' } },
        ],
      }
    : {};

  const mongoSort = { [sortField]: sortOrder === 'descend' ? -1 : 1 };
  const isAll = pageSize === 0;
  const skip = isAll ? 0 : (Math.max(1, page) - 1) * pageSize;

  const query = IISTransactionRecord.find(filter).sort(mongoSort).skip(skip);
  if (!isAll) query.limit(pageSize);

  const [total, records] = await Promise.all([
    IISTransactionRecord.countDocuments(filter),
    query.lean(),
  ]);

  return { total, page, pageSize, records };
};

