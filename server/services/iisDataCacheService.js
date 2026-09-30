import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { gunzip, gzip } from 'node:zlib';
import mongoose from 'mongoose';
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
  // IIS Glitches is derived from this snapshot too. It used to run its own
  // query, which matched 51,574 of 51,608 rows (nearly every row has an open
  // status) — a second full download at startup, after uploads and every 30
  // minutes, competing for the same throttled link.
  'companyName', 'subject', 'transactionDate', 'createdAt',
  // Drives the incremental refresh below.
  'updatedAt',
])].join(' ');

// ── Incremental sync ────────────────────────────────────────────────────────
// The snapshot is ~51k rows / ~34 MB, and the Atlas link measured ~80-230 KB/s,
// so every full reload took 2.5-9 minutes. It ran on every restart, after every
// upload and on every 30-minute refresh — ~1.6 GB a day re-downloading rows that
// had not changed — and requests waiting on it hit nginx's 60s limit as 504s.
//
// Now only a restart with no disk snapshot (or the daily resync) does a full
// read. Everything else fetches rows whose `updatedAt` moved since the last
// sync. Every write path to iis-data goes through Mongoose with timestamps on,
// so `updatedAt` is reliable; deletions are caught by comparing counts.
const FULL_RESYNC_MS = 24 * 60 * 60 * 1000;
// Re-read a margin before the last sync so a write stamped by a machine with a
// slightly slow clock (a dev PC pointed at this database) is never skipped.
const SYNC_OVERLAP_MS = 10 * 60 * 1000;
const SNAPSHOT_DIR = process.env.IIS_SNAPSHOT_DIR || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.cache');
const SNAPSHOT_FILE = path.join(SNAPSHOT_DIR, 'iis-base-snapshot.ejson.gz');
const SNAPSHOT_FORMAT = 1;
const { EJSON } = mongoose.mongo.BSON;
const gzipAsync = promisify(gzip);
const gunzipAsync = promisify(gunzip);

let baseCache = null;
let baseRequest = null;
let baseVersion = 0;
let baseRequestStartedAt = null;
let analyticsCache = null;
let receiverGroupsCache = null;
let uploadWindowCache = null;
// Rows keyed by _id, the latest `updatedAt` seen, and when a full read last ran.
let syncState = null;

const isFresh = (entry) => entry && Date.now() - entry.createdAt < CACHE_TTL_MS;

const latestUpdatedAt = (rows) => rows.reduce((latest, row) => {
  const time = row.updatedAt ? new Date(row.updatedAt).getTime() : 0;
  return time > latest ? time : latest;
}, 0);

const loadSnapshotFromDisk = async () => {
  try {
    const raw = (await gunzipAsync(await readFile(SNAPSHOT_FILE))).toString('utf8');
    // Relaxed EJSON: numbers come back as plain JS numbers, Dates and ObjectIds
    // as themselves — the same types `.lean()` returns. Canonical mode would
    // hand back Int32/Double wrapper objects for every number in every row.
    const snapshot = EJSON.parse(raw, { relaxed: true });
    if (snapshot?.format !== SNAPSHOT_FORMAT || snapshot.fields !== BASE_TRANSACTION_FIELDS || !Array.isArray(snapshot.transactions)) return null;
    return snapshot;
  } catch {
    return null; // missing, unreadable or from another schema: fall back to a full read
  }
};

// Written to a temp file and renamed, so a crash mid-write never leaves a
// truncated snapshot for the next start to load.
const saveSnapshotToDisk = async () => {
  if (!syncState) return;
  try {
    // Serialised before the first await so the file is one consistent instant
    // even if another sync starts while it is being written.
    const body = EJSON.stringify({
      format: SNAPSHOT_FORMAT,
      fields: BASE_TRANSACTION_FIELDS,
      syncedTo: syncState.syncedTo,
      fullSyncAt: syncState.fullSyncAt,
      transactions: [...syncState.rows.values()],
    }, { relaxed: true });
    await mkdir(SNAPSHOT_DIR, { recursive: true });
    const tmp = `${SNAPSHOT_FILE}.tmp`;
    await writeFile(tmp, await gzipAsync(body));
    await rename(tmp, SNAPSHOT_FILE);
  } catch (error) {
    console.warn('[iis-cache] snapshot not saved:', error.message);
  }
};

const fetchAllTransactions = () => IISTransaction.find({}).select(BASE_TRANSACTION_FIELDS).lean().maxTimeMS(45000);

const syncTransactions = async () => {
  const needsFullRead = !syncState || Date.now() - syncState.fullSyncAt > FULL_RESYNC_MS;
  if (needsFullRead) {
    const rows = await fetchAllTransactions();
    syncState = { rows: new Map(rows.map((row) => [String(row._id), row])), syncedTo: latestUpdatedAt(rows), fullSyncAt: Date.now() };
    return { mode: 'full', fetched: rows.length };
  }

  const since = new Date(Math.max(0, syncState.syncedTo - SYNC_OVERLAP_MS));
  const [changed, serverCount] = await Promise.all([
    IISTransaction.find({ updatedAt: { $gte: since } }).select(BASE_TRANSACTION_FIELDS).lean().maxTimeMS(45000),
    IISTransaction.countDocuments({}).maxTimeMS(15000),
  ]);
  changed.forEach((row) => syncState.rows.set(String(row._id), row));
  syncState.syncedTo = Math.max(syncState.syncedTo, latestUpdatedAt(changed));

  // Local rows are a superset of the server's (inserts arrive via `changed`),
  // so equal counts mean nothing was deleted. Only on a mismatch pay for the
  // id list (~1 MB) to find what went.
  let removed = 0;
  if (syncState.rows.size !== serverCount) {
    const ids = new Set((await IISTransaction.find({}).select('_id').lean().maxTimeMS(45000)).map((row) => String(row._id)));
    [...syncState.rows.keys()].forEach((id) => {
      if (!ids.has(id)) { syncState.rows.delete(id); removed += 1; }
    });
  }
  return { mode: 'incremental', fetched: changed.length, removed };
};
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
  baseRequest = (async () => {
    // First refresh after a restart: resume from the disk snapshot, so only
    // the rows changed while the server was down cross the network.
    if (!syncState) {
      const snapshot = await loadSnapshotFromDisk();
      if (snapshot) {
        syncState = {
          rows: new Map(snapshot.transactions.map((row) => [String(row._id), row])),
          syncedTo: snapshot.syncedTo,
          fullSyncAt: snapshot.fullSyncAt,
        };
      }
    }
    const [result, personnel] = await Promise.all([
      syncTransactions(),
      IISPersonnel.find({}).lean().maxTimeMS(15000),
    ]);
    console.log(`[iis-cache] ${result.mode} sync: ${result.fetched} rows fetched${result.removed ? `, ${result.removed} removed` : ''} in ${((Date.now() - baseRequestStartedAt) / 1000).toFixed(1)}s`);
    if (result.mode === 'full' || result.fetched || result.removed) saveSnapshotToDisk();
    return [[...syncState.rows.values()], personnel];
  })()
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

/**
 * The shared transaction snapshot plus its version, for callers that derive
 * their own view of it (IIS Glitches). The version changes whenever the
 * snapshot is replaced, so a derived result keyed on it can never go stale.
 */
export const getIisBaseTransactions = async () => {
  const { transactions } = await getBaseData();
  return { transactions, version: baseCache?.version ?? baseVersion };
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
