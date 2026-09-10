// VERA model provider — a thin, dependency-free layer over two vendors.
//
//   • "gemini"    — Google Gemini. Has a real free tier; the default here.
//   • "anthropic" — Anthropic Claude. Requires a funded key.
//
// Both are called over their REST APIs with the runtime's global fetch rather
// than through a vendor SDK. Two SDKs for two ~40-line request shapes is a lot
// of dependency surface for a server that already ships Playwright.
//
// Security model:
//   • Keys come only from the server environment (config/env.js). They are never
//     returned to a caller, never logged, and never sent to the frontend — only
//     `safeStatus()` (booleans and a model name) leaves this module.
//   • The frontend must never call a model vendor directly. Only this file does.
//   • Provider errors are mapped to a small vocabulary of safe codes; the raw
//     vendor message is scrubbed of the key before it is used anywhere.

import { env } from '../config/env.js';
import { getVeraConfig } from './veraConfigService.js';

// The effective configuration: environment defaults overlaid with whatever an
// administrator saved in the VERA settings screen. Read synchronously from a
// cached snapshot, so the per-request guards stay free.
const cfg = () => getVeraConfig();

export const resolveProvider = () => cfg().provider;

export const resolveModel = () => cfg().model;

export const resolveTimeoutMs = () => cfg().timeoutMs;

/** Can VERA make a real model call right now? */
export const isOperational = () => Boolean(cfg().enabled && cfg().apiKey);

/**
 * UI-safe status. Carries no key material: for an environment-supplied key not
 * even a masked hint, since none of its characters may be reflected to a browser.
 */
export const safeStatus = () => {
  const config = cfg();
  return {
    enabled: config.enabled,
    provider: config.provider,
    providerLabel: config.provider === 'anthropic' ? 'Anthropic (Claude)' : 'Google Gemini',
    model: config.model,
    keyConfigured: Boolean(config.apiKey),
    keySource: config.keySource === 'environment'
      ? 'server environment'
      : config.keySource === 'database'
        ? 'encrypted database'
        : '',
    operational: isOperational(),
    deepDiveEnabled: config.deepDiveEnabled,
    actionsEnabled: config.actionsEnabled,
    publicChatEnabled: config.publicChatEnabled,
  };
};

/** Map a vendor/transport failure onto a safe code + user-facing message. */
export const sanitizeProviderError = (error, provider = resolveProvider()) => {
  const raw = String(error?.message || '');
  const status = error?.status || 0;
  let code = 'unknown';
  let message = 'The assistant service could not be reached. Please try again.';

  if (status === 401 || status === 403 || /api[_ -]?key|unauthenticated|permission_denied|invalid x-api-key/i.test(raw)) {
    code = 'auth_failed';
    message = 'The assistant service rejected its credentials. An administrator needs to check the server configuration.';
  } else if (/credit balance|billing|quota.*exceeded|insufficient/i.test(raw)) {
    code = 'billing';
    message = 'The assistant service is out of credit. An administrator needs to top up or switch providers.';
  } else if (status === 404 || /not found|model.*unavailable/i.test(raw)) {
    code = 'model_unavailable';
    message = 'The configured assistant model is unavailable.';
  } else if (status === 429 || /rate limit|resource_exhausted/i.test(raw)) {
    code = 'rate_limited';
    message = 'The assistant is handling too many requests right now. Please try again shortly.';
  } else if (/abort|timeout|timed out|ETIMEDOUT|ECONNRESET|fetch failed/i.test(raw)) {
    code = 'timeout';
    message = 'The assistant took too long to respond. Please try again.';
  }

  // Belt and braces: a key must never survive into a message we might surface.
  const scrub = (text) => {
    let out = text;
    for (const key of [cfg().apiKey, env.vera.anthropic.apiKey, env.vera.gemini.apiKey]) {
      if (key) out = out.split(key).join('****');
    }
    return out;
  };
  return { code, message: scrub(message), provider };
};

const withTimeout = (signal, timeoutMs) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  if (signal) signal.addEventListener('abort', () => controller.abort(), { once: true });
  return { signal: controller.signal, done: () => clearTimeout(timer) };
};

const failFrom = async (response) => {
  const body = await response.text().catch(() => '');
  const error = new Error(body.slice(0, 500) || `HTTP ${response.status}`);
  error.status = response.status;
  return error;
};

/**
 * One completion, normalized across vendors.
 * @returns {Promise<{text, inputTokens, outputTokens, provider, model}>}
 */
export const complete = async ({ system, prompt, signal } = {}) => {
  const conf = cfg();
  const provider = conf.provider;
  if (!conf.apiKey) {
    const error = new Error('not_configured');
    error.code = 'not_configured';
    throw error;
  }
  const { signal: timed, done } = withTimeout(signal, conf.timeoutMs);

  try {
    if (provider === 'gemini') {
      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(conf.model)}:generateContent`,
        {
          method: 'POST',
          signal: timed,
          headers: { 'x-goog-api-key': conf.apiKey, 'content-type': 'application/json' },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: String(prompt || '') }] }],
            systemInstruction: system ? { parts: [{ text: system }] } : undefined,
            generationConfig: {
              maxOutputTokens: conf.maxTokens,
              temperature: conf.temperature,
              // 2.5-series models spend the budget on hidden reasoning otherwise
              // and can return an empty candidate.
              thinkingConfig: { thinkingBudget: 0 },
            },
          }),
        },
      );
      if (!response.ok) throw await failFrom(response);
      const data = await response.json();
      const text = (data?.candidates?.[0]?.content?.parts || [])
        .map((part) => part.text || '')
        .join('')
        .trim();
      return {
        provider,
        model: conf.model,
        text,
        inputTokens: data?.usageMetadata?.promptTokenCount || 0,
        outputTokens: data?.usageMetadata?.candidatesTokenCount || 0,
      };
    }

    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      signal: timed,
      headers: {
        'x-api-key': conf.apiKey,
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: conf.model,
        max_tokens: conf.maxTokens,
        temperature: conf.temperature,
        system: system || undefined,
        messages: [{ role: 'user', content: String(prompt || '') }],
      }),
    });
    if (!response.ok) throw await failFrom(response);
    const data = await response.json();
    return {
      provider,
      model: conf.model,
      text: (data?.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim(),
      inputTokens: data?.usage?.input_tokens || 0,
      outputTokens: data?.usage?.output_tokens || 0,
    };
  } finally {
    done();
  }
};

/** Minimal round-trip that proves the key and model work. Admin diagnostics only. */
export const testConnection = async () => {
  const started = Date.now();
  try {
    const result = await complete({ prompt: 'Reply with the single word: OK' });
    return { ok: true, ...result, durationMs: Date.now() - started };
  } catch (error) {
    return { ok: false, ...sanitizeProviderError(error), durationMs: Date.now() - started };
  }
};
