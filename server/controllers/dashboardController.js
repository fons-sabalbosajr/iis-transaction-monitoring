import { getCachedIisAnalytics } from '../services/iisDataCacheService.js';
import { normalizeSection } from '../utils/sectionAliases.js';
import { logActivity } from '../models/Log.js';

const sectionName = (value) => String(value || '').trim() || 'Unassigned';
const PUBLIC_ACTIONS = new Set([
  'dashboard.public.share_email',
  'dashboard.public.export_csv',
  'dashboard.public.request_access',
  'dashboard.public.tour_start'
]);
const AUTHENTICATED_ACTIONS = new Set([
  'dashboard.share_email',
  'dashboard.export_csv',
  'dashboard.tour_start'
]);

const mergeNormalizedSections = (sections = {}) => {
  const merged = {};
  Object.entries(sections).forEach(([section, count]) => {
    const key = normalizeSection(sectionName(section));
    merged[key] = (merged[key] || 0) + count;
  });
  return merged;
};

const buildDashboardAnalyticsPayload = async () => {
  const now = new Date();
  const months = Array.from({ length: now.getMonth() + 1 }, (_, month) => {
    const date = new Date(now.getFullYear(), month, 1);
    return {
      key: `${now.getFullYear()}-${String(month + 1).padStart(2, '0')}`,
      label: date.toLocaleDateString(undefined, { month: 'long' }),
      shortLabel: date.toLocaleDateString(undefined, { month: 'short' }),
      count: 0,
      cumulative: 0,
      sections: {}
    };
  });
  const analytics = await getCachedIisAnalytics();
  const totalTransactions = analytics.totalTransactions;

  const currentMonth = months[months.length - 1];
  months.forEach((month) => {
    month.count = analytics.monthlyCounts.get(month.key) || 0;
    month.cumulative = month.count;
  });

  if (currentMonth && currentMonth.count === 0 && analytics.latestDataTime > 0) {
    const latestMonthKey = new Date(analytics.latestDataTime).toISOString().slice(0, 7);
    if (currentMonth.key === latestMonthKey) currentMonth.count = totalTransactions;
    currentMonth.cumulative = currentMonth.count;
  }

  const latestDataCount = analytics.latestDataCount;
  const previousTotalTransactions = Math.max(0, totalTransactions - latestDataCount);
  const unitTrend = analytics.unitTrend.map((point) => ({
    ...point,
    sections: mergeNormalizedSections(point.sections),
  }));
  const sectionMap = new Map();
  analytics.transactionSections.forEach((row) => {
    const key = normalizeSection(sectionName(row.section));
    const existing = sectionMap.get(key) || { key, section: key, count: 0, latest: 0 };
    existing.count += row.count;
    existing.latest = Math.max(existing.latest, row.latest || 0);
    sectionMap.set(key, existing);
  });
  const transactionSections = [...sectionMap.values()]
    .filter((row) => row.count > 0)
    .sort((a, b) => b.count - a.count);

  return {
    monitoringRows: analytics.monitoringRows || [],
    transactionSummary: {
      totalTransactions,
      previousTotalTransactions,
      latestUploadCount: latestDataCount,
      latestTime: analytics.latestDataTime || analytics.latestUploadTime,
      latestDataTime: analytics.latestDataTime || analytics.latestUploadTime,
      trend: months,
      unitTrend,
      transactionSections,
    }
  };
};

const sanitizeLogMeta = (meta = {}) => Object.fromEntries(
  Object.entries(meta)
    .filter(([key]) => ['targetUrl', 'rowCount', 'source', 'screen'].includes(key))
    .map(([key, value]) => [key, typeof value === 'number' ? value : String(value ?? '').slice(0, 300)])
);

const publicLogMeta = (req, extra = {}) => ({
  ...sanitizeLogMeta(extra),
  visitorId: String(req.get('x-public-visitor-id') || req.body?.visitorId || '').slice(0, 80),
  userAgent: String(req.get('user-agent') || '').slice(0, 240),
  referrer: String(req.get('referer') || req.get('referrer') || '').slice(0, 300),
  path: req.originalUrl
});

export const getPublicDashboardData = async (req, res, next) => {
  try {
    const payload = await buildDashboardAnalyticsPayload();
    logActivity({
      action: 'dashboard.public.visit',
      actor: 'public',
      details: 'Public dashboard viewed',
      ip: req.ip,
      meta: publicLogMeta(req)
    });
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ data: payload });
  } catch (error) {
    return next(error);
  }
};

export const logPublicDashboardAction = async (req, res) => {
  const action = String(req.body?.action || '').trim();
  if (!PUBLIC_ACTIONS.has(action)) {
    return res.status(400).json({ message: 'Unsupported public dashboard action.' });
  }

  logActivity({
    action,
    actor: 'public',
    details: String(req.body?.details || 'Public dashboard action').slice(0, 500),
    ip: req.ip,
    meta: publicLogMeta(req, req.body?.meta && typeof req.body.meta === 'object' ? req.body.meta : {})
  });

  return res.status(202).json({ logged: true });
};

export const logDashboardActivity = async (req, res) => {
  const action = String(req.body?.action || '').trim();
  if (!AUTHENTICATED_ACTIONS.has(action)) {
    return res.status(400).json({ message: 'Unsupported dashboard action.' });
  }

  logActivity({
    action,
    actor: req.user?.email || req.user?.name || 'authenticated-user',
    details: String(req.body?.details || 'Dashboard action').slice(0, 500),
    ip: req.ip,
    meta: sanitizeLogMeta(req.body?.meta && typeof req.body.meta === 'object' ? req.body.meta : {})
  });

  return res.status(202).json({ logged: true });
};

export const getDashboardAnalytics = async (_req, res, next) => {
  try {
    const payload = await buildDashboardAnalyticsPayload();
    return res.json(payload.transactionSummary);
  } catch (error) {
    return next(error);
  }
};