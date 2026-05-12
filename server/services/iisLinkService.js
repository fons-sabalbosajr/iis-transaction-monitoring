import http from 'node:http';
import https from 'node:https';
import { randomUUID } from 'node:crypto';

const DEFAULT_BASE_URL = 'https://iis.emb.gov.ph/embis/';
const DEFAULT_TARGET_PATH = '/embis/Dms/Table_Test/trans_monitoring';
const DEFAULT_TIMEOUT_MS = 60000;
const OTP_CHALLENGE_TTL_MS = 5 * 60 * 1000;

const USER_ENV_KEYS = [
  'IIS_USERNAME',
  'IIS_USER',
  'IIS_ACCOUNT_USERNAME',
  'IIS_ACCOUNT_USER',
  'IIS_ACCOUNTS_USERNAME',
  'IIS_ACCOUNTS_USER',
  'EMBIS_USERNAME',
  'EMBIS_USER'
];

const PASSWORD_ENV_KEYS = [
  'IIS_PASSWORD',
  'IIS_PASS',
  'IIS_ACCOUNT_PASSWORD',
  'IIS_ACCOUNT_PASS',
  'IIS_ACCOUNTS_PASSWORD',
  'IIS_ACCOUNTS_PASS',
  'EMBIS_PASSWORD',
  'EMBIS_PASS'
];

const firstEnv = (keys) => {
  const key = keys.find((item) => process.env[item]);
  return { key, value: key ? process.env[key] : '' };
};

const htmlDecode = (value = '') => String(value)
  .replace(/&nbsp;/g, ' ')
  .replace(/&amp;/g, '&')
  .replace(/&quot;/g, '"')
  .replace(/&#39;/g, "'")
  .replace(/&lt;/g, '<')
  .replace(/&gt;/g, '>')
  .trim();

const stripTags = (value = '') => htmlDecode(String(value).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' '));

const readAttrs = (source = '') => {
  const attrs = {};
  const regex = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g;
  let match;
  while ((match = regex.exec(source))) {
    attrs[match[1].toLowerCase()] = htmlDecode(match[2] ?? match[3] ?? match[4] ?? '');
  }
  return attrs;
};

const extractTitle = (html = '') => {
  const match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return match ? stripTags(match[1]) : '';
};

const looksLikeLoginPage = (html = '') => {
  const text = stripTags(html);
  if (/type\s*=\s*["']?password/i.test(html)) return true;
  if (/<form\b[\s\S]*?(auth\/login|\/login|login)[\s\S]*?<\/form>/i.test(html) && /\b(username|email|password|sign\s*in|log\s*in)\b/i.test(text)) return true;
  return /\b(log\s*in|sign\s*in)\b/i.test(text) && /\b(username|email)\b/i.test(text) && /\bpassword\b/i.test(text);
};
const looksLikeOtpPage = (html = '') => /security\/verifyotp|name\s*=\s*["']otp\[\]["']?|otp-input|one[ -]?time|verification code|checkpoint/i.test(html);

const parseJsonText = (text = '') => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

const truthyJsonValue = (value) => value === true || value === 1 || ['1', 'true', 'success', 'ok', 'valid'].includes(String(value || '').toLowerCase());
const falsyJsonValue = (value) => value === false || value === 0 || ['0', 'false', 'error', 'failed', 'invalid'].includes(String(value || '').toLowerCase());

const jsonSuccessState = (json) => {
  if (!json || typeof json !== 'object' || Array.isArray(json)) return null;
  for (const key of ['success', 'status', 'ok', 'valid', 'verified']) {
    if (Object.hasOwn(json, key)) {
      if (truthyJsonValue(json[key])) return true;
      if (falsyJsonValue(json[key])) return false;
    }
  }
  return null;
};

const jsonMessage = (json) => {
  if (!json || typeof json !== 'object') return '';
  return String(json.message || json.msg || json.error || json.description || '').trim();
};

const jsonRedirectUrl = (json, baseUrl) => {
  if (!json || typeof json !== 'object') return '';
  for (const key of ['redirect', 'redirect_url', 'redirectUrl', 'location', 'url', 'href']) {
    const value = json[key];
    if (typeof value !== 'string' || !value.trim() || /^javascript:/i.test(value)) continue;
    try {
      return new URL(value, baseUrl).toString();
    } catch { /* ignore malformed redirect candidates */ }
  }
  return '';
};

const basePathUrl = (baseUrl, path) => new URL(String(path || '').replace(/^\/+/, ''), baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`).toString();

const splitSetCookieHeader = (value = '') => String(value).split(/,(?=\s*[^;,\s]+=)/g).map((item) => item.trim()).filter(Boolean);

const otpChallenges = new Map();

const cleanupOtpChallenges = () => {
  const now = Date.now();
  for (const [challengeId, challenge] of otpChallenges.entries()) {
    if (challenge.expiresAt <= now) otpChallenges.delete(challengeId);
  }
};

const createOtpChallenge = (challenge) => {
  cleanupOtpChallenges();
  const challengeId = randomUUID();
  otpChallenges.set(challengeId, { ...challenge, expiresAt: Date.now() + OTP_CHALLENGE_TTL_MS });
  return challengeId;
};

const getOtpChallenge = (challengeId) => {
  cleanupOtpChallenges();
  return otpChallenges.get(challengeId) || null;
};

class CookieJar {
  constructor() {
    this.cookies = new Map();
    this.sequence = 0;
  }

  setFromHeaders(headers, responseUrl = '') {
    const setCookieHeader = typeof headers.get === 'function'
      ? headers.get('set-cookie')
      : headers?.['set-cookie'];
    const rawCookies = typeof headers.getSetCookie === 'function'
      ? headers.getSetCookie()
      : Array.isArray(setCookieHeader)
        ? setCookieHeader
        : splitSetCookieHeader(setCookieHeader || '');

    rawCookies.forEach((raw) => {
      const parts = String(raw).split(';').map((part) => part.trim()).filter(Boolean);
      const pair = parts[0] || '';
      const idx = pair.indexOf('=');
      if (idx <= 0) return;

      const name = pair.slice(0, idx).trim();
      const value = pair.slice(idx + 1).trim();
      const attrs = Object.fromEntries(parts.slice(1).map((part) => {
        const attrIdx = part.indexOf('=');
        return attrIdx === -1
          ? [part.toLowerCase(), true]
          : [part.slice(0, attrIdx).trim().toLowerCase(), part.slice(attrIdx + 1).trim()];
      }));

      let parsedUrl = null;
      try { parsedUrl = new URL(responseUrl); } catch { /* ignore malformed response URLs */ }
      const domain = String(attrs.domain || parsedUrl?.hostname || '').replace(/^\./, '').toLowerCase();
      const path = attrs.path || defaultCookiePath(parsedUrl?.pathname || '/');
      const key = `${name};${domain};${path}`;
      const expires = attrs.expires ? Date.parse(attrs.expires) : null;
      const maxAge = attrs['max-age'] != null ? Number(attrs['max-age']) : null;

      if ((Number.isFinite(maxAge) && maxAge <= 0) || (Number.isFinite(expires) && expires <= Date.now())) {
        this.cookies.delete(key);
        return;
      }

      this.cookies.set(key, {
        name,
        value,
        domain,
        path,
        hostOnly: !attrs.domain,
        expires: Number.isFinite(expires) ? expires : null,
        sequence: ++this.sequence
      });
    });
  }

  header(requestUrl = '', strategy = 'best') {
    let parsedUrl = null;
    try { parsedUrl = new URL(requestUrl); } catch { /* fall back to all cookies */ }
    const now = Date.now();
    const matches = [];

    for (const [key, cookie] of this.cookies.entries()) {
      if (cookie.expires && cookie.expires <= now) {
        this.cookies.delete(key);
        continue;
      }
      if (parsedUrl && !cookieMatchesUrl(cookie, parsedUrl, strategy)) continue;
      matches.push(cookie);
    }

    if (strategy === 'all') {
      return matches
        .sort((a, b) => b.path.length - a.path.length || b.sequence - a.sequence)
        .map((cookie) => `${cookie.name}=${cookie.value}`)
        .join('; ');
    }

    const matchesByName = new Map();
    for (const cookie of matches) {
      const existing = matchesByName.get(cookie.name);
      if (!existing
        || (strategy === 'legacy' && cookie.sequence > existing.sequence)
        || (strategy !== 'legacy' && (cookie.path.length > existing.path.length || (cookie.path.length === existing.path.length && cookie.sequence > existing.sequence)))) {
        matchesByName.set(cookie.name, cookie);
      }
    }

    return [...matchesByName.values()]
      .sort((a, b) => b.path.length - a.path.length || b.sequence - a.sequence)
      .map((cookie) => `${cookie.name}=${cookie.value}`)
      .join('; ');
  }
}

const defaultCookiePath = (pathname = '/') => {
  if (!pathname || pathname[0] !== '/') return '/';
  if (pathname === '/') return '/';
  const lastSlash = pathname.lastIndexOf('/');
  return lastSlash <= 0 ? '/' : pathname.slice(0, lastSlash + 1);
};

const cookieMatchesUrl = (cookie, parsedUrl, strategy = 'best') => {
  const hostname = parsedUrl.hostname.toLowerCase();
  const path = parsedUrl.pathname || '/';
  const domainMatches = cookie.hostOnly
    ? hostname === cookie.domain
    : hostname === cookie.domain || hostname.endsWith(`.${cookie.domain}`);
  if (!domainMatches) return false;
  if (strategy === 'legacy') return true;
  return path === cookie.path || path.startsWith(cookie.path.endsWith('/') ? cookie.path : `${cookie.path}/`);
};

const toHeaderValue = (value) => Array.isArray(value) ? value.join(', ') : value;

/** Snapshot a jar's cookies into a new, independent jar so sub-requests can't poison the caller's session. */
const forkJar = (source) => {
  const copy = new CookieJar();
  copy.sequence = source.sequence;
  for (const [k, v] of source.cookies.entries()) copy.cookies.set(k, { ...v });
  return copy;
};

const looksLikeSessionTimeout = (html = '') =>
  /Session Timeout|session has expired|Please Re-Login|Please Relogin/i.test(String(html));

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const browserPageHeaders = (referer = '') => ({
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Encoding': 'identity',
  'Cache-Control': 'no-cache',
  Pragma: 'no-cache',
  ...(referer ? { Referer: referer } : {})
});

const extractClientRedirects = (html = '', baseUrl = '') => {
  const urls = [];
  const add = (value) => {
    if (!value || /^javascript:/i.test(value)) return;
    try {
      const url = new URL(htmlDecode(value), baseUrl).toString();
      if (sameOrigin(url, baseUrl)) urls.push(url);
    } catch { /* ignore malformed redirect URLs */ }
  };
  for (const match of html.matchAll(/(?:window\.)?location(?:\.href)?\s*=\s*['"]([^'"]+)['"]/gi)) add(match[1]);
  for (const match of html.matchAll(/location\.replace\(\s*['"]([^'"]+)['"]\s*\)/gi)) add(match[1]);
  return unique(urls).slice(0, 4);
};

const warmIisSession = async ({ jar, status, referer = '', extraUrls = [], warnings }) => {
  const urls = unique([
    ...extraUrls,
    basePathUrl(status.baseUrl, 'security/checkpoint'),
    status.baseUrl,
    basePathUrl(status.baseUrl, 'dms'),
    basePathUrl(status.baseUrl, 'dms/documents')
  ]).filter((url) => sameOrigin(url, status.baseUrl));

  let lastReferer = referer || status.baseUrl;
  let accepted = 0;
  for (const url of urls) {
    try {
      const response = await requestText(url, {
        method: 'GET',
        headers: browserPageHeaders(lastReferer),
        cookieStrategy: 'all'
      }, jar);
      lastReferer = response.url || url;
      if (!looksLikeSessionTimeout(response.text) && !looksLikeLoginPage(response.text)) accepted += 1;
      extractClientRedirects(response.text, response.url || url).forEach((redirectUrl) => {
        if (!urls.includes(redirectUrl)) urls.push(redirectUrl);
      });
    } catch { /* continue warming remaining safe same-origin pages */ }
  }
  if (accepted) warnings.push(`Warmed IIS authenticated session through ${accepted} same-origin page${accepted === 1 ? '' : 's'}.`);
};

const requestText = async (url, options = {}, jar = new CookieJar(), redirectCount = 0) => {
  const currentUrl = new URL(url);
  const headers = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
    ...(options.headers || {})
  };
  const cookieHeader = jar.header(currentUrl.toString(), options.cookieStrategy || 'best');
  if (cookieHeader) headers.Cookie = cookieHeader;
  const body = options.body ? String(options.body) : undefined;
  if (body && !headers['Content-Length']) headers['Content-Length'] = Buffer.byteLength(body);
  const transport = currentUrl.protocol === 'https:' ? https : http;
  const timeoutMs = Number(process.env.IIS_LINK_TIMEOUT_MS || DEFAULT_TIMEOUT_MS);

  const response = await new Promise((resolve, reject) => {
    const request = transport.request(currentUrl, {
      method: options.method || 'GET',
      headers,
      timeout: timeoutMs
    }, (incoming) => {
      const chunks = [];
      incoming.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
      incoming.on('end', () => {
        resolve({
          status: incoming.statusCode || 0,
          ok: (incoming.statusCode || 0) >= 200 && (incoming.statusCode || 0) < 300,
          url,
          headers: incoming.headers,
          text: Buffer.concat(chunks).toString('utf8')
        });
      });
    });

    request.on('timeout', () => {
      const error = new Error(`IIS request timed out after ${timeoutMs}ms.`);
      error.code = 'IIS_REQUEST_TIMEOUT';
      request.destroy(error);
    });
    request.on('error', reject);
    if (body) request.write(body);
    request.end();
  });

  jar.setFromHeaders(response.headers, response.url);

  const location = toHeaderValue(response.headers.location);
  if ([301, 302, 303, 307, 308].includes(response.status) && location && redirectCount < 8) {
    const nextUrl = new URL(location, url).toString();
    const keepMethod = [307, 308].includes(response.status);
    return requestText(nextUrl, keepMethod ? options : { method: 'GET' }, jar, redirectCount + 1);
  }

  return response;
};

const extractForms = (html = '') => {
  const forms = [];
  const formRegex = /<form\b([^>]*)>([\s\S]*?)<\/form>/gi;
  let formMatch;
  while ((formMatch = formRegex.exec(html))) {
    const formAttrs = readAttrs(formMatch[1]);
    const fields = [];
    const inputRegex = /<input\b([^>]*)>/gi;
    let inputMatch;
    while ((inputMatch = inputRegex.exec(formMatch[2]))) {
      const attrs = readAttrs(inputMatch[1]);
      if (attrs.name) fields.push(attrs);
    }
    forms.push({ attrs: formAttrs, fields });
  }
  return forms;
};

const pickLoginForm = (html = '') => {
  const forms = extractForms(html);
  const scored = forms.map((form) => {
    const passwordField = form.fields.find((field) => /password/i.test(field.type || '') || /pass|pwd/i.test(field.name || ''));
    const usernameField = form.fields.find((field) => {
      const type = String(field.type || 'text').toLowerCase();
      if (['hidden', 'password', 'submit', 'button', 'checkbox', 'radio'].includes(type)) return false;
      return /user|email|login|account|uname|userid|username/i.test(field.name || '') || ['text', 'email'].includes(type);
    });
    return { form, usernameField, passwordField, score: (usernameField ? 1 : 0) + (passwordField ? 3 : 0) };
  }).sort((a, b) => b.score - a.score);
  return scored[0]?.score >= 3 ? scored[0] : null;
};

const pickOtpForm = (html = '') => {
  const forms = extractForms(html);
  return forms.find((form) => (
    /verifyotp/i.test(form.attrs.action || '')
    || form.fields.some((field) => /otp/i.test(field.name || ''))
  )) || null;
};

const safeLoginResult = (login = {}) => {
  const { responseText, ...safeLogin } = login;
  return safeLogin;
};

const submitLoginForm = async ({ baseUrl, baseResponse, username, password, jar }) => {
  const loginForm = pickLoginForm(baseResponse.text);
  if (!loginForm) return { attempted: false, submitted: false, message: 'No login form was detected on the base page.' };

  const method = String(loginForm.form.attrs.method || 'POST').toUpperCase();
  const action = new URL(loginForm.form.attrs.action || baseResponse.url || baseUrl, baseResponse.url || baseUrl).toString();
  const params = new URLSearchParams();

  loginForm.form.fields.forEach((field) => {
    const type = String(field.type || 'text').toLowerCase();
    if (['submit', 'button', 'image', 'file'].includes(type)) return;
    params.set(field.name, field.value || '');
  });
  params.set(loginForm.usernameField?.name || 'username', username);
  params.set(loginForm.passwordField?.name || 'password', password);

  const requestOptions = method === 'GET'
    ? { method: 'GET' }
    : {
        method,
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Referer: baseResponse.url || baseUrl
        },
        body: params.toString()
      };
  const submitUrl = method === 'GET' ? `${action}${action.includes('?') ? '&' : '?'}${params}` : action;
  const response = await requestText(submitUrl, requestOptions, jar);

  return {
    attempted: true,
    submitted: response.ok || [301, 302, 303].includes(response.status),
    status: response.status,
    url: response.url,
    title: extractTitle(response.text),
    usernameField: loginForm.usernameField?.name || '',
    passwordField: loginForm.passwordField?.name || '',
    formAction: action,
    otpRequired: looksLikeOtpPage(response.text),
    responseText: response.text
  };
};

const submitOtpForm = async ({ otp, otpResponse, jar, checkpointToken = '', baseUrl = '' }) => {
  const otpForm = pickOtpForm(otpResponse.text);
  if (!otpForm) return { submitted: false, message: 'No OTP verification form was detected.' };

  const method = String(otpForm.attrs.method || 'POST').toUpperCase();
  const action = new URL(otpForm.attrs.action || otpResponse.url, otpResponse.url).toString();
  const params = new URLSearchParams();
  const otpDigits = String(otp || '').replace(/\D/g, '');
  const otpFields = otpForm.fields.filter((field) => /otp/i.test(field.name || ''));
  let hasTokenField = false;

  otpForm.fields.forEach((field) => {
    const type = String(field.type || 'text').toLowerCase();
    if (['submit', 'button', 'image', 'file'].includes(type) || /otp/i.test(field.name || '')) return;
    if (field.name === 'token') hasTokenField = true;
    const value = (field.name === 'token' && !field.value && checkpointToken) ? checkpointToken : (field.value || '');
    params.append(field.name, value);
  });

  if (checkpointToken && !hasTokenField) params.set('token', checkpointToken);

  if (otpFields.length === 0 || (otpFields.length === 1 && /\[\]$/.test(otpFields[0].name || ''))) {
    const fieldName = otpFields[0]?.name || 'otp[]';
    [...otpDigits].forEach((digit) => params.append(fieldName, digit));
  } else if (otpFields.length === 1) {
    params.set(otpFields[0].name || 'otp', otpDigits);
  } else {
    otpFields.forEach((field, index) => params.append(field.name, otpDigits[index] || ''));
  }

  const origin = (() => {
    try { return new URL(action).origin; } catch { return ''; }
  })();

  const requestOptions = method === 'GET'
    ? { method: 'GET' }
    : {
        method,
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json, text/javascript, */*; q=0.01',
          'X-Requested-With': 'XMLHttpRequest',
          ...(origin ? { Origin: origin } : {}),
          Referer: otpResponse.url
        },
        body: params.toString()
      };
  const submitUrl = method === 'GET' ? `${action}${action.includes('?') ? '&' : '?'}${params}` : action;
  const response = await requestText(submitUrl, requestOptions, jar);
  const json = parseJsonText(response.text);
  const successState = jsonSuccessState(json);
  const redirectUrl = successState === true ? jsonRedirectUrl(json, response.url || baseUrl || otpResponse.url) : '';
  const landingResponse = redirectUrl
    ? await requestText(redirectUrl, { method: 'GET' }, jar)
    : null;
  const submitted = successState === null
    ? response.ok && !looksLikeOtpPage(response.text)
    : response.ok && successState;

  return {
    submitted,
    status: response.status,
    url: response.url,
    title: extractTitle(response.text),
    message: jsonMessage(json),
    redirectUrl,
    landing: landingResponse
      ? {
          status: landingResponse.status,
          url: landingResponse.url,
          title: extractTitle(landingResponse.text),
          loginPageDetected: looksLikeLoginPage(landingResponse.text),
          otpPageDetected: looksLikeOtpPage(landingResponse.text)
        }
      : null,
    otpRequired: looksLikeOtpPage(response.text) || successState === false,
    responseText: response.text
  };
};

const uniqueHeader = (label, index, seen) => {
  const base = stripTags(label) || `Column ${index + 1}`;
  let key = base;
  let suffix = 2;
  while (seen.has(key)) {
    key = `${base} ${suffix}`;
    suffix += 1;
  }
  seen.add(key);
  return key;
};

const extractTables = (html = '', limit = 25) => {
  const tables = [];
  const tableRegex = /<table\b[^>]*>([\s\S]*?)<\/table>/gi;
  let tableMatch;
  while ((tableMatch = tableRegex.exec(html))) {
    const tableHtml = tableMatch[1];
    const rowMatches = [...tableHtml.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map((match) => match[1]);
    if (rowMatches.length === 0) continue;

    const firstHeaderCells = [...rowMatches[0].matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/gi)].map((match) => match[1]);
    const firstDataCells = [...rowMatches[0].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((match) => match[1]);
    const headerSource = firstHeaderCells.length > 0 ? firstHeaderCells : firstDataCells.map((_, index) => `Column ${index + 1}`);
    const seen = new Set();
    const headers = headerSource.map((cell, index) => uniqueHeader(cell, index, seen));
    const dataRows = firstHeaderCells.length > 0 ? rowMatches.slice(1) : rowMatches;

    const rows = dataRows.map((rowHtml) => {
      const cells = [...rowHtml.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((match) => stripTags(match[1]));
      if (cells.length === 0) return null;
      return Object.fromEntries(headers.map((header, index) => [header, cells[index] || '']));
    }).filter(Boolean);

    tables.push({ headers, rowCount: rows.length, previewRows: rows.slice(0, limit) });
  }
  return tables;
};

const candidateUrl = (value = '', pageUrl = '') => {
  const raw = htmlDecode(String(value || '').trim()).replace(/^['"`]|['"`]$/g, '');
  if (!raw || /^#|^javascript:|^mailto:|^tel:/i.test(raw)) return '';
  if (/\.(css|js|png|jpe?g|gif|svg|ico|woff2?|ttf|map)(\?|$)/i.test(raw)) return '';
  try {
    return new URL(raw, pageUrl).toString();
  } catch {
    return '';
  }
};

const sameOrigin = (left = '', right = '') => {
  try {
    return new URL(left).origin === new URL(right).origin;
  } catch {
    return false;
  }
};

const unique = (items = []) => [...new Set(items.filter(Boolean))];

const extractScriptSources = (html = '', pageUrl = '') => {
  const sources = [];
  for (const match of html.matchAll(/<script\b[^>]*\bsrc\s*=\s*['"]([^'"]+)['"][^>]*>/gi)) {
    try {
      const url = new URL(htmlDecode(match[1]), pageUrl).toString();
      if (sameOrigin(url, pageUrl)) sources.push(url);
    } catch { /* ignore malformed script src */ }
  }
  return unique(sources).slice(0, 12);
};

const extractCsrfParams = (html = '') => {
  const params = new URLSearchParams();
  for (const match of html.matchAll(/<meta\b[^>]*(?:name|property)\s*=\s*['"]([^'"]*(?:csrf|token)[^'"]*)['"][^>]*\bcontent\s*=\s*['"]([^'"]+)['"][^>]*>/gi)) {
    params.set(match[1], htmlDecode(match[2]));
  }
  for (const match of html.matchAll(/<input\b[^>]*\bname\s*=\s*['"]([^'"]*(?:csrf|token)[^'"]*)['"][^>]*\bvalue\s*=\s*['"]([^'"]+)['"][^>]*>/gi)) {
    params.set(match[1], htmlDecode(match[2]));
  }
  return params;
};

const buildDataTablesParams = (limit, html = '') => {
  const length = Math.min(100, Math.max(1, Number(limit) || 25));
  const params = extractCsrfParams(html);
  params.set('draw', '1');
  params.set('start', '0');
  params.set('length', String(length));
  params.set('order[0][column]', '0');
  params.set('order[0][dir]', 'desc');
  params.set('columns[0][data]', '0');
  params.set('columns[0][name]', '');
  params.set('columns[0][searchable]', 'true');
  params.set('columns[0][orderable]', 'true');
  params.set('search[value]', '');
  params.set('search[regex]', 'false');
  params.set('sEcho', '1');
  params.set('iDisplayStart', '0');
  params.set('iDisplayLength', String(length));
  return params;
};

const extractAjaxCandidates = (html = '', pageUrl = '', baseUrl = '') => {
  const candidates = new Set();
  const add = (value, base = pageUrl || baseUrl) => {
    const url = candidateUrl(value, base);
    if (url) candidates.add(url);
  };

  for (const match of html.matchAll(/\bajax\s*:\s*(?:\{[\s\S]{0,600}?\burl\s*:\s*)?['"`]([^'"`]+)['"`]/gi)) add(match[1]);
  for (const match of html.matchAll(/\bajax\s*:\s*(?:\{[\s\S]{0,600}?\burl\s*:\s*)?(?:base_url|baseUrl)\s*\+\s*['"]([^'"]+)['"]/gi)) add(match[1].replace(/^\/+/, ''), basePathUrl(baseUrl || pageUrl, '/'));
  for (const match of html.matchAll(/\burl\s*:\s*(?:base_url|baseUrl)\s*\+\s*['"]([^'"]+)['"]/gi)) add(match[1].replace(/^\/+/, ''), basePathUrl(baseUrl || pageUrl, '/'));
  for (const match of html.matchAll(/\$\.(?:get|post|getJSON)\s*\(\s*['"`]([^'"`]+)['"`]/gi)) add(match[1]);
  for (const match of html.matchAll(/\$\.(?:get|post|getJSON)\s*\(\s*(?:base_url|baseUrl)\s*\+\s*['"]([^'"]+)['"]/gi)) add(match[1].replace(/^\/+/, ''), basePathUrl(baseUrl || pageUrl, '/'));
  for (const match of html.matchAll(/\burl\s*:\s*['"`]([^'"`]*(?:trans|monitor|document|dms|datatable|list|get)[^'"`]*)['"`]/gi)) add(match[1]);
  for (const match of html.matchAll(/\b(?:data-url|href|action)\s*=\s*['"]([^'"]*(?:trans|monitor|document|dms|datatable|list|get)[^'"]*)['"]/gi)) add(match[1]);
  for (const match of html.matchAll(/\b(?:base_url|baseUrl)\s*\+\s*['"]([^'"]+)['"]/gi)) add(match[1].replace(/^\/+/, ''), basePathUrl(baseUrl || pageUrl, '/'));

  const targetBase = String(pageUrl || '').replace(/\/?(?:index\.php)?\/?$/, '');
  [
    pageUrl,
    `${targetBase}/list`,
    `${targetBase}/data`,
    `${targetBase}/ajax`,
    `${targetBase}/datatable`,
    `${targetBase}/getData`,
    `${targetBase}/get_data`,
    `${targetBase}/ajax_list`,
    `${targetBase}/load`
  ].forEach((url) => add(url));

  return [...candidates].slice(0, 24);
};

const toPlainRow = (row) => {
  if (Array.isArray(row)) return Object.fromEntries(row.map((value, index) => [`Column ${index + 1}`, stripTags(value)]));
  if (row && typeof row === 'object') return Object.fromEntries(Object.entries(row).map(([key, value]) => [key, typeof value === 'string' ? stripTags(value) : value]));
  return null;
};

const extractJsonTable = (text = '', limit = 25) => {
  const json = parseJsonText(text);
  if (!json) return null;
  const arrays = [];
  const visit = (value, depth = 0) => {
    if (depth > 5 || !value) return;
    if (Array.isArray(value)) {
      if (value.length && (Array.isArray(value[0]) || typeof value[0] === 'object')) arrays.push(value);
      return;
    }
    if (typeof value === 'object') Object.values(value).forEach((child) => visit(child, depth + 1));
  };
  visit(json);
  const rows = (arrays.sort((a, b) => b.length - a.length)[0] || []).map(toPlainRow).filter(Boolean);
  if (!rows.length) return null;
  const headers = [...new Set(rows.flatMap((row) => Object.keys(row)))];
  return {
    headers,
    rowCount: Number(json.recordsTotal || json.recordsFiltered || json.total || rows.length),
    previewRows: rows.slice(0, limit)
  };
};

const collectAjaxCandidates = async ({ html, pageUrl, status, jar, warnings, cookieStrategy = 'best' }) => {
  const scriptSources = extractScriptSources(html, pageUrl);
  const candidateSet = new Set(extractAjaxCandidates(html, pageUrl, status.baseUrl));
  const scannedScripts = [];

  for (const scriptUrl of scriptSources) {
    try {
      // Use a forked jar so session cookies from script responses can't overwrite the live session.
      const response = await requestText(scriptUrl, {
        method: 'GET',
        headers: {
          Accept: 'application/javascript, text/javascript, */*; q=0.01',
          Referer: pageUrl
        },
        cookieStrategy
      }, forkJar(jar));
      if (!response.ok || !response.text || looksLikeSessionTimeout(response.text)) continue;
      scannedScripts.push(response.url);
      extractAjaxCandidates(response.text, pageUrl, status.baseUrl).forEach((url) => candidateSet.add(url));
    } catch { /* keep scanning other linked scripts */ }
  }

  if (scannedScripts.length) warnings.push(`Scanned ${scannedScripts.length} IIS script file(s) for transaction data endpoints.`);
  return { candidates: [...candidateSet].slice(0, 30), scannedScripts };
};

const fetchAjaxTable = async ({ html, pageUrl, status, jar, limit, warnings, cookieStrategy = 'best' }) => {
  const { candidates, scannedScripts } = await collectAjaxCandidates({ html, pageUrl, status, jar, warnings, cookieStrategy });
  const tableLimit = Math.min(100, Math.max(1, Number(limit) || 25));
  const debugResponses = [];

  const ajaxHeaders = {
    Accept: 'application/json, text/javascript, */*; q=0.01',
    'X-Requested-With': 'XMLHttpRequest',
    'Accept-Encoding': 'identity',
    Origin: new URL(pageUrl).origin,
    'Sec-Fetch-Site': 'same-origin',
    'Sec-Fetch-Mode': 'cors',
    'Sec-Fetch-Dest': 'empty',
    Referer: pageUrl
  };
  const dataTablesParams = buildDataTablesParams(limit, html).toString();

  const recordDebug = (response, method) => {
    if (debugResponses.length >= 8) return;
    const seenKey = `${method}:${response.url}`;
    if (debugResponses.some((d) => d._key === seenKey)) return;
    const rawType = String(response.headers?.['content-type'] || '');
    const contentType = rawType.split(';')[0].trim();
    const text = response.text || '';
    const isTimeout = looksLikeSessionTimeout(text);
    debugResponses.push({
      _key: seenKey,
      method,
      url: response.url,
      status: response.status,
      contentType,
      sessionTimeout: isTimeout,
      looksJson: !isTimeout && (/json|javascript/i.test(rawType) || /^\s*[\[{]/.test(text)),
      sample: isTimeout ? 'IIS rejected this endpoint request as an expired session. The loader will keep the main authenticated page session isolated and continue probing other candidates.' : text.slice(0, 600).trim()
    });
  };

  for (const url of candidates.slice(0, 20)) {
    // Skip plain GET on the page URL — it was already fetched as the target page (HTML)
    const isPageUrl = url === pageUrl;

    const attempts = isPageUrl
      ? [
          // POST with DataTables params: many CodeIgniter apps respond with JSON to their own URL when posted to
          ['POST', url, { ...ajaxHeaders, 'Content-Type': 'application/x-www-form-urlencoded' }, dataTablesParams]
        ]
      : [
          ['GET', url, ajaxHeaders, null],
          ['GET', `${url}${url.includes('?') ? '&' : '?'}${dataTablesParams}`, ajaxHeaders, null],
          ['POST', url, { ...ajaxHeaders, 'Content-Type': 'application/x-www-form-urlencoded' }, dataTablesParams]
        ];

    for (const [method, reqUrl, reqHeaders, body] of attempts) {
      try {
        // Use a forked jar so a session-timeout Set-Cookie from one probe can't poison the next.
        const response = await requestText(reqUrl, { method, headers: reqHeaders, body: body || undefined, cookieStrategy }, forkJar(jar));
        recordDebug(response, method);
        if (looksLikeSessionTimeout(response.text)) continue; // don't bother parsing; session was rejected
        const table = extractJsonTable(response.text, tableLimit);
        if (table) {
          warnings.push(`Loaded transaction rows from IIS AJAX endpoint: ${response.url}`);
          return { table, endpoint: response.url, status: response.status, candidates, scannedScripts, debugResponses };
        }
      } catch { /* try the next candidate */ }
    }
  }
  return { table: null, endpoint: '', status: null, candidates, scannedScripts, debugResponses };
};

export const getIisLinkStatus = () => {
  const username = firstEnv(USER_ENV_KEYS);
  const password = firstEnv(PASSWORD_ENV_KEYS);
  const baseUrl = process.env.IIS_BASE_URL || process.env.EMBIS_BASE_URL || process.env.IIS_ACCOUNTS_API_URL || DEFAULT_BASE_URL;
  const targetUrl = process.env.IIS_TRANSACTIONS_URL || process.env.IIS_TRANSACTIONS_API_URL || new URL(process.env.IIS_TRANSACTIONS_PATH || DEFAULT_TARGET_PATH, baseUrl).toString();
  // pageUrl is the human-navigable HTML page (the Referer for AJAX calls and the Playwright nav target).
  // It differs from targetUrl which is the DataTables server-side AJAX endpoint.
  const pageUrl = process.env.IIS_TRANSACTIONS_PAGE_URL || new URL('dms/documents/trans-monitoring', baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`).toString();

  return {
    baseUrl,
    targetUrl,
    pageUrl,
    credentialsConfigured: Boolean(username.value && password.value),
    credentialKeys: {
      username: username.key || null,
      password: password.key || null
    },
    acceptedCredentialKeys: {
      username: USER_ENV_KEYS,
      password: PASSWORD_ENV_KEYS
    }
  };
};

const loadTargetListing = async ({ status, jar, base, login, limit, warnings }) => {
  let targetResponse = null;
  let targetJar = jar;
  let cookieStrategy = 'best';
  const targetAttempts = ['all', 'best', 'legacy'];

  for (const strategy of targetAttempts) {
    const attemptJar = forkJar(jar);
    const response = await requestText(status.targetUrl, {
      method: 'GET',
      headers: browserPageHeaders(status.baseUrl),
      cookieStrategy: strategy
    }, attemptJar);
    const timedOut = looksLikeSessionTimeout(response.text);
    if (!targetResponse || (!timedOut && response.ok)) {
      targetResponse = response;
      targetJar = attemptJar;
      cookieStrategy = strategy;
    }
    if (response.ok && !timedOut && !looksLikeLoginPage(response.text) && !looksLikeOtpPage(response.text)) break;
  }

  const targetTimedOut = looksLikeSessionTimeout(targetResponse.text);
  const targetLooksLogin = targetTimedOut || looksLikeLoginPage(targetResponse.text) || looksLikeOtpPage(targetResponse.text);
  let tables = extractTables(targetResponse.text, Math.min(100, Math.max(1, Number(limit) || 25)));
  let ajaxResult = { table: null, endpoint: '', status: null, candidates: [], scannedScripts: [], debugResponses: [] };

  if (targetResponse.ok && !targetLooksLogin && tables.length === 0) {
    const settleMs = Math.min(5000, Math.max(0, Number(process.env.IIS_LINK_PAGE_SETTLE_MS || 1500)));
    if (settleMs) await delay(settleMs);
    ajaxResult = await fetchAjaxTable({ html: targetResponse.text, pageUrl: targetResponse.url, status, jar: targetJar, limit, warnings, cookieStrategy });
    if (ajaxResult.table) tables = [ajaxResult.table];
  }

  const primaryTable = tables.sort((a, b) => b.rowCount - a.rowCount)[0] || { headers: [], rowCount: 0, previewRows: [] };

  if (targetTimedOut) warnings.push('IIS returned a session-timeout response while loading the transaction page after trying multiple authenticated cookie modes. The OTP was accepted, but IIS did not promote this backend session for the DMS transaction page.');
  else if (targetLooksLogin) warnings.push('The transaction page still requires IIS authentication after login. Complete OTP verification or refresh the IIS session.');
  if (tables.length === 0 && !targetLooksLogin) warnings.push('Connected to the target page, but no table data was detected from the page, linked scripts, or common IIS DataTables endpoints.');

  return {
    ok: targetResponse.ok && !targetLooksLogin,
    connected: targetResponse.ok && !targetLooksLogin,
    message: targetResponse.ok && !targetLooksLogin ? 'IIS transaction page loaded.' : 'IIS transaction page could not be loaded as an authenticated page.',
    ...status,
    base,
    login: safeLoginResult(login),
    target: {
      status: targetResponse.status,
      url: targetResponse.url,
      title: extractTitle(targetResponse.text),
      sessionTimeout: targetTimedOut,
      cookieStrategy,
      loginPageDetected: targetLooksLogin,
      ajaxEndpoint: ajaxResult.endpoint,
      ajaxStatus: ajaxResult.status,
      ajaxCandidates: ajaxResult.candidates,
      scannedScripts: ajaxResult.scannedScripts,
      ajaxDebugResponses: ajaxResult.debugResponses,
      tableCount: tables.length,
      rowCount: primaryTable.rowCount,
      headers: primaryTable.headers,
      previewRows: primaryTable.previewRows
    },
    warnings
  };
};

export const probeIisTransactionListing = async ({ limit = 25, challengeId = '', otp = '' } = {}) => {
  const status = getIisLinkStatus();
  const username = firstEnv(USER_ENV_KEYS).value;
  const password = firstEnv(PASSWORD_ENV_KEYS).value;
  const warnings = [];

  if (!status.credentialsConfigured) {
    return {
      ok: false,
      connected: false,
      message: 'IIS credentials are not configured in the backend environment.',
      ...status,
      warnings
    };
  }

  try {
    if (challengeId) {
      const challenge = getOtpChallenge(challengeId);
      if (!challenge) {
        return {
          ok: false,
          connected: false,
          needsOtp: true,
          message: 'The IIS OTP session expired. Start the IIS load again to request a new OTP.',
          ...status,
          base: { status: null, title: '' },
          target: { status: null, tableCount: 0, rowCount: 0, headers: [], previewRows: [] },
          warnings: ['OTP sessions are kept for 5 minutes for security.']
        };
      }

      if (!String(otp || '').trim()) {
        return {
          ok: false,
          connected: false,
          needsOtp: true,
          challengeId,
          message: 'IIS requires OTP verification before the transaction listing can be loaded.',
          ...status,
          base: challenge.base,
          login: challenge.login,
          target: { status: null, tableCount: 0, rowCount: 0, headers: [], previewRows: [] },
          warnings: ['Enter the OTP sent by IIS, then click Verify & Load.']
        };
      }

      const otpLogin = await submitOtpForm({ otp, otpResponse: challenge.otpResponse, jar: challenge.jar, checkpointToken: challenge.checkpointToken || '', baseUrl: status.baseUrl });
      const login = {
        ...challenge.login,
        otpSubmitted: otpLogin.submitted,
        otpStatus: otpLogin.status,
        otpUrl: otpLogin.url,
        otpRedirectUrl: otpLogin.redirectUrl,
        otpLanding: otpLogin.landing,
        otpRequired: otpLogin.otpRequired
      };
      if (!otpLogin.submitted || otpLogin.otpRequired) {
        return {
          ok: false,
          connected: false,
          needsOtp: true,
          challengeId,
          message: otpLogin.message || 'The IIS OTP was not accepted. Check the code and try again before it expires.',
          ...status,
          base: challenge.base,
          login,
          target: { status: null, tableCount: 0, rowCount: 0, headers: [], previewRows: [] },
          warnings: ['IIS still returned the OTP checkpoint page after verification.']
        };
      }

      await warmIisSession({
        jar: challenge.jar,
        status,
        referer: otpLogin.url || challenge.login?.url || status.baseUrl,
        extraUrls: unique([
          otpLogin.redirectUrl,
          otpLogin.landing?.url,
          ...extractClientRedirects(otpLogin.responseText || '', otpLogin.url || status.baseUrl)
        ]),
        warnings
      });

      otpChallenges.delete(challengeId);
      warnings.push('IIS OTP verification was accepted.');
      return loadTargetListing({ status, jar: challenge.jar, base: challenge.base, login, limit, warnings });
    }

    const jar = new CookieJar();
    const baseResponse = await requestText(status.baseUrl, { method: 'GET' }, jar);
    const base = {
      status: baseResponse.status,
      title: extractTitle(baseResponse.text),
      loginPageDetected: looksLikeLoginPage(baseResponse.text)
    };
    const login = looksLikeLoginPage(baseResponse.text)
      ? await submitLoginForm({ baseUrl: status.baseUrl, baseResponse, username, password, jar })
      : { attempted: false, submitted: false, message: 'Base page did not look like a login page.' };

    if (login.otpRequired || looksLikeOtpPage(login.responseText || '')) {
      const checkpointText = login.responseText || '';

      // Extract the checkpoint token embedded in the page JavaScript
      const tokenMatch = checkpointText.match(/var\s+checkpointToken\s*=\s*['"]([^'"]+)['"]/);
      const checkpointToken = tokenMatch ? tokenMatch[1] : '';

      // Extract masked email address shown on the checkpoint page
      const maskedEmailMatch = checkpointText.match(/registered email address[^<]*<strong>([^<]+)<\/strong>/i);
      const maskedEmail = maskedEmailMatch ? maskedEmailMatch[1] : '';

      // Automatically trigger OTP email delivery (IIS does NOT send OTP automatically on login)
      if (checkpointToken) {
        try {
          const sendOtpUrl = basePathUrl(status.baseUrl, 'security/sendotp');
          const sendParams = new URLSearchParams({ token: checkpointToken, type: 'email' });
          const origin = new URL(sendOtpUrl).origin;
          await requestText(sendOtpUrl, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/x-www-form-urlencoded',
              Accept: 'application/json, text/javascript, */*; q=0.01',
              'X-Requested-With': 'XMLHttpRequest',
              Origin: origin,
              Referer: login.url || status.baseUrl
            },
            body: sendParams.toString()
          }, jar);
        } catch { /* non-critical: OTP send failure does not block the challenge flow */ }
      }

      const safeLogin = safeLoginResult(login);
      const otpMessage = maskedEmail
        ? `An OTP was sent to ${maskedEmail}. Enter the 4-digit code below.`
        : 'IIS requires OTP verification. Enter the OTP from your registered IIS email.';

      const newChallengeId = createOtpChallenge({
        jar,
        status,
        base,
        login: safeLogin,
        checkpointToken,
        otpResponse: { status: login.status, url: login.url, text: checkpointText }
      });
      return {
        ok: false,
        connected: false,
        needsOtp: true,
        challengeId: newChallengeId,
        message: otpMessage,
        maskedEmail,
        ...status,
        base,
        login: safeLogin,
        target: { status: null, tableCount: 0, rowCount: 0, headers: [], previewRows: [] },
        warnings: [maskedEmail ? `OTP sent to ${maskedEmail}.` : 'Enter the OTP sent by IIS, then click Verify & Load.']
      };
    }

    return loadTargetListing({ status, jar, base, login, limit, warnings });
  } catch (err) {
    return {
      ok: false,
      connected: false,
      message: err.message || String(err),
      errorCode: err.code || err.name || 'ERROR',
      ...status,
      base: { status: null, title: '', error: err.message },
      target: { status: null, tableCount: 0, rowCount: 0, headers: [], previewRows: [] },
      warnings: [`${err.name || 'Error'}: ${err.message}`]
    };
  }
};