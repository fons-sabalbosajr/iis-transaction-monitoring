// VERA's effective configuration: the server environment, overlaid with whatever
// an administrator has set in the Settings screen.
//
// Precedence, and why:
//   • API KEY — environment ALWAYS wins. A key in `.env` is deployment
//     configuration; a key typed into the UI is a convenience for an operator who
//     cannot reach the host. Letting the UI shadow the env key would mean a
//     stale database row could silently redirect traffic to a different account.
//     The DB key is used only when the env var for the selected provider is empty,
//     and only when it was saved FOR that provider.
//   • EVERYTHING ELSE — the database wins, because that is the point of the
//     settings screen. The env values become the defaults it starts from.
//
// The merged result is cached in-process and read synchronously, so the provider
// layer and the per-request guards stay cheap. `refreshVeraConfig()` reloads it;
// every write path calls it, and the server calls it once at boot.

import SystemConfig from '../models/SystemConfig.js';
import { env } from '../config/env.js';
import { decryptSecret, encryptSecret, isAvailable as canStoreSecrets, maskHint } from '../utils/secretBox.js';

export const VERA_CONFIG_KEY = 'vera_config';

// Fields an administrator may set, with their bounds. Anything not listed here is
// ignored on save, so a crafted request cannot introduce unknown config.
const NUMERIC_FIELDS = {
  maxTokens: { min: 128, max: 8192 },
  temperature: { min: 0, max: 1 },
  timeoutMs: { min: 5000, max: 120000 },
  userDailyLimit: { min: 0, max: 5000 },
  publicChatMax: { min: 0, max: 500 },
  maxHistoryTurns: { min: 0, max: 20 },
};

const BOOLEAN_FIELDS = ['enabled', 'deepDiveEnabled', 'actionsEnabled', 'publicChatEnabled'];

const clamp = (value, { min, max }) => Math.min(max, Math.max(min, value));

/** The shape the settings screen starts from when nothing has been saved yet. */
const defaultsFromEnv = () => ({
  enabled: env.vera.enabled,
  provider: env.vera.provider === 'anthropic' ? 'anthropic' : 'gemini',
  model: '',
  maxTokens: env.vera.gemini.maxTokens,
  temperature: env.vera.gemini.temperature,
  timeoutMs: env.vera.gemini.timeoutMs,
  userDailyLimit: env.vera.userDailyLimit,
  publicChatMax: env.vera.publicChatMax,
  maxHistoryTurns: env.vera.maxHistoryTurns,
  // VERA's own capabilities, each independently switchable. Deep dive and actions
  // are separate on purpose: reading live records and changing them are different
  // decisions, and an administrator may well want the first without the second.
  deepDiveEnabled: true,
  actionsEnabled: true,
  publicChatEnabled: true,
  // Encrypted fallback key, tagged with the provider it belongs to so switching
  // provider can never send a key to the wrong vendor.
  apiKeyEnc: '',
  apiKeyProvider: '',
  apiKeyHint: '',
});

let cached = null;

const envKeyFor = (provider) => (provider === 'anthropic' ? env.vera.anthropic.apiKey : env.vera.gemini.apiKey);
const envModelFor = (provider) => (provider === 'anthropic' ? env.vera.anthropic.model : env.vera.gemini.model);

/** Merge a stored document over the env defaults into the runtime shape. */
const merge = (stored) => {
  const base = defaultsFromEnv();
  const value = stored && typeof stored === 'object' ? stored : {};
  const provider = value.provider === 'anthropic' ? 'anthropic' : (value.provider === 'gemini' ? 'gemini' : base.provider);

  const merged = { ...base, ...value, provider };

  BOOLEAN_FIELDS.forEach((field) => {
    merged[field] = value[field] === undefined ? base[field] : Boolean(value[field]);
  });
  Object.entries(NUMERIC_FIELDS).forEach(([field, bounds]) => {
    const candidate = Number(value[field]);
    merged[field] = Number.isFinite(candidate) ? clamp(candidate, bounds) : base[field];
  });

  merged.model = String(merged.model || '').trim() || envModelFor(provider);

  // Resolve the operative key once, here, so nothing downstream reaches for it.
  const fromEnv = envKeyFor(provider);
  if (fromEnv) {
    merged.apiKey = fromEnv;
    merged.keySource = 'environment';
  } else if (merged.apiKeyEnc && merged.apiKeyProvider === provider) {
    const decrypted = decryptSecret(merged.apiKeyEnc);
    merged.apiKey = decrypted;
    // A key that will not decrypt (SECRET_ENCRYPTION_KEY changed or was removed)
    // must read as "not configured", not as a silent failure at call time.
    merged.keySource = decrypted ? 'database' : '';
  } else {
    merged.apiKey = '';
    merged.keySource = '';
  }

  return merged;
};

/**
 * The effective configuration, synchronously. Falls back to env-only until the
 * first load completes, so a request arriving during boot behaves sensibly
 * rather than throwing.
 */
export const getVeraConfig = () => cached || merge(null);

/** Reload from the database and replace the cached snapshot. */
export const refreshVeraConfig = async () => {
  try {
    const document = await SystemConfig.findOne({ key: VERA_CONFIG_KEY }).lean();
    cached = merge(document?.value);
  } catch {
    // Never let a settings read take VERA down; env defaults are a valid config.
    cached = merge(null);
  }
  return cached;
};

/**
 * Persist an administrator's changes.
 *
 * @param {object} patch    partial config from the settings form.
 * @param {string} apiKey   a newly typed key. Blank keeps whatever is stored.
 * @param {boolean} clearApiKey  drop the stored key entirely.
 * @returns {Promise<object>} the refreshed effective config.
 */
export const saveVeraConfig = async ({ patch = {}, apiKey = '', clearApiKey = false } = {}) => {
  const document = await SystemConfig.findOne({ key: VERA_CONFIG_KEY }).lean();
  const current = document?.value && typeof document.value === 'object' ? document.value : {};
  const next = { ...current };

  if (patch.provider === 'anthropic' || patch.provider === 'gemini') next.provider = patch.provider;
  if (patch.model !== undefined) next.model = String(patch.model || '').trim().slice(0, 120);
  BOOLEAN_FIELDS.forEach((field) => {
    if (patch[field] !== undefined) next[field] = Boolean(patch[field]);
  });
  Object.entries(NUMERIC_FIELDS).forEach(([field, bounds]) => {
    if (patch[field] === undefined || patch[field] === null || patch[field] === '') return;
    const candidate = Number(patch[field]);
    if (Number.isFinite(candidate)) next[field] = clamp(candidate, bounds);
  });

  if (clearApiKey) {
    next.apiKeyEnc = '';
    next.apiKeyProvider = '';
    next.apiKeyHint = '';
  } else if (String(apiKey || '').trim()) {
    if (!canStoreSecrets()) {
      const error = new Error('SECRET_ENCRYPTION_KEY is not set on the server, so an API key cannot be stored securely. Set the key in the server environment instead.');
      error.status = 400;
      throw error;
    }
    const secret = String(apiKey).trim();
    next.apiKeyEnc = encryptSecret(secret);
    // Tagged with the provider being saved, not the one previously stored.
    next.apiKeyProvider = next.provider === 'anthropic' ? 'anthropic' : 'gemini';
    next.apiKeyHint = maskHint(secret);
  }

  // The returned document is not used — refreshVeraConfig() re-reads and re-merges
  // so the cached snapshot and the response are guaranteed to agree.
  await SystemConfig.updateOne({ key: VERA_CONFIG_KEY }, { $set: { value: next } }, { upsert: true });

  return refreshVeraConfig();
};

/**
 * Everything the settings screen may see. Carries no key material — not the
 * ciphertext, not the plaintext, only the masked hint of a DB-stored key.
 */
export const veraConfigForUi = () => {
  const config = getVeraConfig();
  return {
    enabled: config.enabled,
    provider: config.provider,
    model: config.model,
    maxTokens: config.maxTokens,
    temperature: config.temperature,
    timeoutMs: config.timeoutMs,
    userDailyLimit: config.userDailyLimit,
    publicChatMax: config.publicChatMax,
    maxHistoryTurns: config.maxHistoryTurns,
    deepDiveEnabled: config.deepDiveEnabled,
    actionsEnabled: config.actionsEnabled,
    publicChatEnabled: config.publicChatEnabled,
    keyConfigured: Boolean(config.apiKey),
    keySource: config.keySource,
    // Only meaningful for a DB-stored key; an environment key must never have any
    // of its characters reflected back to a browser.
    keyHint: config.keySource === 'database' ? config.apiKeyHint : '',
    storedKeyProvider: config.apiKeyProvider || '',
    // Tells the UI whether to offer the key field at all.
    canStoreKey: canStoreSecrets(),
    envKeyPresent: {
      anthropic: Boolean(env.vera.anthropic.apiKey),
      gemini: Boolean(env.vera.gemini.apiKey),
    },
  };
};
