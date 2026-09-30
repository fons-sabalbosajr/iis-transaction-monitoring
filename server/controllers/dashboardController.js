import { getCachedIisAnalytics, getIisCacheStatus, refreshIisDataCachesNow } from '../services/iisDataCacheService.js';
import { getUploadDateSummary } from '../services/uploadDateSeriesService.js';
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
// A cold snapshot build (first start with no disk snapshot) can take minutes
// over the Atlas link, and nginx gives up at 60s with a bare 504. Answer before
// that with a message the dashboard can show; the build keeps running and the
// next attempt is served from it.
const COLD_PAYLOAD_MAX_WAIT_MS = 45000;
const dashboardPayloadWithinLimit = () => {
  let timer;
  const timeout = new Promise((_resolve, reject) => {
    timer = setTimeout(() => {
      const error = new Error('Dashboard data is still loading after a server restart. Please try again in a minute.');
      error.status = 503;
      reject(error);
    }, COLD_PAYLOAD_MAX_WAIT_MS);
  });
  return Promise.race([buildDashboardAnalyticsPayload(), timeout]).finally(() => clearTimeout(timer));
};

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

const monthPoint = (key, count) => {
  const date = new Date(`${key}-01T00:00:00Z`);
  return {
    key,
    label: date.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }),
    shortLabel: date.toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' }),
    count,
    cumulative: count,
  };
};

// Monthly totals from summary.xlsx, extended with the upload-date series. A
// workbook month is its LAST weekly snapshot, so an uploaded month is likewise
// its latest upload date's total — the same figure the headline card shows.
// Previously only the single latest upload was appended, so every month between
// the end of the workbook and the latest upload (Jun–Aug 2026) was missing from
// the chart even though those uploads are on record.
const workbookTrend = (monthlyTotals = [], uploadSeries = [], uploadBatch = null) => {
  const points = new Map(monthlyTotals.map(({ key, total }) => [key, monthPoint(key, total)]));

  const uploadMonths = new Map();
  uploadSeries.forEach((row) => {
    const key = String(row.dateKey || '').slice(0, 7);
    if (!key || !Number(row.total)) return;
    const existing = uploadMonths.get(key);
    if (!existing || row.dateKey > existing.dateKey) uploadMonths.set(key, row);
  });
  uploadMonths.forEach((row, key) => points.set(key, monthPoint(key, Number(row.total))));

  // Uploads that predate the manifests have no series row; keep the old
  // behaviour of plotting the live latest batch for its month.
  if (uploadMonths.size === 0 && uploadBatch?.endTime) {
    const key = toDateKey(uploadBatch.endTime).slice(0, 7);
    points.set(key, monthPoint(key, uploadBatch.count));
  }

  return [...points.values()].sort((left, right) => left.key.localeCompare(right.key));
};

const buildDashboardAnalyticsPayload = async () => {
  const [analytics, weeklyHistory, unitHistory, dataViz, uploadSummary] = await Promise.all([
    getCachedIisAnalytics(),
    loadWeeklyHistory(),
    loadUnitHistory(),
    loadDataVizMonitoringRows(),
    // The canonical per-upload-date series: one consistent measure for the total,
    // the section breakdown and the division breakdown, so all three reconcile.
    getUploadDateSummary(),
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

  // "Total IIS Transactions" is the number of distinct IIS transactions each
  // upload date actually landed, read from the durable upload manifests (and, for
  // uploads predating them, the import logs) — never from the re-stamped
  // `uploadedAt` residue left in iis-data for older dates. Nothing is hardcoded.
  //
  // Fallback chain, only when no upload-date history exists at all: the live
  // latest upload-wave count, then the workbook / analytics totals.
  //
  // BOTH sides of this comparison now come from the SAME measure — the distinct
  // transactions each upload date landed (see uploadDateSeriesService). The old
  // code took `current` from the live row count in iis-data and `previous` from
  // the manifest's PARSED row count, so the difference mixed two different things
  // and could not be reconciled against the breakdowns.
  const generalCurrentTotal = uploadSummary.current
    || analytics.latestUploadBatch?.count
    || weeklyHistory.latestTotal
    || analytics.totalTransactions
    || 0;
  const generalPreviousTotal = uploadSummary.previous
    || weeklyHistory.previousTotal
    || analytics.previousTotalTransactions
    || 0;
  const generalDifference = generalCurrentTotal - generalPreviousTotal;
  const generalPercentageChange = generalPreviousTotal
    ? Math.round((generalDifference / generalPreviousTotal) * 10000) / 100
    : 0;
  const rawUnitTrend = useUploadBatch ? analytics.unitTrend : (useWorkbook ? unitHistory.snapshots : analytics.unitTrend);
  const unitTrend = rawUnitTrend.map((point) => ({
    ...point,
    sections: mergeNormalizedSections(point.sections),
  }));
  // Sections are taken from the SAME upload-date basis as the total, so the
  // breakdown sums to the headline figure. Previously this came from the weekly
  // transaction-date window — a third, unrelated basis — which is why the total
  // card and the section list showed different numbers for the same week.
  const sectionMap = new Map();
  const uploadSections = uploadSummary.sections || [];
  const sectionSource = uploadSections.length
    ? uploadSections.map((row) => ({ section: row.label, count: row.count, previous: row.previous, difference: row.difference, latest: uploadSummary.currentDateKey }))
    : (!useUploadBatch && useWorkbook && latestUnit
      ? Object.entries(latestUnit.sections || {}).map(([section, count]) => ({ section, count, latest: latestUnit.key }))
      : analytics.transactionSections);
  sectionSource.forEach((row) => {
    const key = normalizeSection(sectionName(row.section));
    const existing = sectionMap.get(key) || { key, section: key, count: 0, previous: 0, difference: 0, latest: 0 };
    existing.count += row.count;
    existing.previous += Number(row.previous || 0);
    existing.difference += Number(row.difference || 0);
    existing.latest = Math.max(existing.latest, typeof row.latest === 'number' ? row.latest : new Date(row.latest || latestUnit?.key || 0).getTime());
    sectionMap.set(key, existing);
  });
  const transactionSections = [...sectionMap.values()]
    .filter((row) => row.count > 0)
    .sort((a, b) => b.count - a.count);

  // Divisions, on the same basis. New to the payload — the dashboard previously
  // had no per-division breakdown at all.
  const transactionDivisions = (uploadSummary.divisions || [])
    .map((row) => ({ key: row.label, division: row.label, count: row.count, previous: row.previous, difference: row.difference }))
    .filter((row) => row.count > 0)
    .sort((a, b) => b.count - a.count);
  const transactionTypes = (analytics.transactionTypes || []).map((row) => ({
    ...row,
    sections: mergeNormalizedSections(row.sections),
  }));
  const trend = useWorkbook
    ? workbookTrend(weeklyHistory.monthlyTotals, uploadSummary.series || [], useUploadBatch ? uploadBatch : null)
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
      // Explicit workbook-sourced General Totals for the "Total IIS
      // Transactions" card (current vs previous snapshot).
      generalTotal: {
        current: generalCurrentTotal,
        previous: generalPreviousTotal,
        difference: generalDifference,
        percentageChange: generalPercentageChange,
        comparisonLabel: uploadSummary.previousDateKey ? 'vs previous upload' : 'vs previous extraction',
        // Which upload dates are actually being compared, so the card can name
        // them instead of implying a generic "last week".
        currentDateKey: uploadSummary.currentDateKey,
        previousDateKey: uploadSummary.previousDateKey,
        measure: uploadSummary.measure,
      },
      // Total per upload date, newest first, each with its delta against the
      // previous upload — the series behind the card.
      uploadDateSeries: uploadSummary.series,
      latestUploadCount: totalTransactions,
      latestTime: useUploadBatch ? uploadDisplayTime : (useWorkbook ? latestWeekly?.date?.getTime?.() || latestWeekly?.date || dataViz.latestDate : analytics.latestDataTime || analytics.latestUploadTime),
      latestDataTime: useUploadBatch ? uploadDisplayTime : (useWorkbook ? latestWeekly?.date?.getTime?.() || latestWeekly?.date || dataViz.latestDate : analytics.latestDataTime || analytics.latestUploadTime),
      currentWindow: useUploadBatch ? { key: toDateKey(uploadDisplayTime), date: uploadBatchDate, label: formatUtcDateLabel(uploadDisplayTime), total: totalTransactions, source: 'latest-upload' } : (useWorkbook ? { key: dataViz.latestKey, date: dataViz.latestDate, total: totalTransactions } : analytics.currentWindow || null),
      previousWindow: useUploadBatch && useWorkbook ? { key: dataViz.latestKey, date: dataViz.latestDate, total: previousTotalTransactions, source: 'summary.xlsx' } : (useWorkbook ? { key: dataViz.previousKey, date: dataViz.previousDate, total: previousTotalTransactions } : analytics.previousWindow || null),
      latestUploadBatch: useUploadBatch ? uploadBatch : null,
      trend,
      unitTrend,
      transactionSections,
      transactionDivisions,
      // False when the previous upload predates per-upload snapshots, so the UI
      // hides the per-section delta rather than showing a fabricated zero.
      sectionDeltaAvailable: uploadSummary.sectionDeltaAvailable,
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
    const payload = await dashboardPayloadWithinLimit();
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
  // Only the cold build — no snapshot exists yet — is "setup". Admin clients
  // lock every page but the dashboard while `running` is true, and this used to
  // report every background refresh as running: the end of each upload, every
  // 30-minute stale refresh and the startup warm-up. Admins were thrown back to
  // the dashboard with the Upload menu and every other page disabled, even though
  // stale-while-revalidate keeps serving the previous snapshot throughout.
  const coldSetup = status.loading && !status.baseReady;
  const step = coldSetup
    ? 'loading-records'
    : status.analyticsReady
      ? 'ready'
      : 'starting';

  return res.json({
    running: coldSetup,
    refreshing: status.loading,
    step,
    process: coldSetup ? 'Loading dashboard data' : (status.analyticsReady ? 'Dashboard cache ready' : 'Waiting for dashboard request'),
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
    const payload = await dashboardPayloadWithinLimit();
    return res.json(payload.transactionSummary);
  } catch (error) {
    return next(error);
  }
};

export const getDashboardData = async (req, res, next) => {
  try {
    if (req.query?.refresh === 'true') await boundedRefresh();
    const payload = await dashboardPayloadWithinLimit();
    return res.json(payload);
  } catch (error) {
    return next(error);
  }
};