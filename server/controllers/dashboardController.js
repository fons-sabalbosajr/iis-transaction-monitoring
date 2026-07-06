import { getCachedIisAnalytics, getIisCacheStatus, refreshIisDataCachesNow } from '../services/iisDataCacheService.js';
import { loadDataVizMonitoringRows, loadUnitHistory, loadWeeklyHistory } from '../utils/excelHistoryUtils.js';
import { formatUtcDateLabel, mergeMonitoringRowsWithUploadBatch, shouldUseLatestUploadBatch, toDateKey } from '../utils/iisTransactionAnalytics.js';
import { normalizeSection } from '../utils/sectionAliases.js';
import { logActivity } from '../models/Log.js';

const sectionName = (value) => String(value || '').trim() || 'Unassigned';

// Bound the forced cache rebuild so a slow full-collection scan never blocks the
// dashboard response for minutes. If it isn't ready within the cap we serve the
// current (SWR) snapshot immediately and let the rebuild finish in the
// background — the client's next refresh then picks up the fresh data.
const FORCED_REFRESH_MAX_WAIT_MS = 15000;
const boundedRefresh = () => Promise.race([
  refreshIisDataCachesNow().catch(() => {}),
  new Promise((resolve) => setTimeout(resolve, FORCED_REFRESH_MAX_WAIT_MS)),
]);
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

const workbookTrend = (monthlyTotals = [], uploadBatch = null) => {
  const points = monthlyTotals.map(({ key, total }) => {
    const date = new Date(`${key}-01T00:00:00Z`);
    return {
      key,
      label: date.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }),
      shortLabel: date.toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' }),
      count: total,
      cumulative: total,
    };
  });

  if (!uploadBatch?.endTime) return points;
  const key = toDateKey(uploadBatch.endTime).slice(0, 7);
  const date = new Date(`${key}-01T00:00:00Z`);
  const uploadPoint = {
    key,
    label: date.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }),
    shortLabel: date.toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' }),
    count: uploadBatch.count,
    cumulative: uploadBatch.count,
  };
  const existingIndex = points.findIndex((point) => point.key === key);
  if (existingIndex >= 0) points[existingIndex] = uploadPoint;
  else points.push(uploadPoint);
  return points.sort((left, right) => left.key.localeCompare(right.key));
};

const buildDashboardAnalyticsPayload = async () => {
  const [analytics, weeklyHistory, unitHistory, dataViz] = await Promise.all([
    getCachedIisAnalytics(),
    loadWeeklyHistory(),
    loadUnitHistory(),
    loadDataVizMonitoringRows(),
  ]);
  const workbookRows = dataViz.rows || [];
  const useWorkbook = workbookRows.length > 0 && weeklyHistory.snapshots.length > 0;
  const latestWeekly = weeklyHistory.snapshots[weeklyHistory.snapshots.length - 1] || null;
  const workbookLatestTime = new Date(dataViz.latestDate || latestWeekly?.date || 0).getTime();
  const useUploadBatch = shouldUseLatestUploadBatch(analytics, weeklyHistory.latestTotal, workbookLatestTime);
  const uploadBatch = analytics.latestUploadBatch || null;
  const latestUnit = unitHistory.snapshots.find((point) => point.key === dataViz.latestKey)
    || unitHistory.snapshots[unitHistory.snapshots.length - 1]
    || null;
  const totalTransactions = useUploadBatch ? uploadBatch.count : (useWorkbook ? weeklyHistory.latestTotal : analytics.totalTransactions);
  const previousTotalTransactions = useUploadBatch && useWorkbook ? weeklyHistory.latestTotal : (useWorkbook ? weeklyHistory.previousTotal : analytics.previousTotalTransactions || 0);
  const rawUnitTrend = useUploadBatch ? analytics.unitTrend : (useWorkbook ? unitHistory.snapshots : analytics.unitTrend);
  const unitTrend = rawUnitTrend.map((point) => ({
    ...point,
    sections: mergeNormalizedSections(point.sections),
  }));
  const sectionMap = new Map();
  const sectionSource = !useUploadBatch && useWorkbook && latestUnit
    ? Object.entries(latestUnit.sections || {}).map(([section, count]) => ({ section, count, latest: latestUnit.key }))
    : analytics.transactionSections;
  sectionSource.forEach((row) => {
    const key = normalizeSection(sectionName(row.section));
    const existing = sectionMap.get(key) || { key, section: key, count: 0, latest: 0 };
    existing.count += row.count;
    existing.latest = Math.max(existing.latest, typeof row.latest === 'number' ? row.latest : new Date(row.latest || latestUnit?.key || 0).getTime());
    sectionMap.set(key, existing);
  });
  const transactionSections = [...sectionMap.values()]
    .filter((row) => row.count > 0)
    .sort((a, b) => b.count - a.count);
  const transactionTypes = (analytics.transactionTypes || []).map((row) => ({
    ...row,
    sections: mergeNormalizedSections(row.sections),
  }));
  const trend = useWorkbook
    ? workbookTrend(weeklyHistory.monthlyTotals, useUploadBatch ? uploadBatch : null)
    : analytics.monthlyTrend || [];
  const monitoringRows = useUploadBatch
    ? mergeMonitoringRowsWithUploadBatch(workbookRows, analytics.monitoringRows || [], uploadBatch)
    : (useWorkbook ? workbookRows : analytics.monitoringRows || []);
  // "As of" date should reflect the latest TRANSACTION date from the imported
  // raw data (not the upload timestamp) when the upload batch drives the view.
  const uploadDisplayTime = analytics.latestDataTime || uploadBatch?.endTime || 0;
  const uploadBatchDate = uploadDisplayTime ? new Date(uploadDisplayTime).toISOString() : null;

  return {
    monitoringRows,
    transactionSummary: {
      totalTransactions,
      previousTotalTransactions,
      latestUploadCount: totalTransactions,
      latestTime: useUploadBatch ? uploadDisplayTime : (useWorkbook ? latestWeekly?.date?.getTime?.() || latestWeekly?.date || dataViz.latestDate : analytics.latestDataTime || analytics.latestUploadTime),
      latestDataTime: useUploadBatch ? uploadDisplayTime : (useWorkbook ? latestWeekly?.date?.getTime?.() || latestWeekly?.date || dataViz.latestDate : analytics.latestDataTime || analytics.latestUploadTime),
      currentWindow: useUploadBatch ? { key: toDateKey(uploadDisplayTime), date: uploadBatchDate, label: formatUtcDateLabel(uploadDisplayTime), total: totalTransactions, source: 'latest-upload' } : (useWorkbook ? { key: dataViz.latestKey, date: dataViz.latestDate, total: totalTransactions } : analytics.currentWindow || null),
      previousWindow: useUploadBatch && useWorkbook ? { key: dataViz.latestKey, date: dataViz.latestDate, total: previousTotalTransactions, source: 'summary.xlsx' } : (useWorkbook ? { key: dataViz.previousKey, date: dataViz.previousDate, total: previousTotalTransactions } : analytics.previousWindow || null),
      latestUploadBatch: useUploadBatch ? uploadBatch : null,
      trend,
      unitTrend,
      transactionSections,
      transactionTypes,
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

export const getDashboardSetupStatus = async (_req, res) => {
  const status = getIisCacheStatus();
  const step = status.loading
    ? 'loading-records'
    : status.analyticsReady
      ? 'ready'
      : 'starting';

  return res.json({
    running: status.loading,
    step,
    process: status.loading ? 'Loading dashboard data' : (status.analyticsReady ? 'Dashboard cache ready' : 'Waiting for dashboard request'),
    cacheReady: status.analyticsReady,
    startedAt: status.startedAt,
    completedAt: status.updatedAt,
    expectedTransactions: 0,
    loadedTransactions: status.analyticsReady ? 1 : 0,
    expectedPersonnel: 0,
    loadedPersonnel: 0,
  });
};

export const getDashboardAnalytics = async (req, res, next) => {
  try {
    if (req.query?.refresh === 'true') await boundedRefresh();
    const payload = await buildDashboardAnalyticsPayload();
    return res.json(payload.transactionSummary);
  } catch (error) {
    return next(error);
  }
};

export const getDashboardData = async (req, res, next) => {
  try {
    if (req.query?.refresh === 'true') await boundedRefresh();
    const payload = await buildDashboardAnalyticsPayload();
    return res.json(payload);
  } catch (error) {
    return next(error);
  }
};