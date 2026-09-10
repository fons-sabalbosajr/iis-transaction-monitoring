import IISTransaction from '../models/IISTransaction.js';
import IISPersonnel from '../models/IISPersonnel.js';
import { CACHE_SCOPES, broadcastInvalidate, onRemoteInvalidate } from './clusterBus.js';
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

// ONE base snapshot serves both derived caches. Analytics and receiver groups
// used to each run their own full-collection scan over near-identical field
// sets, so a cold start (or any invalidation) paid for ~29k documents twice and
// held two copies of them in the heap. The union below is barely larger than
// either original projection.
// `senderEmployee` is deliberately NOT projected. It is an embedded subdocument
// on every row and its only consumer is the sender-name display set below, which
// falls back to the plain `senderName` string. Carrying it cost 10 MB of transfer
// and ~1.1s on every snapshot rebuild (40.7 MB / 5.9s with it, 30 MB / 4.8s
// without) for a value that is only ever shown as a name.
const BASE_TRANSACTION_FIELDS = [...new Set([
  ...TRANSACTION_ANALYTICS_FIELDS.split(' '),
  // Receiver-group extras.
  'transactionKey', 'transactionNo', 'senderName',
  'status', 'sourceFile', 'receiverMatchStatus', 'dateStarted',
])].join(' ');

let baseCache = null;
let baseRequest = null;
let baseVersion = 0;
let baseRequestStartedAt = null;
let analyticsCache = null;
let receiverGroupsCache = null;
let uploadWindowCache = null;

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

const refreshBaseData = () => {
  if (baseRequest) return baseRequest;
  baseRequestStartedAt = Date.now();
  baseRequest = Promise.all([
    IISTransaction.find({}).select(BASE_TRANSACTION_FIELDS).lean().maxTimeMS(45000),
    IISPersonnel.find({}).lean().maxTimeMS(15000),
  ])
    .then(([transactions, personnel]) => {
      const value = { transactions, personnel };
      baseVersion += 1;
      baseCache = { value, createdAt: Date.now(), version: baseVersion };
      // The upload window is derived from the same rows, so recompute it here
      // rather than making callers scan the collection for it separately.
      uploadWindowCache = { value: selectLatestUploadBatch(transactions), version: baseVersion };
      return value;
    })
    .finally(() => {
      baseRequest = null;
      baseRequestStartedAt = null;
    });
  return baseRequest;
};

const getBaseData = async () => {
  if (isFresh(baseCache)) return baseCache.value;
  // Stale-while-revalidate: when a snapshot already exists, return it
  // immediately and refresh in the background. Only the very first request
  // (cold cache) waits for the full collection scan.
  if (baseCache) {
    refreshBaseData().catch(() => {});
    return baseCache.value;
  }
  return refreshBaseData();
};

/**
 * Drop the derived caches and start a background rebuild.
 *
 * @param {object}  options
 * @param {boolean} options.broadcast Announce to sibling workers in clustered
 *   mode. False when this call IS the reaction to a sibling's announcement,
 *   which would otherwise loop.
 */
export const invalidateIisDataCache = ({ broadcast = true } = {}) => {
  if (broadcast) broadcastInvalidate(CACHE_SCOPES.IIS_DATA);
  return invalidateIisDataCacheLocal();
};

onRemoteInvalidate(CACHE_SCOPES.IIS_DATA, () => invalidateIisDataCacheLocal());

const invalidateIisDataCacheLocal = () => {
  // Preserve the last good snapshot and derived analytics so requests can keep
  // serving stale data while a background refresh rebuilds the cache.
  // When the refreshed base snapshot lands it bumps `baseVersion`, which causes
  // the derived caches to be recomputed lazily on the next read.
  if (!baseCache) {
    analyticsCache = null;
    receiverGroupsCache = null;
    uploadWindowCache = null;
  }
  // Kick off a background refresh so the next request is served from a warm
  // snapshot instead of blocking on a full collection scan (e.g. after upload).
  refreshBaseData().catch(() => {});
};

export const warmIisDataCaches = async () => {
  try {
    await getCachedIisAnalytics();
    getCachedReceiverGroups().catch(() => {});
  } catch (error) {
    console.warn('IIS cache warm-up skipped:', error.message);
  }
};

// Force a blocking rebuild of the base snapshot so the very next read reflects
// freshly uploaded data. Used by the dashboard's opt-in `?refresh=true` request
// after an upload; normal reads stay on SWR.
export const refreshIisDataCachesNow = async () => {
  await refreshBaseData();
};

export const getIisCacheStatus = () => ({
  loading: Boolean(baseRequest),
  baseReady: Boolean(baseCache),
  analyticsReady: Boolean(analyticsCache),
  receiverGroupsReady: Boolean(receiverGroupsCache),
  baseFresh: isFresh(baseCache),
  startedAt: baseRequestStartedAt ? new Date(baseRequestStartedAt).toISOString() : null,
  updatedAt: baseCache?.createdAt ? new Date(baseCache.createdAt).toISOString() : null,
  rowCount: baseCache?.value?.transactions?.length ?? 0,
});

/**
 * The `uploadedAt` window of the most recent upload wave, e.g.
 * `{ startTime, endTime, count }`.
 *
 * Callers previously derived this by pulling every document's `uploadedAt` from
 * Mongo on each request — a full scan of ~29k rows per transaction-list call,
 * uncached, purely to find two timestamps. It comes off the warm snapshot now.
 * Returns null while no snapshot exists so callers can fall back to "no filter"
 * rather than block a cold request on a full scan.
 */
export const getLatestUploadWindow = async () => {
  if (uploadWindowCache && uploadWindowCache.version === baseCache?.version) return uploadWindowCache.value;
  const { transactions } = await getBaseData();
  if (uploadWindowCache && uploadWindowCache.version === baseCache?.version) return uploadWindowCache.value;
  const value = selectLatestUploadBatch(transactions);
  uploadWindowCache = { value, version: baseCache?.version ?? baseVersion };
  return value;
};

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
    if (row.senderName) group.senders.add(row.senderName);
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
  const { transactions, personnel } = await getBaseData();
  if (analyticsCache && analyticsCache.version === baseCache?.version) return analyticsCache.value;
  const value = buildIisTransactionAnalytics(transactions, personnel);
  analyticsCache = { value, version: baseCache?.version ?? baseVersion };
  return value;
};

export const getCachedReceiverGroups = async () => {
  const { transactions, personnel } = await getBaseData();
  if (receiverGroupsCache && receiverGroupsCache.version === baseCache?.version) return receiverGroupsCache.value;
  const latestBatch = await getLatestUploadWindow();
  const value = buildReceiverGroups(latestBatch.rows?.length ? latestBatch.rows : transactions, personnel);
  logReceiverMatchDiagnostics(value);
  receiverGroupsCache = { value, version: baseCache?.version ?? baseVersion };
  return value;
};
