import IISTransaction from '../models/IISTransaction.js';
import { getCachedIisAnalytics, getCachedMonitoringSummaries, getIisDataCacheStatus, getIisDataCacheVersion } from '../services/iisDataCacheService.js';
import { loadDataVizMonitoringRows, loadUnitHistory, loadWeeklyHistory } from '../utils/excelHistoryUtils.js';
import { formatUtcDateLabel, normalizePersonKey, parseIisDateTime, toDateKey } from '../utils/iisTransactionAnalytics.js';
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
const DASHBOARD_PAYLOAD_TTL_MS = 5 * 60 * 1000;
const LATEST_UPLOAD_WINDOW_MS = 2 * 60 * 60 * 1000;
let dashboardPayloadCache = null;
let dashboardPayloadRequest = null;
let publicDashboardPayloadRequest = null;
let dashboardSetupStatus = {
  running: false,
  process: 'Ready',
  step: 'idle',
  startedAt: null,
  endedAt: null,
};

const updateDashboardSetupStatus = (patch = {}) => {
  dashboardSetupStatus = { ...dashboardSetupStatus, ...patch, updatedAt: Date.now() };
  return dashboardSetupStatus;
};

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

  const uploadDataTime = uploadBatch?.dataEndTime || uploadBatch?.endTime;
  if (!uploadDataTime) return points;
  const key = toDateKey(uploadDataTime).slice(0, 7);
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

const dashboardMonitoringRows = (rows = []) => rows.map((row) => {
  const history = Array.isArray(row.pendingHistory)
    ? row.pendingHistory
        .filter((entry) => entry?.date)
        .filter((entry) => new Date(entry.date).getTime() >= Date.UTC(2026, 0, 1))
        .sort((left, right) => new Date(left.date) - new Date(right.date))
    : [];
  const countedHistory = history.filter((entry) => entry.count !== null && entry.count !== undefined);
  const latest = countedHistory[countedHistory.length - 1] || null;
  const previous = countedHistory[countedHistory.length - 2] || null;
  return {
    summaryKey: row.summaryKey,
    embId: row.embId,
    employeeName: row.employeeName,
    employeeType: row.employeeType,
    division: row.division,
    section: row.section,
    status: row.status,
    matchedPersonnel: row.matchedPersonnel,
    pendingHistory: history,
    latestPendingDate: latest?.date || row.latestPendingDate || null,
    latestPendingLabel: latest?.label || row.latestPendingLabel || '',
    latestPendingCount: latest?.count ?? row.latestPendingCount ?? 0,
    previousPendingCount: previous?.count ?? row.previousPendingCount ?? 0,
    averageDaysFromLastActed: row.averageDaysFromLastActed || 0,
  };
});

const loadLatestUploadAnalytics = async () => {
  const latest = await IISTransaction.findOne({ uploadedAt: { $exists: true, $ne: null } })
    .select('uploadedAt')
    .sort({ uploadedAt: -1 })
    .lean()
    .maxTimeMS(5000);
  if (!latest?.uploadedAt) {
    return {
      latestUploadBatch: null,
      transactionSections: [],
      transactionTypes: [],
    };
  }

  const endTime = new Date(latest.uploadedAt).getTime();
  const startTime = endTime - LATEST_UPLOAD_WINDOW_MS;
  const uploadFilter = {
    uploadedAt: {
      $gte: new Date(startTime),
      $lte: new Date(endTime),
    },
  };

  const uploadRows = await IISTransaction.find(uploadFilter)
    .select('dateLastActed dateStarted daysFromLastActed type receiverName receiverEmployee uploadedAt')
    .lean()
    .maxTimeMS(10000);

  const sectionMap = new Map();
  const typeMap = new Map();
  const personnelMap = new Map();
  let dataEndTime = 0;
  uploadRows.forEach((row) => {
    const dataTime = parseIisDateTime(row.dateLastActed || row.dateStarted) || new Date(row.uploadedAt || 0).getTime() || endTime;
    dataEndTime = Math.max(dataEndTime, dataTime);
    const section = row.receiverEmployee?.section || 'Unassigned';
    const sectionEntry = sectionMap.get(section) || { key: section, section, count: 0, latest: 0 };
    sectionEntry.count += 1;
    sectionEntry.latest = Math.max(sectionEntry.latest, dataTime);
    sectionMap.set(section, sectionEntry);

    const type = row.type || 'Unspecified';
    const target = typeMap.get(type) || { type, key: type, count: 0, latest: 0, sections: {} };
    target.count += 1;
    target.latest = Math.max(target.latest, dataTime);
    target.sections[section] = (target.sections[section] || 0) + 1;
    typeMap.set(type, target);

    const employeeName = row.receiverEmployee?.name || row.receiverName || 'Unassigned Receiver';
    const personKey = String(row.receiverEmployee?._id || '').trim() || normalizePersonKey(employeeName);
    const person = personnelMap.get(personKey) || {
      summaryKey: personKey,
      embId: row.receiverEmployee?.embId || '',
      employeeName,
      employeeType: row.receiverEmployee?.employeeType || '',
      division: row.receiverEmployee?.division || 'Unassigned',
      section,
      status: row.receiverEmployee?.status || '',
      matchedPersonnel: Boolean(row.receiverEmployee),
      latestDataTime: 0,
      latestPendingCount: 0,
      daysTotal: 0,
    };
    person.latestPendingCount += 1;
    person.daysTotal += Number(row.daysFromLastActed || 0);
    person.latestDataTime = Math.max(person.latestDataTime, dataTime);
    personnelMap.set(personKey, person);
  });
  const uploadSnapshotTime = dataEndTime || endTime;
  const uploadSnapshotDate = new Date(uploadSnapshotTime).toISOString();
  const uploadSnapshotLabel = formatUtcDateLabel(uploadSnapshotTime);

  return {
    latestUploadBatch: { count: uploadRows.length, startTime, endTime, dataEndTime: uploadSnapshotTime, maxGapMs: LATEST_UPLOAD_WINDOW_MS },
    transactionSections: [...sectionMap.values()].sort((left, right) => right.count - left.count).slice(0, 100),
    transactionTypes: [...typeMap.values()].sort((left, right) => right.count - left.count),
    monitoringRows: [...personnelMap.values()]
      .map((row) => ({
        summaryKey: row.summaryKey,
        embId: row.embId,
        employeeName: row.employeeName,
        employeeType: row.employeeType,
        division: row.division,
        section: row.section,
        status: row.status,
        matchedPersonnel: row.matchedPersonnel,
        pendingHistory: [{ date: uploadSnapshotDate, label: uploadSnapshotLabel, count: row.latestPendingCount }],
        latestPendingDate: uploadSnapshotDate,
        latestPendingLabel: uploadSnapshotLabel,
        latestPendingCount: row.latestPendingCount,
        previousPendingCount: 0,
        averageDaysFromLastActed: row.latestPendingCount ? row.daysTotal / row.latestPendingCount : 0,
        source: 'latest-upload',
      }))
      .sort((left, right) => right.latestPendingCount - left.latestPendingCount || left.employeeName.localeCompare(right.employeeName)),
  };
};

const monitoringMetaFromRows = (rows = []) => {
  const dates = new Map();
  rows.forEach((row) => {
    (row.pendingHistory || []).forEach((entry) => {
      if (!entry?.date || entry.count === null || entry.count === undefined) return;
      const time = new Date(entry.date).getTime();
      if (!time || Number.isNaN(time)) return;
      dates.set(toDateKey(time), { key: toDateKey(time), date: new Date(time).toISOString() });
    });
  });
  const ordered = [...dates.values()].sort((left, right) => left.key.localeCompare(right.key));
  const latest = ordered[ordered.length - 1] || null;
  const previous = ordered[ordered.length - 2] || null;
  return {
    latestDate: latest?.date || null,
    latestKey: latest?.key || '',
    previousDate: previous?.date || null,
    previousKey: previous?.key || '',
  };
};

const buildDashboardAnalyticsPayloadFresh = async ({ trackSetup = true } = {}) => {
  const startedAt = Date.now();
  if (trackSetup) {
    updateDashboardSetupStatus({
      running: true,
      process: 'Starting admin dashboard data setup',
      step: 'starting',
      startedAt,
      endedAt: null,
      error: '',
    });
  }
  const [latestUploadAnalytics, weeklyHistory, unitHistory, storedMonitoringRows, iisAnalytics] = await Promise.all([
    loadLatestUploadAnalytics(),
    loadWeeklyHistory(),
    loadUnitHistory(),
    getCachedMonitoringSummaries(),
    getCachedIisAnalytics({ waitForFresh: false }),
  ]);
  const fallbackDataViz = storedMonitoringRows.length ? null : await loadDataVizMonitoringRows();
  if (trackSetup) {
    updateDashboardSetupStatus({
      running: true,
      process: 'Merging IIS records with workbook snapshots',
      step: 'merging-snapshots',
    });
  }
  const dataViz = fallbackDataViz || monitoringMetaFromRows(storedMonitoringRows);
  const workbookRows = fallbackDataViz?.rows || [];
  const sourceMonitoringRows = storedMonitoringRows.length ? storedMonitoringRows : workbookRows;
  const useWorkbook = weeklyHistory.snapshots.length > 0;
  const latestWeekly = weeklyHistory.snapshots[weeklyHistory.snapshots.length - 1] || null;
  const uploadBatch = latestUploadAnalytics.latestUploadBatch || null;
  const uploadBatchNewerThanWorkbook = Boolean(uploadBatch?.endTime && uploadBatch.endTime > new Date(dataViz.latestDate || latestWeekly?.date || 0).getTime());
  const useUploadBatch = Boolean(uploadBatchNewerThanWorkbook && (!weeklyHistory.latestTotal || uploadBatch.count >= weeklyHistory.latestTotal * 0.85));
  const useIisAnalytics = Boolean(iisAnalytics?.currentWindow?.total);
  const latestUnit = unitHistory.snapshots.find((point) => point.key === dataViz.latestKey)
    || unitHistory.snapshots[unitHistory.snapshots.length - 1]
    || null;
  const totalTransactions = useIisAnalytics ? iisAnalytics.currentWindow.total : (useUploadBatch ? uploadBatch.count : (useWorkbook ? weeklyHistory.latestTotal : sourceMonitoringRows.reduce((sum, row) => sum + Number(row.latestPendingCount || 0), 0)));
  const previousTotalTransactions = useIisAnalytics ? (iisAnalytics.previousWindow?.total || 0) : (useUploadBatch && useWorkbook ? weeklyHistory.latestTotal : (useWorkbook ? weeklyHistory.previousTotal : sourceMonitoringRows.reduce((sum, row) => sum + Number(row.previousPendingCount || 0), 0)));
  const rawUnitTrend = useIisAnalytics && iisAnalytics.unitTrend?.length ? iisAnalytics.unitTrend : unitHistory.snapshots;
  const unitTrend = rawUnitTrend.map((point) => ({
    ...point,
    sections: mergeNormalizedSections(point.sections),
  }));
  const sectionMap = new Map();
  const sectionSource = useIisAnalytics && iisAnalytics.transactionSections?.length
    ? iisAnalytics.transactionSections
    : !useUploadBatch && useWorkbook && latestUnit
    ? Object.entries(latestUnit.sections || {}).map(([section, count]) => ({ section, count, latest: latestUnit.key }))
    : latestUploadAnalytics.transactionSections;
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
  const transactionTypes = ((useIisAnalytics && iisAnalytics.transactionTypes?.length ? iisAnalytics.transactionTypes : latestUploadAnalytics.transactionTypes) || [])
    .map((row) => ({
      ...row,
      sections: mergeNormalizedSections(row.sections || {}),
    }))
    .filter((row) => row.count > 0)
    .sort((a, b) => b.count - a.count);
  const trend = useIisAnalytics && iisAnalytics.monthlyTrend?.length
    ? iisAnalytics.monthlyTrend
    : (useWorkbook ? workbookTrend(weeklyHistory.monthlyTotals, useUploadBatch ? uploadBatch : null) : []);
  const workbookMonitoringRows = dashboardMonitoringRows(sourceMonitoringRows);
  const iisMonitoringRows = dashboardMonitoringRows(iisAnalytics?.monitoringRows || []);
  const monitoringRows = useIisAnalytics
    ? [...workbookMonitoringRows, ...iisMonitoringRows]
    : useUploadBatch
    ? [...workbookMonitoringRows, ...(latestUploadAnalytics.monitoringRows || [])]
    : workbookMonitoringRows;
  const activeWindow = useIisAnalytics ? iisAnalytics.currentWindow : null;
  const previousWindow = useIisAnalytics ? iisAnalytics.previousWindow : null;
  const uploadBatchDataTime = useIisAnalytics ? activeWindow?.end : (uploadBatch?.dataEndTime || uploadBatch?.endTime || 0);
  const uploadBatchDate = uploadBatchDataTime ? new Date(uploadBatchDataTime).toISOString() : null;

  const payload = {
    monitoringRows,
    transactionSummary: {
      totalTransactions,
      previousTotalTransactions,
      latestUploadCount: totalTransactions,
      latestTime: useIisAnalytics ? uploadBatchDataTime : (useUploadBatch ? uploadBatchDataTime : (useWorkbook ? latestWeekly?.date?.getTime?.() || latestWeekly?.date || dataViz.latestDate : dataViz.latestDate)),
      latestDataTime: useIisAnalytics ? uploadBatchDataTime : (useUploadBatch ? uploadBatchDataTime : (useWorkbook ? latestWeekly?.date?.getTime?.() || latestWeekly?.date || dataViz.latestDate : dataViz.latestDate)),
      currentWindow: useIisAnalytics ? activeWindow : (useUploadBatch ? { key: toDateKey(uploadBatchDataTime), date: uploadBatchDate, label: formatUtcDateLabel(uploadBatchDataTime), total: totalTransactions, source: 'latest-upload' } : (dataViz.latestKey ? { key: dataViz.latestKey, date: dataViz.latestDate, total: totalTransactions } : null)),
      previousWindow: useIisAnalytics ? previousWindow : (useUploadBatch && dataViz.latestKey ? { key: dataViz.latestKey, date: dataViz.latestDate, total: previousTotalTransactions, source: 'summary.xlsx' } : (dataViz.previousKey ? { key: dataViz.previousKey, date: dataViz.previousDate, total: previousTotalTransactions } : null)),
      latestUploadBatch: useUploadBatch ? uploadBatch : null,
      trend,
      unitTrend,
      transactionSections,
      transactionTypes,
    }
  };
  if (trackSetup) {
    updateDashboardSetupStatus({
      running: false,
      process: 'Admin dashboard setup complete',
      step: 'ready',
      endedAt: Date.now(),
    });
  }
  return payload;
};

const buildDashboardAnalyticsPayload = async ({ trackSetup = true } = {}) => {
  const dataCacheVersion = getIisDataCacheVersion();
  if (
    dashboardPayloadCache
    && dashboardPayloadCache.dataCacheVersion === dataCacheVersion
    && Date.now() - dashboardPayloadCache.createdAt < DASHBOARD_PAYLOAD_TTL_MS
  ) {
    return dashboardPayloadCache.value;
  }
  const request = trackSetup ? dashboardPayloadRequest : publicDashboardPayloadRequest;
  if (!request) {
    const nextRequest = buildDashboardAnalyticsPayloadFresh({ trackSetup })
      .then((value) => {
        dashboardPayloadCache = { value, createdAt: Date.now(), dataCacheVersion: getIisDataCacheVersion() };
        return value;
      })
      .catch((error) => {
        if (trackSetup) {
          updateDashboardSetupStatus({
            running: false,
            process: 'Admin dashboard setup failed',
            step: 'error',
            endedAt: Date.now(),
            error: error?.message || 'Unable to build dashboard data.',
          });
        }
        throw error;
      })
      .finally(() => {
        if (trackSetup) dashboardPayloadRequest = null;
        else publicDashboardPayloadRequest = null;
      });
    if (trackSetup) dashboardPayloadRequest = nextRequest;
    else publicDashboardPayloadRequest = nextRequest;
  }
  return trackSetup ? dashboardPayloadRequest : publicDashboardPayloadRequest;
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
    const payload = await buildDashboardAnalyticsPayload({ trackSetup: false });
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

export const getDashboardData = async (_req, res, next) => {
  try {
    const payload = await buildDashboardAnalyticsPayload();
    return res.json(payload);
  } catch (error) {
    return next(error);
  }
};

export const getDashboardSetupStatus = async (_req, res) => {
  const dataStatus = getIisDataCacheStatus();
  const running = Boolean(dashboardPayloadRequest || dashboardSetupStatus.running || dataStatus.running);
  const activeStatus = dataStatus.running ? dataStatus : dashboardSetupStatus;
  const dashboardCacheReady = Boolean(
    dashboardPayloadCache
    && dashboardPayloadCache.dataCacheVersion === getIisDataCacheVersion()
  );
  return res.json({
    ...activeStatus,
    running,
    cacheReady: dashboardCacheReady,
    hasInFlightRequest: Boolean(dashboardPayloadRequest),
    dashboard: dashboardSetupStatus,
    data: dataStatus,
  });
};
