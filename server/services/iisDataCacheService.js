import IISTransaction from '../models/IISTransaction.js';
import IISPersonnel from '../models/IISPersonnel.js';
import {
  TRANSACTION_ANALYTICS_FIELDS,
  buildIisTransactionAnalytics,
  buildPersonnelIndex,
  findPersonnelMatch,
  normalizePersonKey,
  parseIisDateTime,
  selectLatestUploadBatch,
} from '../utils/iisTransactionAnalytics.js';

// Remote Mongo hydration of the full `iis-data` collection is slow (~20-25s for
// ~29k docs). Keep the base snapshot warm for 30 minutes and serve it
// stale-while-revalidate so dashboard / IIS Data Management requests never block
// on a full collection scan after the first warm-up.
const CACHE_TTL_MS = 30 * 60 * 1000;

const ANALYTICS_TRANSACTION_CACHE_FIELDS = [TRANSACTION_ANALYTICS_FIELDS, 'dateStarted'].join(' ');

const RECEIVER_GROUP_TRANSACTION_CACHE_FIELDS = [
  'transactionKey', 'transactionNo', 'receiverName', 'receiverEmployee',
  'senderName', 'senderEmployee', 'type', 'status', 'sourceFile',
  'dateLastActed', 'dateStarted', 'daysFromLastActed', 'uploadedAt',
  'receiverMatchStatus',
].join(' ');

let analyticsBaseCache = null;
let analyticsBaseRequest = null;
let analyticsBaseVersion = 0;
let analyticsBaseRequestStartedAt = null;
let receiverBaseCache = null;
let receiverBaseRequest = null;
let receiverBaseVersion = 0;
let receiverBaseRequestStartedAt = null;
let analyticsCache = null;
let receiverGroupsCache = null;

const isFresh = (entry) => entry && Date.now() - entry.createdAt < CACHE_TTL_MS;
const cleanText = (value = '') => String(value || '').replace(/\s+/g, ' ').trim();

const compactEmployee = (employee) => employee ? {
  _id: String(employee._id),
  embId: employee.embId || '',
  name: employee.name || '',
  employeeType: employee.employeeType || '',
  division: employee.division || '',
  section: employee.section || '',
  status: employee.status || '',
} : null;

export const invalidateIisDataCache = () => {
  // Preserve the last good snapshot and derived analytics so requests can keep
  // serving stale data while a background refresh rebuilds the cache.
  // When the refreshed base snapshot lands it bumps `baseVersion`, which causes
  // the derived caches to be recomputed lazily on the next read.
  if (!analyticsBaseCache) {
    analyticsCache = null;
  }
  if (!receiverBaseCache) {
    receiverGroupsCache = null;
  }

  // Kick off a background refresh so the next request is served from a warm
  // snapshot instead of blocking on a full collection scan (e.g. after upload).
  refreshAnalyticsBaseData().catch(() => {});
  if (receiverBaseCache || receiverGroupsCache) refreshReceiverBaseData().catch(() => {});
};

const refreshAnalyticsBaseData = () => {
  if (analyticsBaseRequest) return analyticsBaseRequest;
  analyticsBaseRequestStartedAt = Date.now();
  analyticsBaseRequest = Promise.all([
    IISTransaction.find({}).select(ANALYTICS_TRANSACTION_CACHE_FIELDS).lean().maxTimeMS(45000),
    IISPersonnel.find({}).lean().maxTimeMS(15000),
  ])
    .then(([transactions, personnel]) => {
      const value = { transactions, personnel };
      analyticsBaseVersion += 1;
      analyticsBaseCache = { value, createdAt: Date.now(), version: analyticsBaseVersion };
      return value;
    })
    .finally(() => {
      analyticsBaseRequest = null;
      analyticsBaseRequestStartedAt = null;
    });
  return analyticsBaseRequest;
};

const refreshReceiverBaseData = () => {
  if (receiverBaseRequest) return receiverBaseRequest;
  receiverBaseRequestStartedAt = Date.now();
  receiverBaseRequest = Promise.all([
    IISTransaction.find({}).select(RECEIVER_GROUP_TRANSACTION_CACHE_FIELDS).lean().maxTimeMS(45000),
    IISPersonnel.find({}).lean().maxTimeMS(15000),
  ])
    .then(([transactions, personnel]) => {
      const value = { transactions, personnel };
      receiverBaseVersion += 1;
      receiverBaseCache = { value, createdAt: Date.now(), version: receiverBaseVersion };
      return value;
    })
    .finally(() => {
      receiverBaseRequest = null;
      receiverBaseRequestStartedAt = null;
    });
  return receiverBaseRequest;
};

const getAnalyticsBaseData = async () => {
  if (isFresh(analyticsBaseCache)) return analyticsBaseCache.value;
  // Stale-while-revalidate: when a snapshot already exists, return it
  // immediately and refresh in the background. Only the very first request
  // (cold cache) waits for the full collection scan.
  if (analyticsBaseCache) {
    refreshAnalyticsBaseData().catch(() => {});
    return analyticsBaseCache.value;
  }
  return refreshAnalyticsBaseData();
};

const getReceiverBaseData = async () => {
  if (isFresh(receiverBaseCache)) return receiverBaseCache.value;
  if (receiverBaseCache) {
    refreshReceiverBaseData().catch(() => {});
    return receiverBaseCache.value;
  }
  return refreshReceiverBaseData();
};

export const warmIisDataCaches = async () => {
  try {
    await getCachedIisAnalytics();
    getCachedReceiverGroups().catch(() => {});
  } catch (error) {
    console.warn('IIS cache warm-up skipped:', error.message);
  }
};

// Force a blocking rebuild of the base snapshots (analytics + receiver groups)
// so the very next read reflects freshly uploaded data. Used by the dashboard's
// opt-in `?refresh=true` request after an upload; normal reads stay on SWR.
export const refreshIisDataCachesNow = async () => {
  const analyticsRefresh = refreshAnalyticsBaseData();
  refreshReceiverBaseData().catch(() => {}); // warm receiver groups in background
  await analyticsRefresh;
};

export const getIisCacheStatus = () => ({
  loading: Boolean(analyticsBaseRequest),
  baseReady: Boolean(analyticsBaseCache),
  analyticsReady: Boolean(analyticsCache),
  receiverGroupsReady: Boolean(receiverGroupsCache),
  baseFresh: isFresh(analyticsBaseCache),
  startedAt: analyticsBaseRequestStartedAt ? new Date(analyticsBaseRequestStartedAt).toISOString() : null,
  updatedAt: analyticsBaseCache?.createdAt ? new Date(analyticsBaseCache.createdAt).toISOString() : null,
});

const buildReceiverGroups = (transactions, personnel) => {
  const personnelIndex = buildPersonnelIndex(personnel);
  const groupMap = new Map();

  transactions.forEach((row) => {
    const rawReceiverName = cleanText(row.receiverName) || 'Unassigned Receiver';
    const matchedEmployee = findPersonnelMatch(rawReceiverName, row.receiverEmployee, personnelIndex);
    const employee = compactEmployee(matchedEmployee || row.receiverEmployee);
    const key = employee?._id || normalizePersonKey(rawReceiverName) || 'unassigned';

    if (!groupMap.has(key)) {
      groupMap.set(key, {
        key,
        receiverName: employee?.name || rawReceiverName,
        receiverEmployee: employee,
        rawReceiverNames: new Set(),
        senders: new Set(),
        types: new Set(),
        statuses: new Set(),
        sourceFiles: new Set(),
        threadKeys: new Set(),
        rowCount: 0,
        daysTotal: 0,
        latestTime: 0,
        latest: null,
        reviewCount: 0,
        transactions: [],
        threads: [],
      });
    }

    const group = groupMap.get(key);
    group.rawReceiverNames.add(rawReceiverName);
    if (!group.receiverEmployee && employee) group.receiverEmployee = employee;
    if (employee?.name) group.receiverName = employee.name;
    if (row.senderEmployee?.name || row.senderName) group.senders.add(row.senderEmployee?.name || row.senderName);
    if (row.type) group.types.add(row.type);
    if (row.status) group.statuses.add(row.status);
    if (row.sourceFile) group.sourceFiles.add(row.sourceFile);
    group.threadKeys.add(row.transactionNo || row.transactionKey || `${rawReceiverName}:${group.rowCount}`);
    group.rowCount += 1;
    if (row.receiverMatchStatus === 'review' || row.receiverMatchStatus === 'unmatched') group.reviewCount += 1;

    const days = Number(row.daysFromLastActed);
    group.daysTotal += Number.isFinite(days) ? days : 0;

    const latestTime = parseIisDateTime(row.dateLastActed || row.dateStarted);
    if (latestTime >= group.latestTime) {
      group.latestTime = latestTime;
      group.latest = {
        dateLastActed: row.dateLastActed || '',
        dateStarted: row.dateStarted || '',
      };
    }
  });

  return [...groupMap.values()]
    .map((group) => ({
      ...group,
      rawReceiverNames: [...group.rawReceiverNames],
      senders: [...group.senders],
      types: [...group.types],
      statuses: [...group.statuses],
      sourceFiles: [...group.sourceFiles],
      threadCount: group.threadKeys.size,
      avgDays: group.rowCount ? Number((group.daysTotal / group.rowCount).toFixed(1)) : 0,
      needsReview: group.reviewCount > 0,
      threadKeys: undefined,
      daysTotal: undefined,
    }))
    .sort((left, right) => right.latestTime - left.latestTime);
};

// Debug-safe matching diagnostics: summarises how many receiver groups matched
// an HR-PMS account so admins can spot matching-health regressions after uploads.
const logReceiverMatchDiagnostics = (groups = []) => {
  const total = groups.length;
  const matched = groups.filter((group) => group.receiverEmployee).length;
  const review = groups.filter((group) => group.needsReview).length;
  const unmatched = total - matched;
  if (unmatched > 0 || review > 0) {
    const sample = groups.filter((group) => !group.receiverEmployee).slice(0, 5).map((group) => group.receiverName);
    console.log(`[iis-matching] receivers total=${total} matched=${matched} unmatched=${unmatched} needsReview=${review}. Unmatched sample: ${sample.join(' | ') || 'none'}`);
  }
};

export const getCachedIisAnalytics = async () => {
  const { transactions, personnel } = await getAnalyticsBaseData();
  if (analyticsCache && analyticsCache.version === analyticsBaseCache?.version) return analyticsCache.value;
  const value = buildIisTransactionAnalytics(transactions, personnel);
  analyticsCache = { value, version: analyticsBaseCache?.version ?? analyticsBaseVersion };
  return value;
};

export const getCachedReceiverGroups = async () => {
  const { transactions, personnel } = await getReceiverBaseData();
  if (receiverGroupsCache && receiverGroupsCache.version === receiverBaseCache?.version) return receiverGroupsCache.value;
  const latestBatch = selectLatestUploadBatch(transactions);
  const value = buildReceiverGroups(latestBatch.rows.length ? latestBatch.rows : transactions, personnel);
  logReceiverMatchDiagnostics(value);
  receiverGroupsCache = { value, version: receiverBaseCache?.version ?? receiverBaseVersion };
  return value;
};