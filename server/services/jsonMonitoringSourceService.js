import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import IisDataApi from '../models/IisDataApi.js';
import IISPersonnel from '../models/IISPersonnel.js';
import { buildPersonnelIndex, findPersonnelMatch, normalizePersonKey } from '../utils/iisTransactionAnalytics.js';

// ──────────────────────────────────────────────────────────────────────────
// Override DB Connection — JSON file data source
//
// Reads + merges the inbox-summary JSON snapshots stored in `server/data/`.
// Each file is a daily snapshot of pending-inbox counts per employee. Because
// the JSON files have no transaction-level history, the dashboard / IIS Data
// Management views are served from a derived monitoring-row shape that mirrors
// the Excel/IIS source contract, so the existing UI keeps working unchanged.
// ──────────────────────────────────────────────────────────────────────────

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = join(__dirname, '..', 'data');
// Only merge the inbox-summary snapshot files (e.g. inboxsummaryr3*.json).
const FILE_PATTERN = /^inboxsummary.*\.json$/i;
const SAFE_FILE_CHARS = /[^a-z0-9._-]+/gi;
const PROTECTED_SEED_FILES = new Set([
  'inboxsummaryr3.json',
  'inboxsummaryr3-2026-06-15.json',
]);

let _cache = null;
let _cacheSignature = '';
let _backupSyncPromise = null;

const toNumber = (value) => {
  if (value === '' || value === null || value === undefined) return 0;
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
};

const cleanText = (value = '') => String(value ?? '').replace(/\s+/g, ' ').trim();

const toDate = (value) => {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

const formatSnapshotLabel = (date) => {
  if (!date) return '';
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: '2-digit',
    year: 'numeric',
    timeZone: 'UTC',
  });
};

const listDataFiles = () => {
  if (!existsSync(DATA_DIR)) return [];
  return readdirSync(DATA_DIR)
    .filter((name) => FILE_PATTERN.test(name))
    .map((name) => join(DATA_DIR, name))
    .filter((filePath) => {
      try {
        return statSync(filePath).isFile();
      } catch {
        return false;
      }
    })
    .sort();
};

// Signature changes whenever a file is added/removed or its mtime/size changes,
// so the in-memory cache is invalidated automatically when the data updates.
const buildSignature = (files) => files
  .map((filePath) => {
    try {
      const stat = statSync(filePath);
      return `${filePath}:${stat.size}:${stat.mtimeMs}`;
    } catch {
      return `${filePath}:missing`;
    }
  })
  .join('|');

const readJsonFile = (filePath) => {
  try {
    const raw = readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    console.warn(`[jsonMonitoringSource] Failed to read ${filePath}: ${error.message}`);
    return [];
  }
};

const sanitizeUploadFileName = (fileName = '') => {
  const trimmed = String(fileName || '').trim();
  const normalized = trimmed.replace(/\\/g, '/').split('/').pop() || 'upload.json';
  const collapsed = normalized.replace(/\s+/g, '-').replace(SAFE_FILE_CHARS, '-').replace(/-+/g, '-').replace(/^[-.]+|[-.]+$/g, '');
  const baseName = collapsed || 'upload';
  const withExtension = /\.json$/i.test(baseName) ? baseName : `${baseName}.json`;
  return /^inboxsummary/i.test(withExtension) ? withExtension : `inboxsummary-${withExtension}`;
};

const assertUploadRows = (rows, fileName) => {
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error(`${fileName} does not contain a JSON array of rows.`);
  }
  rows.forEach((row, index) => {
    if (!row || typeof row !== 'object' || Array.isArray(row)) {
      throw new Error(`${fileName} row ${index + 1} is not a JSON object.`);
    }
    if (!cleanText(row.employee_name || row.employeeName)) {
      throw new Error(`${fileName} row ${index + 1} is missing employee_name.`);
    }
    if (!toDate(row.summary_date || row.summaryDate || row.created_at)) {
      throw new Error(`${fileName} row ${index + 1} is missing a valid summary_date.`);
    }
  });
};

const createHttpError = (statusCode, message, extra = {}) => Object.assign(new Error(message), { statusCode, ...extra });

const isProtectedSeedFile = (fileName = '') => PROTECTED_SEED_FILES.has(String(fileName || '').trim());

const describeFile = (filePath) => {
  const fileName = filePath.split(/[\\/]/).pop() || '';
  const rows = readJsonFile(filePath);
  const snapshotDateMap = new Map();
  rows.forEach((row) => {
    const date = toDate(row.summary_date || row.summaryDate || row.created_at);
    if (!date) return;
    const key = date.toISOString().slice(0, 10);
    if (!snapshotDateMap.has(key)) snapshotDateMap.set(key, formatSnapshotLabel(date));
  });
  let stat = null;
  try {
    stat = statSync(filePath);
  } catch {
    stat = null;
  }
  const snapshotDates = [...snapshotDateMap.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([key, label]) => ({ key, label }));
  return {
    fileName,
    isProtectedSeed: isProtectedSeedFile(fileName),
    rowCount: rows.length,
    snapshotDates,
    snapshotDateKeys: snapshotDates.map((entry) => entry.key),
    latestSnapshotDate: snapshotDates[snapshotDates.length - 1]?.key || null,
    sizeBytes: stat?.size || 0,
    modifiedAt: stat?.mtime ? stat.mtime.toISOString() : null,
  };
};

const getFileInventory = (files = listDataFiles()) => files
  .map(describeFile)
  .sort((left, right) => {
    if (left.isProtectedSeed !== right.isProtectedSeed) return left.isProtectedSeed ? -1 : 1;
    return String(right.latestSnapshotDate || '').localeCompare(String(left.latestSnapshotDate || ''))
      || left.fileName.localeCompare(right.fileName);
  });

const normalizeUploadCandidate = (file = {}, index = 0) => {
  const fileName = sanitizeUploadFileName(file?.fileName || `upload-${index + 1}.json`);
  const rows = Array.isArray(file?.rows) ? file.rows : null;
  assertUploadRows(rows, fileName);
  const snapshotDateMap = new Map();
  rows.forEach((row) => {
    const date = toDate(row.summary_date || row.summaryDate || row.created_at);
    if (!date) return;
    const key = date.toISOString().slice(0, 10);
    if (!snapshotDateMap.has(key)) snapshotDateMap.set(key, formatSnapshotLabel(date));
  });
  return {
    fileName,
    rows,
    snapshotDateKeys: [...snapshotDateMap.keys()].sort(),
    previewRows: rows.slice(0, 8),
  };
};

const buildUploadConflicts = (incomingFiles, inventory, { replaceFileName = '', allowDateOverwrite = false } = {}) => {
  const targetReplaceName = cleanText(replaceFileName);
  const conflicts = [];

  incomingFiles.forEach((file) => {
    const sameNameFile = inventory.find((item) => item.fileName === file.fileName);
    if (sameNameFile && sameNameFile.fileName !== targetReplaceName) {
      conflicts.push({
        type: 'file-name',
        fileName: file.fileName,
        existingFile: sameNameFile.fileName,
      });
    }

    if (!allowDateOverwrite) {
      inventory.forEach((existingFile) => {
        if (existingFile.fileName === targetReplaceName) return;
        const overlappingDates = file.snapshotDateKeys.filter((dateKey) => existingFile.snapshotDateKeys.includes(dateKey));
        if (overlappingDates.length > 0) {
          conflicts.push({
            type: 'snapshot-date',
            fileName: file.fileName,
            existingFile: existingFile.fileName,
            dates: overlappingDates,
          });
        }
      });
    }
  });

  return conflicts;
};

const normalizeRecord = (record, fileName) => {
  const employeeName = cleanText(record.employee_name || record.employeeName);
  if (!employeeName) return null;
  const summaryDate = toDate(record.summary_date || record.summaryDate || record.created_at);
  if (!summaryDate) return null;
  return {
    rawId: record.id === undefined || record.id === null ? '' : String(record.id),
    userToken: cleanText(record.user_token || record.userToken),
    employeeName,
    region: cleanText(record.region) || 'R3',
    summaryDate,
    dateKey: summaryDate.toISOString().slice(0, 10),
    pendingFromPrevious: toNumber(record.pending_from_previous ?? record.pendingFromPrevious),
    incoming: toNumber(record.incoming),
    received: toNumber(record.received),
    processed: toNumber(record.processed),
    pending: toNumber(record.pending),
    sourceFile: fileName,
    rawCreatedAt: toDate(record.created_at || record.createdAt),
  };
};

/**
 * Average days for the JSON source = estimated days to clear the current
 * pending backlog given recent throughput.
 *   averageDays = currentPending / avgProcessedPerDay
 * When no items were processed across the snapshots, the backlog cannot be
 * drained, so each pending item is treated as a one-day backlog (worst case).
 */
const computeAverageDays = (snapshots, currentPending) => {
  if (!snapshots.length) return 0;
  const totalProcessed = snapshots.reduce((sum, snap) => sum + snap.processed, 0);
  const avgProcessedPerDay = totalProcessed / snapshots.length;
  if (avgProcessedPerDay <= 0) {
    return currentPending > 0 ? Math.round(currentPending) : 0;
  }
  return Math.round((currentPending / avgProcessedPerDay) * 10) / 10;
};

const buildShortLabel = (date) => date.toLocaleDateString('en-US', {
  month: 'short',
  day: '2-digit',
  timeZone: 'UTC',
});

const buildPayload = async (files, signature) => {
  // employeeKey -> { employeeName, region, snapshots: Map<dateKey, snapshot> }
  const employees = new Map();
  const dateLabels = new Map();
  const backupMap = new Map();
  const dateTotals = new Map();
  const dateSectionMetricTotals = new Map();
  let recordCount = 0;
  const personnel = await IISPersonnel.find({ status: 'Active' }).lean();
  const personnelIndex = buildPersonnelIndex(personnel);

  files.forEach((filePath) => {
    const fileName = filePath.split(/[\\/]/).pop();
    readJsonFile(filePath).forEach((rawRecord) => {
      const record = normalizeRecord(rawRecord, fileName);
      if (!record) return;
      recordCount += 1;
      dateLabels.set(record.dateKey, { date: record.summaryDate, label: formatSnapshotLabel(record.summaryDate) });
      dateTotals.set(record.dateKey, (dateTotals.get(record.dateKey) || 0) + record.pending);

      const sourceKey = `${normalizePersonKey(record.employeeName) || record.employeeName.toLowerCase()}:${record.dateKey}`;
      backupMap.set(sourceKey, {
        sourceKey,
        sourceType: 'json',
        rawId: record.rawId,
        userToken: record.userToken,
        employeeName: record.employeeName,
        region: record.region,
        summaryDate: record.summaryDate,
        pendingFromPrevious: record.pendingFromPrevious,
        incoming: record.incoming,
        received: record.received,
        processed: record.processed,
        pending: record.pending,
        sourceFile: record.sourceFile,
        rawCreatedAt: record.rawCreatedAt,
        backupSignature: signature,
      });

      const key = normalizePersonKey(record.employeeName) || record.employeeName.toLowerCase();
      if (!employees.has(key)) {
        employees.set(key, { employeeName: record.employeeName, region: record.region, snapshots: new Map() });
      }
      const employee = employees.get(key);
      if (record.region) employee.region = record.region;
      // Last file wins for a duplicate employee/date pair (files sorted ascending).
      employee.snapshots.set(record.dateKey, record);
    });
  });

  // Ordered, de-duplicated snapshot dates across all employees.
  const orderedDateKeys = [...dateLabels.keys()].sort();
  const orderedDates = orderedDateKeys.map((dateKey) => ({ dateKey, ...dateLabels.get(dateKey) }));
  const latestDate = orderedDates[orderedDates.length - 1] || null;
  const previousDate = orderedDates.length > 1 ? orderedDates[orderedDates.length - 2] : null;

  const monitoringRows = [...employees.values()].map((employee) => {
    const matchedEmployee = findPersonnelMatch(employee.employeeName, null, personnelIndex);
    const canonicalName = matchedEmployee?.name || employee.employeeName;
    const sectionLabel = matchedEmployee?.section || matchedEmployee?.division || employee.region || 'Inbox Summary';
    const snapshots = orderedDateKeys
      .map((dateKey) => employee.snapshots.get(dateKey))
      .filter(Boolean)
      .sort((left, right) => left.summaryDate - right.summaryDate);

    snapshots.forEach((snapshot) => {
      if (!dateSectionMetricTotals.has(snapshot.dateKey)) dateSectionMetricTotals.set(snapshot.dateKey, new Map());
      const sectionMetrics = dateSectionMetricTotals.get(snapshot.dateKey);
      if (!sectionMetrics.has(sectionLabel)) {
        sectionMetrics.set(sectionLabel, { pending: 0, received: 0, processed: 0 });
      }
      const totals = sectionMetrics.get(sectionLabel);
      totals.pending += snapshot.pending;
      totals.received += snapshot.received;
      totals.processed += snapshot.processed;
    });

    // Pending history across every known snapshot date (0 when no record).
    const pendingHistory = orderedDates.map((column) => {
      const snapshot = employee.snapshots.get(column.dateKey);
      return {
        date: column.date.toISOString(),
        label: column.label,
        count: snapshot ? snapshot.pending : 0,
      };
    });

    const latestSnapshot = latestDate ? employee.snapshots.get(latestDate.dateKey) : null;
    const previousSnapshot = previousDate ? employee.snapshots.get(previousDate.dateKey) : null;
    const latestPendingCount = latestSnapshot ? latestSnapshot.pending : (snapshots[snapshots.length - 1]?.pending ?? 0);
    const previousPendingCount = previousSnapshot ? previousSnapshot.pending : 0;

    return {
      summaryKey: normalizePersonKey(canonicalName) || canonicalName.toLowerCase(),
      embId: matchedEmployee?.embId || '',
      employeeName: canonicalName,
      employeeType: matchedEmployee?.employeeType || '',
      // Region maps to Division so the existing dashboard grouping keeps working.
      division: matchedEmployee?.division || employee.region || 'R3',
      section: sectionLabel,
      pendingHistory,
      latestPendingDate: latestDate ? latestDate.date.toISOString() : null,
      latestPendingLabel: latestDate ? latestDate.label : '',
      latestPendingCount,
      previousPendingCount,
      averageDaysFromLastActed: 0,
      matchedPersonnel: Boolean(matchedEmployee),
      // JSON-native fields (available for source-specific UI if needed).
      region: employee.region || 'R3',
      pendingFromPrevious: latestSnapshot ? latestSnapshot.pendingFromPrevious : 0,
      incoming: latestSnapshot ? latestSnapshot.incoming : 0,
      received: latestSnapshot ? latestSnapshot.received : 0,
      processed: latestSnapshot ? latestSnapshot.processed : 0,
    };
  }).sort((left, right) =>
    (right.latestPendingCount - left.latestPendingCount)
    || left.employeeName.localeCompare(right.employeeName));

  const totalPending = latestDate ? (dateTotals.get(latestDate.dateKey) || 0) : 0;
  const previousTotalPending = previousDate ? (dateTotals.get(previousDate.dateKey) || 0) : 0;

  // Pending trend = total pending across all employees per snapshot date.
  const trend = orderedDates.map((column) => {
    const count = dateTotals.get(column.dateKey) || 0;
    return {
      key: column.dateKey,
      label: formatSnapshotLabel(column.date),
      shortLabel: buildShortLabel(column.date),
      count,
      cumulative: count,
    };
  });

  const latestSectionMetrics = latestDate ? (dateSectionMetricTotals.get(latestDate.dateKey) || new Map()) : new Map();

  const unitTrend = orderedDates.map((column) => ({
    key: column.dateKey,
    date: column.date.toISOString(),
    label: formatSnapshotLabel(column.date),
    shortLabel: buildShortLabel(column.date),
    sections: Object.fromEntries(
      [...(dateSectionMetricTotals.get(column.dateKey) || new Map()).entries()].map(([section, metrics]) => [section, metrics.pending]),
    ),
  }));

  const receivedUnitTrend = orderedDates.map((column) => ({
    key: column.dateKey,
    date: column.date.toISOString(),
    label: formatSnapshotLabel(column.date),
    shortLabel: buildShortLabel(column.date),
    sections: Object.fromEntries(
      [...(dateSectionMetricTotals.get(column.dateKey) || new Map()).entries()].map(([section, metrics]) => [section, metrics.received]),
    ),
  }));

  const buildSectionMetricRows = (metricKey) => [...latestSectionMetrics.entries()]
    .map(([section, metrics]) => ({
      key: `${metricKey}:${section}`,
      section,
      count: toNumber(metrics?.[metricKey]),
      latest: latestDate ? latestDate.date.getTime() : 0,
    }))
    .filter((row) => row.count > 0)
    .sort((left, right) => right.count - left.count);

  const transactionSections = buildSectionMetricRows('pending');
  const receivedSections = buildSectionMetricRows('received');
  const processedSections = buildSectionMetricRows('processed');

  const latestTime = latestDate ? latestDate.date.getTime() : 0;

  const transactionSummary = {
    totalTransactions: totalPending,
    previousTotalTransactions: previousTotalPending,
    latestUploadCount: totalPending,
    latestTime,
    latestDataTime: latestTime,
    currentWindow: latestDate
      ? { key: latestDate.dateKey, date: latestDate.date.toISOString(), label: latestDate.label, total: totalPending, source: 'json' }
      : null,
    previousWindow: previousDate
      ? { key: previousDate.dateKey, date: previousDate.date.toISOString(), label: previousDate.label, total: previousTotalPending, source: 'json' }
      : null,
    latestUploadBatch: null,
    trend,
    unitTrend,
    receivedUnitTrend,
    transactionSections,
    receivedSections,
    processedSections,
    transactionTypes: [],
    source: 'json',
  };

  return {
    monitoringRows,
    transactionSummary,
    backupRecords: [...backupMap.values()],
    meta: {
      source: 'json',
      files: files.map((filePath) => filePath.split(/[\\/]/).pop()),
      fileDetails: getFileInventory(files),
      recordCount,
      employeeCount: monitoringRows.length,
      totalPending,
      snapshotDates: orderedDates.map((column) => ({ key: column.dateKey, label: column.label })),
      latestDate: latestDate ? latestDate.date.toISOString() : null,
    },
  };
};

const syncBackupCollection = async (payload, signature) => {
  if (_backupSyncPromise) return _backupSyncPromise;

  const syncStartedAt = new Date();
  const records = Array.isArray(payload.backupRecords) ? payload.backupRecords : [];

  _backupSyncPromise = (async () => {
    if (!records.length) {
      await IisDataApi.deleteMany({ sourceType: 'json' });
      payload.meta.backup = {
        collection: 'iis_data_api',
        synced: 0,
        syncedAt: syncStartedAt.toISOString(),
      };
      return payload;
    }

    await IisDataApi.bulkWrite(
      records.map((record) => ({
        updateOne: {
          filter: { sourceKey: record.sourceKey },
          update: {
            $set: {
              ...record,
              syncedAt: syncStartedAt,
            },
          },
          upsert: true,
        },
      })),
      { ordered: false }
    );

    const sourceKeys = records.map((record) => record.sourceKey);
    await IisDataApi.deleteMany({
      sourceType: 'json',
      backupSignature: { $ne: signature },
      sourceKey: { $nin: sourceKeys },
    });

    payload.meta.backup = {
      collection: 'iis_data_api',
      synced: records.length,
      syncedAt: syncStartedAt.toISOString(),
    };
    return payload;
  })()
    .catch((error) => {
      console.error(`[jsonMonitoringSource] Failed to sync iis_data_api backup: ${error.message}`);
      payload.meta.backup = {
        collection: 'iis_data_api',
        synced: 0,
        error: error.message,
      };
      return payload;
    })
    .finally(() => {
      _backupSyncPromise = null;
    });

  return _backupSyncPromise;
};

const getPayload = async () => {
  const files = listDataFiles();
  const signature = buildSignature(files);
  if (_cache && signature === _cacheSignature) return _cache;
  _cache = await buildPayload(files, signature);
  _cacheSignature = signature;
  return syncBackupCollection(_cache, signature);
};

export const loadJsonMonitoringPayload = async () => getPayload();

export const getJsonSourceInfo = async () => {
  const payload = await getPayload();
  return payload.meta;
};

export const persistUploadedJsonFiles = async (files = [], options = {}) => {
  if (!Array.isArray(files) || files.length === 0) {
    throw new Error('No JSON files were provided.');
  }

  if (!existsSync(DATA_DIR)) mkdirSync(DATA_DIR, { recursive: true });

  const inventory = getFileInventory();
  const replaceFileName = cleanText(options.replaceFileName);
  if (replaceFileName && !inventory.some((item) => item.fileName === replaceFileName)) {
    throw createHttpError(404, `JSON snapshot file not found: ${replaceFileName}`);
  }
  if (replaceFileName && isProtectedSeedFile(replaceFileName)) {
    throw createHttpError(403, `Protected seed file cannot be replaced: ${replaceFileName}`);
  }

  const normalizedFiles = files.map((file, index) => normalizeUploadCandidate(file, index));
  if (replaceFileName && normalizedFiles.length !== 1) {
    throw createHttpError(400, 'Replacing an existing JSON snapshot requires exactly one uploaded file.');
  }

  const conflicts = buildUploadConflicts(normalizedFiles, inventory, options);
  if (conflicts.length > 0) {
    throw createHttpError(409, 'Uploaded JSON file dates conflict with existing snapshot files.', { conflicts });
  }

  const savedFiles = normalizedFiles.map((file, index) => {
    const fileName = replaceFileName && index === 0 ? replaceFileName : file.fileName;
    const filePath = join(DATA_DIR, fileName);
    writeFileSync(filePath, `${JSON.stringify(file.rows, null, 2)}\n`, 'utf8');
    return fileName;
  });

  invalidateJsonMonitoringCache();
  const payload = await loadJsonMonitoringPayload();
  return {
    savedFiles,
    sourceInfo: payload.meta,
  };
};

export const deleteJsonSourceFile = async (fileName = '') => {
  const normalizedFileName = cleanText(fileName);
  if (!normalizedFileName) throw createHttpError(400, 'A file name is required.');
  if (isProtectedSeedFile(normalizedFileName)) {
    throw createHttpError(403, `Protected seed file cannot be deleted: ${normalizedFileName}`);
  }
  const filePath = join(DATA_DIR, normalizedFileName);
  if (!existsSync(filePath)) throw createHttpError(404, `JSON snapshot file not found: ${normalizedFileName}`);
  unlinkSync(filePath);
  invalidateJsonMonitoringCache();
  const payload = await loadJsonMonitoringPayload();
  return {
    deletedFile: normalizedFileName,
    sourceInfo: payload.meta,
  };
};

export const readJsonSourceFile = (fileName = '') => {
  const normalizedFileName = cleanText(fileName);
  if (!normalizedFileName) throw createHttpError(400, 'A file name is required.');
  const filePath = join(DATA_DIR, normalizedFileName);
  if (!existsSync(filePath)) throw createHttpError(404, `JSON snapshot file not found: ${normalizedFileName}`);
  return {
    fileName: normalizedFileName,
    filePath,
    content: readFileSync(filePath, 'utf8'),
  };
};

export const previewJsonSourceFile = (fileName = '', limit = 12) => {
  const normalizedFileName = cleanText(fileName);
  if (!normalizedFileName) throw createHttpError(400, 'A file name is required.');
  const filePath = join(DATA_DIR, normalizedFileName);
  if (!existsSync(filePath)) throw createHttpError(404, `JSON snapshot file not found: ${normalizedFileName}`);
  const rows = readJsonFile(filePath);
  const fileInfo = describeFile(filePath);
  return {
    file: fileInfo,
    totalRows: rows.length,
    previewRows: rows.slice(0, Math.max(1, Math.min(50, Number(limit) || 12))),
  };
};

export const exportJsonSourceRows = async (filters = {}) => {
  const files = listDataFiles();
  const personnel = await IISPersonnel.find({ status: 'Active' }).lean();
  const personnelIndex = buildPersonnelIndex(personnel);
  const exactDate = cleanText(filters.date);
  const startDate = cleanText(filters.startDate);
  const endDate = cleanText(filters.endDate);
  const divisionFilter = cleanText(filters.division);

  const rows = [];
  files.forEach((filePath) => {
    const fileName = filePath.split(/[\\/]/).pop();
    readJsonFile(filePath).forEach((rawRecord) => {
      const record = normalizeRecord(rawRecord, fileName);
      if (!record) return;
      const matchedEmployee = findPersonnelMatch(record.employeeName, null, personnelIndex);
      const canonicalName = matchedEmployee?.name || record.employeeName;
      const division = matchedEmployee?.division || record.region || 'R3';
      const section = matchedEmployee?.section || matchedEmployee?.division || 'Inbox Summary';
      const dateKey = record.dateKey;

      if (exactDate && dateKey !== exactDate) return;
      if (!exactDate && startDate && dateKey < startDate) return;
      if (!exactDate && endDate && dateKey > endDate) return;
      if (divisionFilter && division !== divisionFilter) return;

      rows.push({
        sourceFile: fileName,
        summaryDate: dateKey,
        employeeName: canonicalName,
        originalEmployeeName: record.employeeName,
        embId: matchedEmployee?.embId || '',
        employeeType: matchedEmployee?.employeeType || '',
        division,
        section,
        region: record.region,
        pendingFromPrevious: record.pendingFromPrevious,
        incoming: record.incoming,
        received: record.received,
        processed: record.processed,
        pending: record.pending,
        matchedPersonnel: Boolean(matchedEmployee),
      });
    });
  });

  return rows.sort((left, right) =>
    String(left.summaryDate).localeCompare(String(right.summaryDate))
    || String(left.division).localeCompare(String(right.division))
    || String(left.section).localeCompare(String(right.section))
    || String(left.employeeName).localeCompare(String(right.employeeName)));
};

export const warmJsonMonitoringCache = async () => {
  try {
    await getPayload();
  } catch (error) {
    console.warn(`[jsonMonitoringSource] Warm-up skipped: ${error.message}`);
  }
};

export const invalidateJsonMonitoringCache = () => {
  _cache = null;
  _cacheSignature = '';
};
