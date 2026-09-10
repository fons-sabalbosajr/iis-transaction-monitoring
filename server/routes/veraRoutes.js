// VERA — Virtual Environmental Response Assistant API.
//
// Security posture:
//   • /chat, /status and /insights are authenticated. The role that selects the
//     knowledge base, the scope, and whether live metrics are attached is read
//     from the verified session, NEVER from the request body.
//   • /public-chat and /public-status are the only tokenless surfaces. They exist
//     so a locked-out user can get recovery help — which is exactly when every
//     other route is unreachable. They perform no database lookup of any kind, so
//     they cannot be used to enumerate accounts, and the visitor's message is
//     never persisted.
//   • No secret, environment value, connection string or internal prompt is ever
//     returned to a caller or sent to a model vendor. Only the public knowledge
//     base, the current page NAME, role-entitled aggregates, and the snapshot the
//     user already has on screen leave this process.
//   • Input is sanitized and length-capped; output is control-character stripped
//     and rendered as text on the client.

import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { logActivity } from '../models/Log.js';
import { getVeraConfig, saveVeraConfig, veraConfigForUi } from '../services/veraConfigService.js';
import { optionalProtect, protect, requireAdmin } from '../middleware/authMiddleware.js';
import * as vera from '../utils/veraAssistant.js';
import * as veraPageData from '../utils/veraPageData.js';
import * as veraInsights from '../services/veraInsights.js';
import * as veraData from '../services/veraDataTools.js';
import * as provider from '../services/veraProvider.js';
import { applyReceiverMatch } from '../controllers/veraActionController.js';
import { ASSISTANT_FULL_NAME, ASSISTANT_NAME, SUPPORT_EMAIL } from '../utils/veraKnowledge.js';

const router = Router();

/* ── Permission gates ─────────────────────────────────────────────── */
//
// VERA's deep dive and its one write action are held to exactly the permissions
// of the pages they mirror. The read gate matches what IIS Accounts / IIS
// Transactions require to view; the write gate is character-for-character the
// same check the manual "match receiver" endpoint runs. VERA must never be a
// side door around either.
const ACCESS_RANK = { hidden: 0, view: 1, edit: 2, delete: 3 };
const ROLE_DEFAULT_ACCESS = { admin: 'delete', developer: 'delete', operator: 'edit', viewer: 'view' };

const accessLevelFor = (user, key) => {
  const policy = user?.accessPolicy;
  const fromPolicy = policy && (typeof policy.get === 'function' ? policy.get(key) : policy[key]);
  return fromPolicy || ROLE_DEFAULT_ACCESS[user?.role] || 'view';
};

const hasLevel = (user, key, minimum) =>
  (ACCESS_RANK[accessLevelFor(user, key)] ?? 0) >= ACCESS_RANK[minimum];

// Can this caller be shown live records at all? Guests never can, and an
// administrator can switch the whole capability off in Settings.
const canDeepDive = (user) =>
  getVeraConfig().deepDiveEnabled
  && user?.role !== 'guest'
  && hasLevel(user, 'iis_transactions_upload', 'view');

// Can this caller apply a matching fix? Same gate as PATCH
// /iis-transactions/receiver-match, plus the Settings kill switch. Deliberately
// independent of the deep dive: reading live records and changing them are
// different decisions.
const canApplyFixes = (user) =>
  getVeraConfig().actionsEnabled
  && user?.role !== 'guest'
  && hasLevel(user, 'iis_transactions_upload', 'edit');

const chatLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, code: 'rate_limited', message: 'You are sending messages faster than I can answer. Please pause a moment.' },
});

// A tighter ceiling for the tokenless surface, on top of the app-wide limiter.
const publicChatLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: (_req, _res) => getVeraConfig().publicChatMax,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    ok: false,
    code: 'rate_limited',
    message: `You've sent a lot of messages in a short time. Please wait a few minutes, or email ${SUPPORT_EMAIL} for direct help.`,
  },
});

// Per-user daily budget, held in process. This exists to bound model spend, not
// to enforce a policy, so an in-memory counter is the right trade: it costs no
// database round-trip per message and a restart resetting it is harmless.
const dailyUse = new Map(); // userId -> { day, count }
const todayKey = () => new Date().toISOString().slice(0, 10);

const overDailyLimit = (userId) => {
  const limit = getVeraConfig().userDailyLimit;
  if (!limit || limit <= 0 || !userId) return false;
  const day = todayKey();
  const entry = dailyUse.get(userId);
  if (!entry || entry.day !== day) {
    dailyUse.set(userId, { day, count: 1 });
    if (dailyUse.size > 5000) {
      for (const [key, value] of dailyUse) if (value.day !== day) dailyUse.delete(key);
    }
    return false;
  }
  entry.count += 1;
  return entry.count > limit;
};

// De-duplicate a double-submit (same user, same question, within 8 seconds).
const recentRequests = new Map(); // `${userId}|${message}` -> timestamp
const isDuplicate = (key) => {
  const now = Date.now();
  const seen = recentRequests.get(key);
  if (seen && now - seen < 8000) return true;
  recentRequests.set(key, now);
  if (recentRequests.size > 2000) {
    for (const [k, at] of recentRequests) if (now - at > 30000) recentRequests.delete(k);
  }
  return false;
};

const disabledPayload = {
  ok: false,
  code: 'disabled',
  message: `VERA is currently switched off. Please contact an administrator at ${SUPPORT_EMAIL}.`,
};

/* ── Status ───────────────────────────────────────────────────────── */

// Safe booleans and starter content only. Never leaks a key or a config secret.
router.get('/status', protect, (req, res) => {
  const ctx = vera.contextFor(req.user?.role);
  const status = provider.safeStatus();
  const config = getVeraConfig();
  res.json({
    enabled: config.enabled,
    // "model" when a provider is live, "fallback" when VERA answers from the
    // knowledge base alone.
    mode: config.enabled && status.operational ? 'model' : 'fallback',
    realm: ctx.realm,
    name: ASSISTANT_NAME,
    fullName: ASSISTANT_FULL_NAME,
    greeting: ctx.greeting,
    starterQuestions: ctx.starters,
    maxInputChars: vera.MAX_INPUT_CHARS,
  });
});

// Starter content for the public widget — static, no account data, no lookup.
router.get('/public-status', (_req, res) => {
  const ctx = vera.contextFor('public');
  const config = getVeraConfig();
  res.json({
    enabled: config.enabled && config.publicChatEnabled,
    realm: 'public',
    name: ASSISTANT_NAME,
    fullName: ASSISTANT_FULL_NAME,
    greeting: ctx.greeting,
    starterQuestions: ctx.starters,
    supportEmail: SUPPORT_EMAIL,
    maxInputChars: vera.MAX_INPUT_CHARS,
  });
});

/* ── Configuration (admin / developer) ────────────────────────────── */

// The settings screen's read. Carries booleans, numbers and a masked hint for a
// database-stored key — never key material, and never the environment key's
// characters in any form.
router.get('/settings', protect, requireAdmin, (_req, res) => {
  res.json({ config: veraConfigForUi(), status: provider.safeStatus() });
});

router.put('/settings', protect, requireAdmin, async (req, res, next) => {
  try {
    const before = veraConfigForUi();
    await saveVeraConfig({
      patch: req.body || {},
      apiKey: req.body?.apiKey || '',
      clearApiKey: req.body?.clearApiKey === true,
    });
    const after = veraConfigForUi();

    // Audited at `warn`: this changes what the assistant may read and change for
    // every user, and which vendor the organisation's questions are sent to.
    logActivity({
      level: 'warn',
      action: 'vera.settings.update',
      actor: req.user.email,
      details: 'Updated VERA assistant configuration.',
      ip: req.ip,
      meta: {
        // The key itself is never logged — only whether one is now present, and
        // where it came from.
        changed: Object.keys(after).filter((field) => JSON.stringify(after[field]) !== JSON.stringify(before[field])),
        provider: after.provider,
        model: after.model,
        keyConfigured: after.keyConfigured,
        keySource: after.keySource,
        apiKeySubmitted: Boolean(String(req.body?.apiKey || '').trim()),
        apiKeyCleared: req.body?.clearApiKey === true,
      },
    });

    res.json({ config: after, status: provider.safeStatus(), message: 'VERA settings saved.' });
  } catch (error) {
    if (error.status === 400) return res.status(400).json({ message: error.message });
    return next(error);
  }
});

/* ── Admin diagnostics ────────────────────────────────────────────── */

// Curated operational metrics. Admin and developer only — an operator, viewer,
// guest or anonymous caller can never reach this.
router.get('/insights', protect, requireAdmin, async (req, res) => {
  try {
    const view = req.user.role === 'developer' ? 'developer' : 'admin';
    const insights = await veraInsights.computeInsights(String(req.query.q || ''));
    res.json({ view, insights, summary: veraInsights.insightsToPromptBlock(insights, view) });
  } catch {
    res.status(500).json({ message: 'VERA insights failed to load.' });
  }
});

// Provider round-trip. Reports whether the configured key and model work without
// echoing any part of the key.
router.post('/test-connection', protect, requireAdmin, async (_req, res) => {
  const result = await provider.testConnection();
  res.status(result.ok ? 200 : 502).json({
    ok: result.ok,
    provider: result.provider,
    model: result.model,
    reply: result.ok ? String(result.text || '').slice(0, 80) : undefined,
    code: result.code,
    message: result.message,
    durationMs: result.durationMs,
  });
});

/* ── Actions ──────────────────────────────────────────────────────── */

// The only route in VERA that writes. It is reached by a person clicking Apply
// on a proposal, never by the assistant: the model produces text, and text is
// not wired to anything. The gate below is the same one the manual receiver-match
// endpoint enforces.
router.post('/actions/receiver-match', protect, (req, res, next) => {
  if (!canApplyFixes(req.user)) {
    return res.status(403).json({ message: 'You do not have permission to change IIS transaction data.' });
  }
  return next();
}, applyReceiverMatch);

// Read-only preview of the same proposals, for a client that wants to show the
// queue without asking a question first.
router.get('/actions/unmatched-receivers', protect, async (req, res) => {
  if (!canDeepDive(req.user)) {
    return res.status(403).json({ message: 'You do not have permission to view IIS transaction data.' });
  }
  try {
    const result = await veraData.unmatchedReceivers({
      limit: Math.min(30, Math.max(1, Number(req.query.limit) || 12)),
      nameFilter: String(req.query.search || ''),
    });
    res.json({ ...result, canApply: canApplyFixes(req.user) });
  } catch {
    res.status(500).json({ message: 'Could not read the unmatched receiver list.' });
  }
});

/* ── Authenticated chat ───────────────────────────────────────────── */

router.post('/chat', protect, chatLimiter, async (req, res) => {
  if (!getVeraConfig().enabled) return res.status(200).json(disabledPayload);

  const message = vera.sanitizeInput(String(req.body?.message || ''));
  if (!message) {
    return res.status(400).json({ ok: false, code: 'empty', message: 'Please type a question for VERA.' });
  }

  const role = req.user.role;
  const userId = String(req.user._id);

  if (isDuplicate(`${userId}|${message}`)) {
    return res.status(429).json({ ok: false, code: 'duplicate', message: 'That question was just sent — one moment.' });
  }
  if (overDailyLimit(userId)) {
    return res.status(429).json({
      ok: false,
      code: 'user_limit',
      message: `You've reached today's assistant limit (${getVeraConfig().userDailyLimit}). Please try again tomorrow.`,
    });
  }

  const history = Array.isArray(req.body?.history) ? req.body.history : [];
  const page = String(req.body?.page || '').slice(0, 60);
  const started = Date.now();

  // Live metrics: admin/developer only, and only when the question actually asks
  // for operational data — so ordinary how-to chat stays cheap. Only safe
  // aggregates ever reach the model.
  const isAdminTier = role === 'admin' || role === 'developer';
  let insightsBlock = '';
  if (isAdminTier && veraInsights.wantsInsights(message)) {
    try {
      const insights = await veraInsights.computeInsights(message);
      insightsBlock = veraInsights.insightsToPromptBlock(insights, role === 'developer' ? 'developer' : 'admin');
    } catch { /* best-effort — never block the answer on metrics */ }
  }

  // DEEP DIVE: read the system's own records when the question is about specific
  // ones ("which receivers are unmatched?", "who has the worst average?") rather
  // than about how a feature works. Gated on the same access level the underlying
  // pages require, so VERA can never show a caller records they could not open
  // themselves — and never for a guest.
  let dataBlock = '';
  let actions = [];
  const mayApply = canApplyFixes(req.user);
  if (canDeepDive(req.user)) {
    const tools = veraData.wantsDeepDive(message);
    if (tools.length) {
      try {
        const result = await veraData.runDeepDive(message, tools);
        dataBlock = result.block;
        // Proposals are only offered to callers who could act on them; showing an
        // Apply button that will 403 is worse than showing none.
        actions = mayApply ? result.actions : [];
      } catch { /* best-effort — a tool failure must never lose the answer */ }
    }
  }

  // PAGE-CONTEXT-FIRST: a snapshot of what the user currently has on screen,
  // captured by the client. Sanitized as untrusted input, and only spent on the
  // prompt when the question is about that data. An empty dataset answers with
  // the prescribed line and never reaches the model at all.
  let pageDataBlock = null;
  const pageCtx = veraPageData.sanitizePageContext(req.body?.pageContext);
  if (pageCtx && veraPageData.wantsPageData(message)) {
    if (veraPageData.isEmptyDataset(pageCtx)) {
      return res.json({ ok: true, answer: veraPageData.NO_RECORDS_REPLY, source: 'guard' });
    }
    pageDataBlock = {
      prompt: veraPageData.pageContextToPromptBlock(pageCtx),
      summary: veraPageData.pageContextToUserSummary(pageCtx),
    };
  }

  // Abort budget slightly above the provider timeout so a request cannot hang.
  const controller = new AbortController();
  const abortTimer = setTimeout(() => controller.abort(), provider.resolveTimeoutMs() + 2000);

  try {
    const result = await vera.answer({
      message,
      history,
      page,
      signal: controller.signal,
      role,
      devMode: role === 'developer',
      insights: insightsBlock,
      pageData: pageDataBlock,
      data: dataBlock,
      canApplyFixes: mayApply,
    });
    clearTimeout(abortTimer);

    // Metadata only: the question and answer text are deliberately NOT stored.
    logActivity({
      action: 'vera.chat',
      actor: req.user.email,
      details: `VERA answered a ${role} question on ${page || 'an unspecified page'} (${result.source}).`,
      ip: req.ip,
      meta: {
        source: result.source,
        usedModel: result.usedModel,
        provider: result.provider || '',
        model: result.model || '',
        hitIds: result.hitIds,
        inputTokens: result.inputTokens || 0,
        outputTokens: result.outputTokens || 0,
        durationMs: Date.now() - started,
        withInsights: Boolean(insightsBlock),
        withPageData: Boolean(pageDataBlock),
        withRecords: Boolean(dataBlock),
        proposals: actions.length,
      },
    });

    return res.json({
      ok: true,
      answer: result.answer,
      source: result.source,
      page: page || undefined,
      // Proposals, never applied changes. Each renders as a card the user has to
      // confirm; nothing here has touched the database.
      actions,
    });
  } catch (error) {
    clearTimeout(abortTimer);
    // A provider failure must still leave the user with help, and must not send a
    // question about the visible table back to a generic article.
    const { code, message: safeMessage } = provider.sanitizeProviderError(error);
    logActivity({
      level: 'warn',
      action: 'vera.chat.degraded',
      actor: req.user.email,
      details: `VERA fell back to its knowledge base: ${safeMessage}`,
      ip: req.ip,
      meta: { code, durationMs: Date.now() - started },
    });

    let fallback = '';
    try {
      fallback = vera.fallbackFor(message, role, pageDataBlock?.summary || '', dataBlock);
    } catch { /* ignore */ }

    // The proposals survive a provider outage: they were computed from the
    // database, not from the model, so the fix stays one click away.
    if (fallback) return res.json({ ok: true, answer: fallback, source: 'fallback', degraded: true, actions });
    return res.status(200).json({ ok: false, code, message: safeMessage });
  }
});

/* ── Public (unauthenticated) chat for the auth pages ─────────────── */

// Deliberate constraints, because this is the only tokenless AI surface:
//   * The role is hard-coded "public" — a caller cannot ask for another realm.
//   * NO database lookup of any kind happens here, so nothing can confirm whether
//     an email is registered or what an account's state is.
//   * History is accepted for continuity but never persisted, and the transcript
//     is never logged — an anonymous visitor cannot consent to that.
router.post('/public-chat', publicChatLimiter, optionalProtect, async (req, res) => {
  const publicConfig = getVeraConfig();
  if (!publicConfig.enabled || !publicConfig.publicChatEnabled) {
    return res.status(200).json({
      ok: false,
      code: 'disabled',
      message: `VERA is currently unavailable. Please email ${SUPPORT_EMAIL} for help with your account.`,
    });
  }

  const message = vera.sanitizeInput(String(req.body?.message || ''));
  if (!message) {
    return res.status(400).json({ ok: false, code: 'empty', message: 'Please type your question.' });
  }

  const history = Array.isArray(req.body?.history) ? req.body.history.slice(-6) : [];
  const page = String(req.body?.page || '').slice(0, 40);
  const started = Date.now();

  try {
    const result = await vera.answer({ message, history, page, role: 'public' });
    logActivity({
      action: 'vera.public_chat',
      actor: 'anonymous',
      details: 'VERA answered an account-recovery question on the auth pages.',
      ip: req.ip,
      meta: { source: result.source, usedModel: result.usedModel, page, durationMs: Date.now() - started },
    });
    return res.json({ ok: true, answer: result.answer, source: result.source });
  } catch (error) {
    // Degrade to the rule-based answer so a locked-out user still gets help.
    const { code, message: safeMessage } = provider.sanitizeProviderError(error);
    logActivity({
      level: 'warn',
      action: 'vera.public_chat.degraded',
      actor: 'anonymous',
      details: `VERA fell back to its knowledge base: ${safeMessage}`,
      ip: req.ip,
      meta: { code },
    });
    let fallback = '';
    try { fallback = vera.fallbackFor(message, 'public'); } catch { /* ignore */ }
    return res.json({
      ok: true,
      answer: fallback || `I couldn't reach my assistant service. For account help, email ${SUPPORT_EMAIL}.`,
      source: 'fallback',
      degraded: true,
    });
  }
});

export default router;
