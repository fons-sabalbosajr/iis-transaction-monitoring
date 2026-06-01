const LEGACY_STORAGE_PREFIX = 'embr3.secure.';
const LEGACY_SESSION_STORAGE_PREFIX = 'embr3.secure.session.';
const LEGACY_SESSION_KEY_NAME = 'embr3.session.cryptoKey';
const STORAGE_PREFIX  = '__x.';
const SESSION_STORAGE_PREFIX = '__y.';
const SESSION_KEY_NAME = '__z.3f6a9d2b8c1e4f70';
const ALGO_AES = 1; // AES-GCM  (HTTPS / secure context)
const ALGO_XOR = 2; // XOR+IV   (HTTP fallback — per-session random key)

const encoder = new TextEncoder();
const decoder = new TextDecoder();

// crypto.subtle requires HTTPS or localhost (secure context).
// crypto.getRandomValues works everywhere.
const isSubtle = typeof crypto !== 'undefined' && !!crypto?.subtle;

const toBase64  = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const fromBase64 = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

const hashKey = (value) => {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
};

const storageKey = (prefix, key) => `${prefix}${hashKey(`${prefix}:${key}`)}`;
const localKey = (key) => storageKey(STORAGE_PREFIX, key);
const sessionKey = (key) => storageKey(SESSION_STORAGE_PREFIX, key);
const legacyLocalKey = (key) => `${LEGACY_STORAGE_PREFIX}${key}`;
const legacySessionKey = (key) => `${LEGACY_SESSION_STORAGE_PREFIX}${key}`;

const packPayload = (version, iv, value) => `_${version}_${toBase64(iv)}_${toBase64(value)}`;
const unpackPayload = (stored) => {
  if (stored?.startsWith('_')) {
    const [, version, iv, value] = stored.split('_');
    return { version: Number(version), iv, value };
  }
  const payload = JSON.parse(stored);
  return payload.plain !== undefined
    ? { version: payload.version, plain: payload.plain }
    : { version: payload.version, iv: payload.iv, value: payload.value };
};

const keyWrapMaterial = () => encoder.encode(`${location.host}|${navigator.userAgent}|embr3-storage`);
const xorWithWrapMaterial = (data, iv) => {
  const wrapKey = keyWrapMaterial();
  const out = new Uint8Array(data.length);
  for (let i = 0; i < data.length; i++) out[i] = data[i] ^ wrapKey[i % wrapKey.length] ^ iv[i % iv.length];
  return out;
};
const wrapRawKey = (rawKey) => {
  const iv = crypto.getRandomValues(new Uint8Array(16));
  return packPayload(1, iv, xorWithWrapMaterial(rawKey, iv));
};
const unwrapRawKey = (stored) => {
  const payload = unpackPayload(stored);
  return xorWithWrapMaterial(fromBase64(payload.value), fromBase64(payload.iv));
};

/* Per-session random key stored in sessionStorage (survives page refresh,
   cleared when the browser tab closes). Works on HTTP too. */
const getOrCreateRawKey = () => {
  const ex = sessionStorage.getItem(SESSION_KEY_NAME);
  if (ex) {
    try { return unwrapRawKey(ex); } catch {
      try {
        const legacy = fromBase64(ex);
        sessionStorage.setItem(SESSION_KEY_NAME, wrapRawKey(legacy));
        return legacy;
      } catch {
        sessionStorage.removeItem(SESSION_KEY_NAME);
      }
    }
  }
  const legacyEx = sessionStorage.getItem(LEGACY_SESSION_KEY_NAME);
  if (legacyEx) {
    try {
      const legacy = unwrapRawKey(legacyEx);
      sessionStorage.setItem(SESSION_KEY_NAME, wrapRawKey(legacy));
      sessionStorage.removeItem(LEGACY_SESSION_KEY_NAME);
      return legacy;
    } catch {
      sessionStorage.removeItem(LEGACY_SESSION_KEY_NAME);
    }
  }
  const k = crypto.getRandomValues(new Uint8Array(32));
  sessionStorage.setItem(SESSION_KEY_NAME, wrapRawKey(k));
  return k;
};

const getAesKey = () =>
  crypto.subtle.importKey('raw', getOrCreateRawKey(), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);

/* XOR every byte of data with key (cycling). Combined with a random IV
   that is XOR'd into the key first, this is effectively a per-item
   stream cipher — sufficient to prevent plain-text reads in DevTools. */
const xorBytes = (data, key) => {
  const out = new Uint8Array(data.length);
  for (let i = 0; i < data.length; i++) out[i] = data[i] ^ key[i % key.length];
  return out;
};
const deriveXorKey = (rawKey, iv) => {
  const dk = new Uint8Array(rawKey.length);
  for (let i = 0; i < rawKey.length; i++) dk[i] = rawKey[i] ^ iv[i % iv.length];
  return dk;
};

const encryptSync = (value) => {
  const rawKey = getOrCreateRawKey();
  const iv = crypto.getRandomValues(new Uint8Array(16));
  const enc = xorBytes(encoder.encode(JSON.stringify(value)), deriveXorKey(rawKey, iv));
  return packPayload(ALGO_XOR, iv, enc);
};

const decryptSync = (stored) => {
  const p = unpackPayload(stored);
  if (p.version === 0) return p.plain ?? null;
  if (p.version !== ALGO_XOR) return null;
  const rawKey = getOrCreateRawKey();
  const dec = xorBytes(fromBase64(p.value), deriveXorKey(rawKey, fromBase64(p.iv)));
  return JSON.parse(decoder.decode(dec));
};

const parseLegacyString = (value) => {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (!trimmed || !/^[{[]/.test(trimmed)) return value;
  try { return JSON.parse(trimmed); } catch { return value; }
};

export const secureStorage = {
  setItemSync(key, value) {
    localStorage.setItem(localKey(key), encryptSync(value));
    localStorage.removeItem(legacyLocalKey(key));
    localStorage.removeItem(key);
  },

  async setItem(key, value) {
    const json = JSON.stringify(value);
    if (isSubtle) {
      // HTTPS: AES-256-GCM
      const cryptoKey = await getAesKey();
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const enc = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, cryptoKey, encoder.encode(json));
      localStorage.setItem(localKey(key), packPayload(ALGO_AES, iv, enc));
      localStorage.removeItem(legacyLocalKey(key));
    } else {
      // HTTP fallback: XOR stream cipher with session-scoped random key + random IV
      const rawKey = getOrCreateRawKey();
      const iv     = crypto.getRandomValues(new Uint8Array(16));
      const enc    = xorBytes(encoder.encode(json), deriveXorKey(rawKey, iv));
      localStorage.setItem(localKey(key), packPayload(ALGO_XOR, iv, enc));
      localStorage.removeItem(legacyLocalKey(key));
    }
  },

  getItemSync(key) {
    const resolvedKey = localKey(key);
    const legacyKey = legacyLocalKey(key);
    const visibleLegacyKey = `legacy.local.${key}`;
    const stored =
      localStorage.getItem(resolvedKey)
      ?? localStorage.getItem(legacyKey)
      ?? localStorage.getItem(localKey(visibleLegacyKey))
      ?? localStorage.getItem(legacyLocalKey(visibleLegacyKey));
    const visibleStored = localStorage.getItem(key);
    if (!stored && !visibleStored) return null;
    try {
      if (stored) {
        const result = decryptSync(stored);
        if (result !== null) {
          if (stored === localStorage.getItem(legacyKey)) {
            secureStorage.setItemSync(key, result);
            localStorage.removeItem(legacyKey);
          }
          return parseLegacyString(result);
        }
      }
      if (visibleStored !== null) {
        const result = JSON.parse(visibleStored);
        secureStorage.setItemSync(key, result);
        return result;
      }
    } catch {
      localStorage.removeItem(resolvedKey);
      localStorage.removeItem(legacyKey);
      localStorage.removeItem(key);
    }
    return null;
  },

  async getItem(key) {
    const resolvedKey = localKey(key);
    const legacyKey = legacyLocalKey(key);
    const stored = localStorage.getItem(resolvedKey) ?? localStorage.getItem(legacyKey);
    if (!stored) return null;
    try {
      const p = unpackPayload(stored);
      if (p.version === 0) return p.plain ?? null; // legacy plaintext (upgrade on next write)
      let result = null;
      if (p.version === ALGO_AES && isSubtle) {
        const cryptoKey = await getAesKey();
        const dec = await crypto.subtle.decrypt(
          { name: 'AES-GCM', iv: fromBase64(p.iv) }, cryptoKey, fromBase64(p.value)
        );
        result = JSON.parse(decoder.decode(dec));
      }
      if (p.version === ALGO_XOR) {
        const rawKey = getOrCreateRawKey();
        const dec = xorBytes(fromBase64(p.value), deriveXorKey(rawKey, fromBase64(p.iv)));
        result = JSON.parse(decoder.decode(dec));
      }
      if (stored === localStorage.getItem(legacyKey) && result !== null) {
        await secureStorage.setItem(key, result);
        localStorage.removeItem(legacyKey);
      }
      return result;
    } catch {
      localStorage.removeItem(resolvedKey);
      localStorage.removeItem(legacyKey);
      return null;
    }
  },

  removeItem(key) {
    localStorage.removeItem(localKey(key));
    localStorage.removeItem(legacyLocalKey(key));
  },

  clear() {
    Object.keys(localStorage)
      .filter((k) => k.startsWith(STORAGE_PREFIX) || k.startsWith(LEGACY_STORAGE_PREFIX))
      .forEach((k) => localStorage.removeItem(k));
    Object.keys(sessionStorage)
      .filter((k) => k.startsWith(SESSION_STORAGE_PREFIX) || k.startsWith(LEGACY_SESSION_STORAGE_PREFIX))
      .forEach((k) => sessionStorage.removeItem(k));
    sessionStorage.removeItem(SESSION_KEY_NAME);
    sessionStorage.removeItem(LEGACY_SESSION_KEY_NAME);
  }
};

export const secureSessionStorage = {
  setItemSync(key, value) {
    sessionStorage.setItem(sessionKey(key), encryptSync(value));
    sessionStorage.removeItem(legacySessionKey(key));
    sessionStorage.removeItem(key);
  },

  async setItem(key, value) {
    const json = JSON.stringify(value);
    const rawKey = getOrCreateRawKey();
    const iv = crypto.getRandomValues(new Uint8Array(16));
    const enc = xorBytes(encoder.encode(json), deriveXorKey(rawKey, iv));
    sessionStorage.setItem(sessionKey(key), packPayload(ALGO_XOR, iv, enc));
    sessionStorage.removeItem(legacySessionKey(key));
  },

  getItemSync(key) {
    const resolvedKey = sessionKey(key);
    const legacyKey = legacySessionKey(key);
    const visibleLegacyKey = `legacy.session.${key}`;
    const stored =
      sessionStorage.getItem(resolvedKey)
      ?? sessionStorage.getItem(legacyKey)
      ?? sessionStorage.getItem(sessionKey(visibleLegacyKey))
      ?? sessionStorage.getItem(legacySessionKey(visibleLegacyKey));
    const visibleStored = sessionStorage.getItem(key);
    if (!stored && !visibleStored) return null;
    try {
      if (stored) {
        const result = decryptSync(stored);
        if (result !== null) {
          if (stored === sessionStorage.getItem(legacyKey)) {
            secureSessionStorage.setItemSync(key, result);
            sessionStorage.removeItem(legacyKey);
          }
          return parseLegacyString(result);
        }
      }
      if (visibleStored !== null) {
        const result = JSON.parse(visibleStored);
        secureSessionStorage.setItemSync(key, result);
        return result;
      }
    } catch {
      sessionStorage.removeItem(resolvedKey);
      sessionStorage.removeItem(legacyKey);
      sessionStorage.removeItem(key);
    }
    return null;
  },

  async getItem(key) {
    const resolvedKey = sessionKey(key);
    const legacyKey = legacySessionKey(key);
    const stored = sessionStorage.getItem(resolvedKey) ?? sessionStorage.getItem(legacyKey);
    if (!stored) return null;
    try {
      const p = unpackPayload(stored);
      const rawKey = getOrCreateRawKey();
      const dec = xorBytes(fromBase64(p.value), deriveXorKey(rawKey, fromBase64(p.iv)));
      const result = JSON.parse(decoder.decode(dec));
      if (stored === sessionStorage.getItem(legacyKey)) {
        await secureSessionStorage.setItem(key, result);
        sessionStorage.removeItem(legacyKey);
      }
      return result;
    } catch {
      sessionStorage.removeItem(resolvedKey);
      sessionStorage.removeItem(legacyKey);
      return null;
    }
  },

  removeItem(key) {
    sessionStorage.removeItem(sessionKey(key));
    sessionStorage.removeItem(legacySessionKey(key));
    sessionStorage.removeItem(key);
  }
};

export const clearAllBrowserStorage = () => {
  try { localStorage.clear(); } catch {
    // Browser storage cleanup is best-effort during logout.
  }
  try { sessionStorage.clear(); } catch {
    // Browser storage cleanup is best-effort during logout.
  }
};

export const migrateVisibleStorage = async () => {
  const skipLocal = (key) => key.startsWith(STORAGE_PREFIX) || key.startsWith(LEGACY_STORAGE_PREFIX);
  const skipSession = (key) => key === SESSION_KEY_NAME || key === LEGACY_SESSION_KEY_NAME || key.startsWith(SESSION_STORAGE_PREFIX) || key.startsWith(LEGACY_SESSION_STORAGE_PREFIX);

  for (const key of Object.keys(localStorage)) {
    if (skipLocal(key)) continue;
    const value = localStorage.getItem(key);
    if (value === null) continue;
    secureStorage.setItemSync(`legacy.local.${key}`, value);
    localStorage.removeItem(key);
  }

  for (const key of Object.keys(sessionStorage)) {
    if (skipSession(key)) continue;
    const value = sessionStorage.getItem(key);
    if (value === null) continue;
    secureSessionStorage.setItemSync(`legacy.session.${key}`, value);
    sessionStorage.removeItem(key);
  }
};

/** Convenience: which algorithm is currently active */
export const storageAlgo = isSubtle ? 'AES-256-GCM (HTTPS)' : 'XOR-IV/32 (HTTP session-key)';
export const storageSecure = true; // always encrypted now
