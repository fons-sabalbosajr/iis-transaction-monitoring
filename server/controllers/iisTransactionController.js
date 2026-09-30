import ExcelJS from 'exceljs';
import IISTransaction from '../models/IISTransaction.js';
import IISPersonnel from '../models/IISPersonnel.js';
import IISUploadBatch from '../models/IISUploadBatch.js';
import { logActivity } from '../models/Log.js';
import { getMonitoringSourceConfig, saveMonitoringSourceConfig } from '../services/monitoringSourceService.js';
import { getCachedIisAnalytics, getCachedReceiverGroups, getLatestUploadWindow, invalidateIisDataCache } from '../services/iisDataCacheService.js';
import { invalidateUploadDateSeries, liveBreakdownForDate } from '../services/uploadDateSeriesService.js';
import { CACHE_SCOPES, broadcastInvalidate, onRemoteInvalidate } from '../services/clusterBus.js';
import { loadDataVizMonitoringRows, loadWeeklyHistory } from '../utils/excelHistoryUtils.js';
import { mergeMonitoringRowsWithUploadBatch, normalizePersonKey, parseIisDateTime, shouldUseLatestUploadBatch, toDateKey } from '../utils/iisTransactionAnalytics.js';

const MAX_IMPORT_ROWS = 15000;
const TRANSACTION_LIST_FIELDS = [
  'transactionKey', 'transactionNo', 'companyEmbId', 'companyName', 'subject',
  'type', 'status', 'senderName', 'receiverName', 'senderEmployee', 'receiverEmployee',
  'receiverMatchStatus', 'receiverMatchConfidence', 'senderMatchStatus', 'senderMatchConfidence',
  'dateStarted', 'workingDays', 'dateLastActed', 'daysFromLastActed', 'transactionDate',
  'actionTaken', 'remarks', 'sheetName', 'sourceFile', 'uploadedAt', 'importedBy',
  'createdAt', 'updatedAt'
].join(' ');
/**
 * Build a case- AND accent-insensitive search regex.
 *
 * Two problems this fixes:
 *
 *   1. The term was not trimmed, so a pasted name with a trailing space
 *      ("  Santos  ") matched nothing at all — verified: 0 hits against a
 *      collection holding thousands.
 *   2. Accented letters only matched themselves. Filipino names carry ñ often
 *      (Ordoñez, Muñoz, Peña) and the raw IIS text spells them inconsistently,
 *      so "Ordonez" and "Ordoñez" found different rows. Each base letter is now
 *      expanded to a character class covering its accented forms, so either
 *      spelling finds both.
 *
 * Still an unanchored regex, so still a collection scan — but the client now
 * debounces, so it runs once per query rather than once per keystroke.
 */
const DIACRITIC_CLASSES = {
  a: '[aàáâãäåāă]', e: '[eèéêëēĕė]', i: '[iìíîïĩīĭ]',
  o: '[oòóôõöōŏ]', u: '[uùúûüũūŭ]', n: '[nñńň]', c: '[cçćč]', y: '[yýÿ]',
};

const parseRegex = (value) => {
  const escaped = String(value ?? '').trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const expanded = escaped.replace(/[a-z]/gi, (char) => {
    const cls = DIACRITIC_CLASSES[char.toLowerCase()];
    return cls || char;
  });
  return new RegExp(expanded, 'i');
};
const getRowKey = (row) => String(row?.transactionKey || row?.id || '').trim();

const cleanText = (value = '') => String(value || '').replace(/\s+/g, ' ').trim();

const splitMonitoringParam = (value) => String(value || '').split(',').map((item) => item.trim()).filter(Boolean);

// Resolve a normalized day-level transaction date (YYYY-MM-DD). Prefers a
// client-supplied normalized value, otherwise derives it from the raw
// dateLastActed/dateStarted strings using the robust server parser.
const resolveTransactionDate = (row = {}) => {
  const provided = cleanText(row.transactionDate);
  if (/^\d{4}-\d{2}-\d{2}$/.test(provided)) return provided;
  const time = parseIisDateTime(row.dateLastActed) || parseIisDateTime(row.dateStarted);
  return time ? toDateKey(time) : '';
};

const EDITABLE_TRANSACTION_FIELDS = [
  'transactionNo', 'companyEmbId', 'companyName', 'subject', 'type', 'status',
  'senderName', 'receiverName', 'dateStarted', 'workingDays', 'dateLastActed',
  'daysFromLastActed', 'actionTaken', 'remarks', 'sheetName', 'sourceFile'
];

const compactEmployee = (employee) => employee ? {
  _id: String(employee._id),
  embId: employee.embId || '',
  name: employee.name || '',
  employeeType: employee.employeeType || '',
  division: employee.division || '',
  section: employee.section || '',
  status: employee.status || '',
} : null;

const toStoredTransaction = (row, userEmail) => ({
  transactionKey: row.transactionKey || row.id,
  transactionNo: row.transactionNo || '',
  companyEmbId: row.companyEmbId || '',
  companyName: row.companyName || '',
  subject: row.subject || '',
  type: row.type || '',
  status: row.status || '',
  senderName: row.senderName || '',
  receiverName: row.receiverName || '',
  senderEmployee: row.senderEmployee || null,
  receiverEmployee: row.receiverEmployee || null,
  receiverMatchStatus: row.receiverMatchStatus || (row.receiverEmployee ? 'matched' : (row.receiverName ? 'unmatched' : '')),
  receiverMatchConfidence: Number.isFinite(Number(row.receiverMatchConfidence)) ? Number(row.receiverMatchConfidence) : undefined,
  senderMatchStatus: row.senderMatchStatus || (row.senderEmployee ? 'matched' : (row.senderName ? 'unmatched' : '')),
  senderMatchConfidence: Number.isFinite(Number(row.senderMatchConfidence)) ? Number(row.senderMatchConfidence) : undefined,
  dateStarted: row.dateStarted || '',
  workingDays: Number(row.workingDays || 0),
  dateLastActed: row.dateLastActed || '',
  daysFromLastActed: Number(row.daysFromLastActed || 0),
  actionTaken: row.actionTaken || '',
  remarks: row.remarks || '',
  transactionDate: resolveTransactionDate(row),
  sheetName: row.sheetName || '',
  sourceFile: row.sourceFile || '',
  uploadedAt: row.uploadedAt ? new Date(row.uploadedAt) : new Date(),
  importedBy: userEmail || 'system'
});

const toMutableTransactionUpdate = (row, userEmail) => {
  const { senderEmployee, receiverEmployee, ...stored } = toStoredTransaction(row, userEmail);
  const update = { ...stored };
  delete update.transactionKey;
  if (senderEmployee) update.senderEmployee = senderEmployee;
  if (receiverEmployee) update.receiverEmployee = receiverEmployee;
  // Never emit undefined values into a $set (avoids clobbering/serialization quirks).
  Object.keys(update).forEach((field) => { if (update[field] === undefined) delete update[field]; });
  return update;
};

const toPublicTransaction = ({ transactionKey, ...row }) => ({ ...row, id: transactionKey, transactionKey });

const toEditableUpdate = (body = {}) => {
  const update = {};
  EDITABLE_TRANSACTION_FIELDS.forEach((field) => {
    if (body[field] === undefined) return;
    if (['workingDays', 'daysFromLastActed'].includes(field)) {
      const number = Number(body[field] || 0);
      update[field] = Number.isFinite(number) ? number : 0;
      return;
    }
    update[field] = cleanText(body[field]);
  });
  if ('dateLastActed' in update || 'dateStarted' in update) {
    update.transactionDate = resolveTransactionDate(update);
  }
  return update;
};

const idFilter = (id) => ({
  $or: [
    { transactionKey: id },
    ...(id.match(/^[a-f\d]{24}$/i) ? [{ _id: id }] : []),
  ],
});

const sortValue = (row, field) => {
  if (field === 'dateLastActed' || field === 'dateStarted') return parseIisDateTime(row[field]);
  if (field === 'daysFromLastActed' || field === 'workingDays') return Number(row[field] || 0);
  if (field === 'uploadedAt' || field === 'createdAt' || field === 'updatedAt') return row[field] ? new Date(row[field]).getTime() : 0;
  return String(row[field] || '').toLowerCase();
};

const buildDateRangeFilter = (rows, start, end) => {
  const startTime = parseIisDateTime(start);
  const endTime = parseIisDateTime(end);
  if (!startTime && !endTime) return rows;
  const inclusiveEnd = endTime ? endTime + 86399999 : 0;
  return rows.filter((row) => {
    const rowTime = parseIisDateTime(row.dateLastActed || row.dateStarted);
    if (!rowTime) return false;
    if (startTime && rowTime < startTime) return false;
    if (inclusiveEnd && rowTime > inclusiveEnd) return false;
    return true;
  });
};

const buildWorkbookReceiverGroups = (rows = []) => rows
  .map((row) => {
    const count = Number(row.latestPendingCount || 0);
    return {
      key: row.summaryKey || normalizePersonKey(row.employeeName),
      receiverName: row.employeeName || 'Unassigned Receiver',
      receiverEmployee: null,
      employeeType: row.employeeType || '',
      division: row.division || '',
      section: row.section || '',
      rawReceiverNames: [row.employeeName].filter(Boolean),
      senders: [],
      types: ['Summary'],
      statuses: count > 0 ? ['Pending'] : ['No Pending'],
      sourceFiles: ['summary.xlsx:data_viz'],
      threadCount: count,
      rowCount: count,
      latestPendingCount: count,
      previousPendingCount: Number(row.previousPendingCount || 0),
      avgDays: Number(row.averageDaysFromLastActed || 0),
      latestTime: row.latestPendingDate ? new Date(row.latestPendingDate).getTime() : 0,
      latest: { dateLastActed: row.latestPendingDate || '', dateStarted: '' },
      transactions: [],
      threads: [],
      summarySource: 'summary.xlsx',
    };
  })
  .filter((row) => row.rowCount > 0)
  .sort((left, right) => right.rowCount - left.rowCount || left.receiverName.localeCompare(right.receiverName));

// The `uploadedAt` window of the newest upload wave, as a Mongo filter.
//
// This used to pull every document's `uploadedAt` out of Mongo on every call —
// a full scan of the whole collection per transaction-list request, uncached,
// to recover two timestamps. It now reads the window off the shared warm
// snapshot, which is already maintained (and invalidated on import) by
// iisDataCacheService.
const getLatestUploadFilter = async () => {
  const batch = await getLatestUploadWindow();
  if (!batch?.endTime) return null;
  return { uploadedAt: { $gte: new Date(batch.startTime), $lte: new Date(batch.endTime) } };
};

// Does the collection still hold rows written before `transactionDate` was
// introduced? Only an import can change the answer, so it is cached: the cheap
// existence probe replaces a full countDocuments on every date-filtered read.
let _legacyUndatedProbe = { value: null, at: 0 };
const LEGACY_PROBE_TTL_MS = 30 * 60 * 1000;

const hasLegacyUndatedRows = async () => {
  if (_legacyUndatedProbe.value !== null && Date.now() - _legacyUndatedProbe.at < LEGACY_PROBE_TTL_MS) {
    return _legacyUndatedProbe.value;
  }
  try {
    const row = await IISTransaction.findOne({ transactionDate: { $exists: false } })
      .select('_id')
      .lean()
      .maxTimeMS(8000);
    _legacyUndatedProbe = { value: Boolean(row), at: Date.now() };
  } catch {
    // Assume the worst on a probe failure — the in-memory path is correct, just slower.
    _legacyUndatedProbe = { value: true, at: Date.now() };
  }
  return _legacyUndatedProbe.value;
};

const invalidateLegacyUndatedProbe = () => { _legacyUndatedProbe = { value: null, at: 0 }; };

// Persist a file-level backup/manifest of an Excel upload (metadata, upload
// date, extracted transaction count, insert/update accounting) into MongoDB.
// All chunks of one upload session collapse into a single manifest via batchKey,
// with the per-chunk counts accumulated. Best-effort by design: a manifest
// failure must never fail the actual data import.
const recordUploadBatchManifest = async (uploadMeta, actor) => {
  const uploadedAt = uploadMeta.uploadedAt ? new Date(uploadMeta.uploadedAt) : new Date();
  const uploadDateKey = toDateKey(uploadedAt.getTime());
  const sourceFile = uploadMeta.sourceFile || 'unknown';
  // Prefer the upload session id so a chunked upload of one file is one manifest;
  // fall back to date+file so uploads without a session id still de-duplicate.
  const batchKey = uploadMeta.uploadSessionId
    ? `session:${uploadMeta.uploadSessionId}`
    : `${uploadDateKey}:${sourceFile}`;
  await IISUploadBatch.updateOne(
    { batchKey },
    {
      $setOnInsert: { batchKey, firstUploadedAt: uploadedAt },
      $set: {
        uploadSessionId: uploadMeta.uploadSessionId || '',
        uploadDateKey,
        fileName: uploadMeta.sourceFile || '',
        // Client-declared extracted row count (identical on every chunk).
        totalRows: Math.max(Number(uploadMeta.expectedRows) || 0, 0),
        importedBy: actor || 'system',
        lastUploadedAt: uploadedAt,
      },
      $max: { chunkCount: Number(uploadMeta.chunkCount) || 0 },
      $inc: {
        parsedRows: Number(uploadMeta.parsed) || 0,
        insertedCount: Number(uploadMeta.inserted) || 0,
        updatedCount: Number(uploadMeta.updated) || 0,
        matchedCount: Number(uploadMeta.matched) || 0,
      },
      $addToSet: { sourceFiles: sourceFile },
    },
    { upsert: true },
  );
};

// Capture the per-section / per-division shape of one upload date.
//
// Must run while the upload is still the newest, because `uploadedAt` is
// re-stamped when a transaction reappears later — once a subsequent upload lands,
// this breakdown can never be recomputed. Best-effort: a snapshot failure must
// never fail the import.
const recordUploadBreakdown = async (uploadedAt) => {
  const dateKey = toDateKey((uploadedAt ? new Date(uploadedAt) : new Date()).getTime());
  const { sections, divisions } = await liveBreakdownForDate(dateKey);
  if (Object.keys(sections).length === 0) return;
  await IISUploadBatch.updateMany(
    { uploadDateKey: dateKey },
    { $set: { sectionCounts: sections, divisionCounts: divisions } },
  );
};

const logTransactionActivity = (req, action, details, meta = {}, level = 'info') => logActivity({
  level,
  action,
  actor: req.user?.email || req.user?.name || 'system',
  details,
  ip: req.ip,
  meta,
});

const latestUploadWins = async (analytics, dataViz = null) => {
  const weeklyHistory = await loadWeeklyHistory();
  const workbookLatestTime = new Date(dataViz?.latestDate || weeklyHistory.snapshots.at(-1)?.date || 0).getTime();
  return shouldUseLatestUploadBatch(analytics, weeklyHistory.latestTotal, workbookLatestTime);
};

export const getTransactions = async (req, res, next) => {
  try {
    const filter = {};
    if (req.query.search) {
      const regex = parseRegex(req.query.search);
      filter.$or = [
        { transactionNo: regex },
        { companyName: regex },
        { subject: regex },
        { senderName: regex },
        { receiverName: regex }
      ];
    }
    if (req.query.type) filter.type = { $in: String(req.query.type).split(',').filter(Boolean) };
    if (req.query.status) filter.status = { $in: String(req.query.status).split(',').filter(Boolean) };
    if (req.query.receiverNames) filter.receiverName = { $in: String(req.query.receiverNames).split(',').map((item) => item.trim()).filter(Boolean) };
    if (req.query.receiver) filter.receiverName = parseRegex(req.query.receiver);
    if (req.query.sender) filter.senderName = parseRegex(req.query.sender);
    if (req.query.includeAll !== 'true') {
      const latestUploadFilter = await getLatestUploadFilter();
      if (latestUploadFilter) Object.assign(filter, latestUploadFilter);
    }

    const limit = Math.min(10000, Math.max(1, parseInt(req.query.limit, 10) || 10000));
    const rows = await IISTransaction.find(filter)
      .select(TRANSACTION_LIST_FIELDS)
      .sort({ uploadedAt: -1, updatedAt: -1 })
      .limit(limit)
      .lean()
      .maxTimeMS(20000);
    return res.json({ data: rows.map(toPublicTransaction) });
  } catch (error) {
    return next(error);
  }
};

export const getReceiverGroups = async (_req, res, next) => {
  try {
    const dataViz = await loadDataVizMonitoringRows();
    const analytics = await getCachedIisAnalytics();
    if (await latestUploadWins(analytics, dataViz)) {
      return res.json({ data: await getCachedReceiverGroups(), source: 'latest-upload', latestUploadBatch: analytics.latestUploadBatch });
    }
    if (dataViz.rows?.length) return res.json({ data: buildWorkbookReceiverGroups(dataViz.rows), source: 'summary.xlsx' });
    return res.json({ data: await getCachedReceiverGroups() });
  } catch (error) {
    return next(error);
  }
};

export const matchReceiverToPersonnel = async (req, res, next) => {
  try {
    const receiverNames = Array.isArray(req.body?.receiverNames)
      ? req.body.receiverNames.map(cleanText).filter(Boolean)
      : [cleanText(req.body?.receiverName)].filter(Boolean);
    const employeeId = cleanText(req.body?.employeeId);
    if (receiverNames.length === 0 || !employeeId) {
      return res.status(400).json({ message: 'receiverName/receiverNames and employeeId are required.' });
    }

    const employee = await IISPersonnel.findById(employeeId).lean();
    if (!employee) return res.status(404).json({ message: 'Selected employee was not found.' });

    const receiverEmployee = compactEmployee(employee);
    const result = await IISTransaction.updateMany(
      { receiverName: { $in: receiverNames } },
      { $set: { receiverEmployee, receiverMatchStatus: 'matched', receiverMatchConfidence: 1 } },
    );
    invalidateIisDataCache();
    invalidateGlitchCache();
    logTransactionActivity(req, 'iis_transactions.receiver_match', `Matched ${receiverNames.length} receiver name${receiverNames.length === 1 ? '' : 's'} to ${receiverEmployee.name}.`, {
      receiverNames,
      employeeId,
      matched: result.modifiedCount || 0,
      matchedTotal: result.matchedCount || 0,
    });

    return res.json({
      matched: result.modifiedCount || 0,
      matchedTotal: result.matchedCount || 0,
      receiverNames,
      employee: receiverEmployee,
    });
  } catch (error) {
    return next(error);
  }
};

export const getRawTransactions = async (req, res, next) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const pageSize = Math.min(500, Math.max(1, parseInt(req.query.pageSize, 10) || 25));
    const sortField = EDITABLE_TRANSACTION_FIELDS.includes(req.query.sortField) || ['uploadedAt', 'createdAt', 'updatedAt'].includes(req.query.sortField)
      ? req.query.sortField
      : 'uploadedAt';
    const sortOrder = req.query.sortOrder === 'ascend' ? 1 : -1;
    const filter = {};

    if (req.query.search) {
      const regex = parseRegex(req.query.search);
      filter.$or = [
        { transactionNo: regex },
        { companyName: regex },
        { subject: regex },
        { senderName: regex },
        { receiverName: regex },
        { actionTaken: regex },
        { remarks: regex },
        { sourceFile: regex },
      ];
    }
    if (req.query.type) filter.type = { $in: String(req.query.type).split(',').map(cleanText).filter(Boolean) };
    if (req.query.status) filter.status = { $in: String(req.query.status).split(',').map(cleanText).filter(Boolean) };
    if (req.query.sourceFile) filter.sourceFile = { $in: String(req.query.sourceFile).split(',').map(cleanText).filter(Boolean) };
    if (req.query.employee) {
      const employeeRegex = parseRegex(req.query.employee);
      filter.$and = [
        ...(filter.$and || []),
        { $or: [{ receiverName: employeeRegex }, { senderName: employeeRegex }] },
      ];
    }

    // Prefer an indexed range query on the normalized transactionDate field.
    // Falls back to an in-memory scan only for legacy rows not yet backfilled.
    const dateFromKey = req.query.dateFrom ? toDateKey(parseIisDateTime(req.query.dateFrom)) : '';
    const dateToKey = req.query.dateTo ? toDateKey(parseIisDateTime(req.query.dateTo)) : '';
    const hasDateRange = Boolean(dateFromKey || dateToKey);
    // Cheap global probe first: once the collection is fully backfilled (the
    // normal state) the indexed path is always safe, and answering that with an
    // existence check instead of a filtered countDocuments removes a full,
    // un-indexable scan from every date-filtered request.
    const canUseIndexedDate = hasDateRange
      && (!(await hasLegacyUndatedRows())
        || (await IISTransaction.countDocuments({ ...filter, transactionDate: { $exists: false } }).catch(() => 1)) === 0);

    let rows;
    let total;
    if (canUseIndexedDate) {
      const dateFilter = { ...filter, transactionDate: {} };
      if (dateFromKey) dateFilter.transactionDate.$gte = dateFromKey;
      if (dateToKey) dateFilter.transactionDate.$lte = dateToKey;
      total = await IISTransaction.countDocuments(dateFilter);
      rows = await IISTransaction.find(dateFilter)
        .select(TRANSACTION_LIST_FIELDS)
        .sort({ [sortField]: sortOrder })
        .skip((page - 1) * pageSize)
        .limit(pageSize)
        .lean()
        .maxTimeMS(20000);
    } else if (hasDateRange || req.query.export === 'true') {
      rows = await IISTransaction.find(filter).select(TRANSACTION_LIST_FIELDS).lean().maxTimeMS(30000);
      rows = buildDateRangeFilter(rows, req.query.dateFrom, req.query.dateTo);
      rows.sort((left, right) => {
        const leftValue = sortValue(left, sortField);
        const rightValue = sortValue(right, sortField);
        if (leftValue < rightValue) return -1 * sortOrder;
        if (leftValue > rightValue) return 1 * sortOrder;
        return 0;
      });
      total = rows.length;
      if (req.query.export !== 'true') rows = rows.slice((page - 1) * pageSize, page * pageSize);
    } else {
      total = await IISTransaction.countDocuments(filter);
      rows = await IISTransaction.find(filter)
        .select(TRANSACTION_LIST_FIELDS)
        .sort({ [sortField]: sortOrder })
        .skip((page - 1) * pageSize)
        .limit(pageSize)
        .lean()
        .maxTimeMS(20000);
    }

    return res.json({ data: rows.map(toPublicTransaction), total, page, pageSize });
  } catch (error) {
    return next(error);
  }
};

export const createRawTransaction = async (req, res, next) => {
  try {
    const transactionKey = cleanText(req.body?.transactionKey) || getRowKey(req.body) || `manual-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const row = await IISTransaction.create({
      transactionKey,
      ...toEditableUpdate(req.body),
      importedBy: req.user?.email || req.user?.name || 'developer-manager',
      uploadedAt: req.body?.uploadedAt ? new Date(req.body.uploadedAt) : new Date(),
    });
    invalidateIisDataCache();
    logTransactionActivity(req, 'iis_transactions.raw_create', `Created raw IIS transaction ${row.transactionNo || transactionKey}.`, {
      transactionKey,
      transactionNo: row.transactionNo,
      receiverName: row.receiverName,
      sourceFile: row.sourceFile,
    });
    return res.status(201).json({ data: toPublicTransaction(row.toObject()) });
  } catch (error) {
    if (error?.code === 11000) return res.status(409).json({ message: 'A raw transaction with this key already exists.' });
    return next(error);
  }
};

export const updateRawTransaction = async (req, res, next) => {
  try {
    const row = await IISTransaction.findOneAndUpdate(
      idFilter(cleanText(req.params.id)),
      { $set: toEditableUpdate(req.body) },
      { new: true, runValidators: true }
    ).lean();
    if (!row) return res.status(404).json({ message: 'Raw transaction was not found.' });
    invalidateIisDataCache();
    logTransactionActivity(req, 'iis_transactions.raw_update', `Updated raw IIS transaction ${row.transactionNo || row.transactionKey}.`, {
      transactionKey: row.transactionKey,
      transactionNo: row.transactionNo,
      receiverName: row.receiverName,
      sourceFile: row.sourceFile,
    });
    return res.json({ data: toPublicTransaction(row) });
  } catch (error) {
    return next(error);
  }
};

export const deleteRawTransaction = async (req, res, next) => {
  try {
    const result = await IISTransaction.deleteOne(idFilter(cleanText(req.params.id)));
    if (!result.deletedCount) return res.status(404).json({ message: 'Raw transaction was not found.' });
    invalidateIisDataCache();
    logTransactionActivity(req, 'iis_transactions.raw_delete', 'Deleted a raw IIS transaction row.', {
      id: cleanText(req.params.id),
      deleted: result.deletedCount,
    }, 'warn');
    return res.json({ deleted: result.deletedCount });
  } catch (error) {
    return next(error);
  }
};

export const getMonitoringSource = async (_req, res, next) => {
  try {
    return res.json(await getMonitoringSourceConfig());
  } catch (error) {
    return next(error);
  }
};

export const updateMonitoringSource = async (req, res, next) => {
  try {
    const mode = req.body?.mode;
    if (!['excel', 'iis'].includes(mode)) {
      return res.status(400).json({ message: 'mode must be either "excel" or "iis".' });
    }
    const config = await saveMonitoringSourceConfig({ mode, updatedBy: req.user?.email || req.user?.name || 'system' });
    logTransactionActivity(req, 'iis_transactions.source_update', `Changed IIS monitoring source to ${mode}.`, { mode });
    return res.json(config);
  } catch (error) {
    return next(error);
  }
};

// The client percent-encodes the file name header (header values must be
// ISO-8859-1). A client still on an older bundle sends it raw, so a value that
// is not valid percent-encoding is kept as-is.
const decodeHeaderValue = (value = '') => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

export const importTransactions = async (req, res, next) => {
  try {
    const rows = Array.isArray(req.body.rows) ? req.body.rows : [];
    if (rows.length === 0) return res.status(400).json({ message: 'No transaction rows provided.' });
    if (rows.length > MAX_IMPORT_ROWS) return res.status(400).json({ message: `Import is limited to ${MAX_IMPORT_ROWS.toLocaleString()} rows per upload.` });

    const validRows = [];
    const uploadKeys = new Set();
    rows.forEach((row) => {
      const key = getRowKey(row);
      if (!key || uploadKeys.has(key)) return;
      uploadKeys.add(key);
      validRows.push({ ...row, transactionKey: key });
    });

    let inserted = 0;
    let updated = 0;
    let matched = 0;

    if (validRows.length > 0) {
      const result = await IISTransaction.bulkWrite(
        validRows.map((row) => ({
          updateOne: {
            filter: { transactionKey: row.transactionKey },
            update: {
              $set: toMutableTransactionUpdate(row, req.user?.email),
              $setOnInsert: { transactionKey: row.transactionKey }
            },
            upsert: true
          }
        })),
        { ordered: false }
      );
      inserted = result.upsertedCount || 0;
      updated = result.modifiedCount || 0;
      matched = result.matchedCount || 0;
    }

    const total = await IISTransaction.countDocuments();
    // Only refresh caches once the whole upload wave has landed. Invalidating on
    // every chunk can cause an early background scan to be reused (deduped) and
    // miss rows written by later chunks, leaving the dashboard stale.
    const chunkIndexHeader = Number(req.get('x-upload-chunk-index') || 0);
    const chunkCountHeader = Number(req.get('x-upload-chunk-count') || 0);
    const isFinalChunk = !chunkCountHeader || chunkIndexHeader >= chunkCountHeader;
    if (isFinalChunk) {
      invalidateIisDataCache();
      invalidateGlitchCache();
      invalidateLegacyUndatedProbe();
    }
    const uploadMeta = {
      uploadSessionId: cleanText(req.get('x-upload-session-id')),
      sourceFile: cleanText(decodeHeaderValue(req.get('x-upload-file-name'))) || cleanText(validRows[0]?.sourceFile),
      chunkIndex: chunkIndexHeader,
      chunkCount: chunkCountHeader,
      expectedRows: Number(req.get('x-upload-total-rows') || rows.length),
      parsed: rows.length,
      validRows: validRows.length,
      inserted,
      updated,
      matched,
      skipped: Math.max(0, rows.length - inserted - updated),
      collectionTotal: total,
      uploadedAt: validRows[0]?.uploadedAt || null,
    };
    logTransactionActivity(req, 'iis_transactions.import_chunk', `Imported IIS transaction chunk ${uploadMeta.chunkIndex || '?'} of ${uploadMeta.chunkCount || '?'}.`, uploadMeta);
    if (uploadMeta.chunkCount && uploadMeta.chunkIndex === uploadMeta.chunkCount) {
      logTransactionActivity(req, 'iis_transactions.import_completed', `Completed IIS Excel upload with ${uploadMeta.expectedRows.toLocaleString()} parsed row${uploadMeta.expectedRows === 1 ? '' : 's'}.`, uploadMeta);
    }

    // File-level MongoDB backup of the upload (metadata + extracted count). Kept
    // best-effort so a manifest write never blocks or fails the data import.
    await recordUploadBatchManifest(uploadMeta, req.user?.email || req.user?.name || 'system')
      .catch((err) => console.warn('[iis-upload-manifest] failed to record upload manifest:', err?.message || err));

    // Snapshot the per-section / per-division shape once the whole upload has
    // landed. This is the last moment it can be captured — the next upload
    // re-stamps these rows and the breakdown becomes unrecoverable.
    if (isFinalChunk) {
      invalidateUploadDateSeries();
      await recordUploadBreakdown(uploadMeta.uploadedAt)
        .catch((err) => console.warn('[iis-upload-manifest] failed to snapshot upload breakdown:', err?.message || err));
    }
    return res.status(201).json({
      parsed: rows.length,
      inserted,
      updated,
      skipped: Math.max(0, rows.length - inserted - updated),
      total,
      data: null
    });
  } catch (error) {
    return next(error);
  }
};

export const clearTransactions = async (req, res, next) => {
  try {
    const result = await IISTransaction.deleteMany({});
    invalidateIisDataCache();
    invalidateGlitchCache();
    logTransactionActivity(req, 'iis_transactions.clear', `Cleared ${Number(result.deletedCount || 0).toLocaleString()} IIS transaction row${result.deletedCount === 1 ? '' : 's'}.`, {
      deleted: result.deletedCount || 0,
    }, 'warn');
    return res.json({ deleted: result.deletedCount || 0, message: 'IIS transaction data cleared.' });
  } catch (error) {
    return next(error);
  }
};

/* ── IIS Glitches (Objective F) ─────────────────────────────────── */
const TERMINAL_STATUS_RE = /(closed|complete|completed|done|resolved|cancel|denied|approved|released|acted|finished)/i;
const OPEN_STATUS_RE = /(active|pending|open|process|ongoing|for\s|received|unacted|routing|review)/i;
const GLITCH_AGING_DEFAULT = 90;
const GLITCH_EXTREME_AGING = 365;
// Employee average-processing-days threshold above which an employee is flagged.
// Configurable via env so it is not a scattered magic number.
const GLITCH_AVG_DAYS_THRESHOLD = Math.max(1, Number(process.env.IIS_GLITCH_AVG_DAYS_THRESHOLD) || 60);

const GLITCH_LABELS = {
  invalid_date: 'Invalid / missing date',
  extreme_aging: 'Extreme aging',
  stale_open: 'Stale open transaction',
  employee_mismatch: 'Employee mismatch',
  no_status: 'Missing status',
};

// Broad candidate filter for potential glitches (non-terminal, undated, or
// low-confidence match). Kept narrow enough to bound the scan.
const GLITCH_CANDIDATE_FILTER = {
  glitchResolved: { $ne: true },
  $or: [
    { status: { $not: TERMINAL_STATUS_RE } },
    { transactionDate: { $in: ['', null] } },
    { transactionDate: { $exists: false } },
    { receiverMatchStatus: { $in: ['review', 'unmatched'] } },
  ],
};

// Only the fields the glitch grouping/scoring, subtable display and export
// actually use — avoids hydrating the ~30-field TRANSACTION_LIST_FIELDS for
// every candidate row (roughly halves the payload/serialization cost).
const GLITCH_CANDIDATE_FIELDS = [
  'transactionKey', 'transactionNo', 'companyName', 'subject', 'type', 'status',
  'receiverName', 'receiverEmployee', 'receiverMatchStatus',
  'dateStarted', 'dateLastActed', 'daysFromLastActed', 'transactionDate',
  'createdAt', 'glitchResolved',
].join(' ');

// In-memory candidate cache so pagination / filter changes don't re-scan Mongo.
// Stale-while-revalidate (like the analytics cache): after the TTL, the existing
// snapshot is served immediately while a single background scan refreshes it, so
// IIS Glitches never blocks on a full candidate scan except on a cold cache.
let _glitchCandidateCache = { rows: null, at: 0 };
let _glitchCandidateRequest = null;
const GLITCH_CACHE_TTL_MS = 30 * 60 * 1000;

const fetchGlitchCandidates = () => {
  if (_glitchCandidateRequest) return _glitchCandidateRequest; // de-dupe concurrent scans
  _glitchCandidateRequest = IISTransaction.find(GLITCH_CANDIDATE_FILTER)
    .select(GLITCH_CANDIDATE_FIELDS)
    .lean()
    .maxTimeMS(30000)
    .then((rows) => {
      _glitchCandidateCache = { rows, at: Date.now() };
      return rows;
    })
    .finally(() => { _glitchCandidateRequest = null; });
  return _glitchCandidateRequest;
};

const invalidateGlitchCacheLocal = () => {
  _glitchCandidateCache = { rows: null, at: 0 };
  _glitchRowsCache.clear();
  // Warm a fresh snapshot in the background so the next glitch request doesn't
  // block on the rebuild after a resolve/upload.
  fetchGlitchCandidates().catch(() => {});
};

const invalidateGlitchCache = ({ broadcast = true } = {}) => {
  if (broadcast) broadcastInvalidate(CACHE_SCOPES.GLITCHES);
  invalidateGlitchCacheLocal();
};

onRemoteInvalidate(CACHE_SCOPES.GLITCHES, invalidateGlitchCacheLocal);

const loadGlitchCandidates = async () => {
  const fresh = _glitchCandidateCache.rows && (Date.now() - _glitchCandidateCache.at) < GLITCH_CACHE_TTL_MS;
  if (fresh) return _glitchCandidateCache.rows;
  if (_glitchCandidateCache.rows) {
    fetchGlitchCandidates().catch(() => {}); // SWR: refresh in background, serve stale now
    return _glitchCandidateCache.rows;
  }
  return fetchGlitchCandidates();
};

/**
 * Pre-build the glitch candidate snapshot at boot.
 *
 * The IIS data caches were already warmed on startup, but this one was not — so
 * the first person to open IIS Glitches after a restart waited ~4.4s for a cold
 * candidate scan while every other page was instant. Fire-and-forget: a failure
 * here just means the first request rebuilds it, exactly as before.
 */
export const warmGlitchCandidateCache = () => fetchGlitchCandidates()
  .then((rows) => console.log(`[iis-glitches] candidate cache warmed: ${rows.length} rows`))
  .catch((error) => console.warn('[iis-glitches] candidate warm-up skipped:', error.message));

const agingDaysOf = (row, nowMs) => {
  const time = parseIisDateTime(row.dateLastActed) || parseIisDateTime(row.dateStarted);
  if (!time) return null;
  return Math.max(0, Math.floor((nowMs - time) / 86400000));
};

// Aging (processing days) for a row: prefer the source `daysFromLastActed`,
// falling back to a computed age from the last-acted/started date.
const rowAgingDays = (row, nowMs) => {
  const source = Number(row.daysFromLastActed);
  if (Number.isFinite(source) && source > 0) return source;
  return agingDaysOf(row, nowMs);
};

// Separated-COS detection — relies on the HR-PMS employment fields synced onto
// the matched personnel account. Kept generic (no hardcoded employee names) so
// it tracks the HR-PMS source.
//
// "Deactivated" counts too: the person is no longer in the HR export, so they
// are just as gone as a resignation for the purpose of "who has left but still
// holds open transactions?" — which is the only question this filter answers.
const SEPARATED_STATUSES = new Set(['resigned', 'deactivated']);

const isResignedCos = (account) => {
  if (!account) return false;
  return SEPARATED_STATUSES.has(String(account.status || '').trim().toLowerCase())
    && String(account.employeeType || '').trim().toUpperCase() === 'COS';
};

// Stable per-employee grouping key (prefers the matched account id).
const glitchEmployeeKey = (row) => (row.receiverEmployee?._id
  ? `id:${row.receiverEmployee._id}`
  : `name:${normalizePersonKey(row.receiverName) || 'unassigned'}`);

const buildEmployeeGlitchReason = (avg, affected, types, minAvg) => {
  const parts = [];
  if (avg >= minAvg) parts.push(`Average processing time ${Math.round(avg)} days (≥ ${minAvg}).`);
  if (affected) parts.push(`${affected} stale/old transaction${affected === 1 ? '' : 's'} still attached to the account.`);
  if (types.includes('employee_mismatch')) parts.push('Includes unverified employee matches.');
  if (types.includes('invalid_date')) parts.push('Includes transactions with invalid/missing dates.');
  if (types.includes('no_status')) parts.push('Includes transactions with no status.');
  return parts.join(' ') || 'Flagged for review.';
};

const detectGlitch = (row, nowMs, agingThreshold) => {
  const status = cleanText(row.status);
  const hasValidDate = Boolean(row.transactionDate) || Boolean(parseIisDateTime(row.dateLastActed) || parseIisDateTime(row.dateStarted));
  if (!hasValidDate) return { type: 'invalid_date', reason: 'Transaction has no readable date, so it is excluded from monitoring windows.' };

  const aging = agingDaysOf(row, nowMs);
  const isTerminal = TERMINAL_STATUS_RE.test(status);
  const isOpen = !isTerminal && (OPEN_STATUS_RE.test(status) || status === '');

  if (aging != null && aging > GLITCH_EXTREME_AGING && !isTerminal) {
    return { type: 'extreme_aging', reason: `Open for ${aging} days — inflating the employee average processing time.`, agingDays: aging };
  }
  if (isOpen && aging != null && aging > agingThreshold) {
    return { type: 'stale_open', reason: `Still ${status || 'open'} after ${aging} days beyond the ${agingThreshold}-day threshold.`, agingDays: aging };
  }
  if (['review', 'unmatched'].includes(row.receiverMatchStatus)) {
    return { type: 'employee_mismatch', reason: 'Receiver name is not confidently linked to an employee account.', agingDays: aging };
  }
  if (!status && isOpen) {
    return { type: 'no_status', reason: 'Transaction has no status value.', agingDays: aging };
  }
  return null;
};

/**
 * Group the candidate transactions into one flagged row per employee.
 *
 * Depends only on the candidate snapshot and the four scoping params — search,
 * type, employee, sort and page are all applied to the result afterwards, which
 * is why the result can be memoized across those.
 */
const buildGlitchRows = (candidates, { agingThreshold, minAverageDays, statuses, dateFrom, dateTo }) => {
  const nowMs = Date.now();
  let scoped = candidates;
  if (statuses.length) scoped = scoped.filter((row) => statuses.includes(row.status));
  scoped = buildDateRangeFilter(scoped, dateFrom, dateTo);

  const groups = new Map();
  scoped.forEach((row) => {
    const key = glitchEmployeeKey(row);
    if (!groups.has(key)) {
      groups.set(key, {
        key,
        employeeName: row.receiverEmployee?.name || row.receiverName || 'Unassigned Receiver',
        matchedAccount: row.receiverEmployee ? {
          _id: String(row.receiverEmployee._id || ''),
          embId: row.receiverEmployee.embId || '',
          name: row.receiverEmployee.name || '',
          division: row.receiverEmployee.division || '',
          section: row.receiverEmployee.section || '',
          // HR-PMS employment fields (used to flag resigned COS employees).
          employeeType: row.receiverEmployee.employeeType || '',
          status: row.receiverEmployee.status || '',
        } : null,
        matchStatus: row.receiverMatchStatus || (row.receiverEmployee ? 'matched' : 'unmatched'),
        agings: [], affected: 0, oldestStale: 0, latestValid: 0,
        types: new Set(), statuses: new Set(),
      });
    }
    const group = groups.get(key);
    const aging = rowAgingDays(row, nowMs);
    if (aging != null) group.agings.push(aging);
    const glitch = detectGlitch(row, nowMs, agingThreshold);
    const time = parseIisDateTime(row.transactionDate || row.dateLastActed || row.dateStarted);
    if (time) group.latestValid = Math.max(group.latestValid, time);
    const isAffected = glitch != null || (aging != null && aging >= agingThreshold);
    if (isAffected) {
      group.affected += 1;
      if (time) group.oldestStale = group.oldestStale ? Math.min(group.oldestStale, time) : time;
    }
    if (glitch) group.types.add(glitch.type);
    if (row.status) group.statuses.add(row.status);
  });

  return [...groups.values()].map((group) => {
    const avg = group.agings.length ? group.agings.reduce((sum, value) => sum + value, 0) / group.agings.length : 0;
    const types = [...group.types];
    return {
      key: group.key,
      employeeName: group.employeeName,
      matchedAccount: group.matchedAccount,
      matchStatus: group.matchStatus,
      avgProcessingDays: Math.round(avg * 10) / 10,
      affectedCount: group.affected,
      oldestStaleDate: group.oldestStale ? toDateKey(group.oldestStale) : '',
      latestValidDate: group.latestValid ? toDateKey(group.latestValid) : '',
      glitchTypes: types.map((type) => ({ type, label: GLITCH_LABELS[type] || type })),
      glitchReason: buildEmployeeGlitchReason(avg, group.affected, types, minAverageDays),
      statuses: [...group.statuses],
    };
  }).filter((row) => row.avgProcessingDays >= minAverageDays && row.affectedCount > 0);
};

// Small LRU over the grouped result, keyed by scoping params + the identity of
// the candidate snapshot they were derived from. Replacing the snapshot (upload,
// resolve, receiver match) makes every entry miss, so no explicit purge is
// needed — a stale grouping can never be served.
const GLITCH_ROWS_CACHE_MAX = 8;
const _glitchRowsCache = new Map();

const glitchRowsFromCache = (params, candidates) => {
  const key = JSON.stringify([
    params.agingThreshold, params.minAverageDays,
    [...params.statuses].sort(), params.dateFrom || '', params.dateTo || '',
  ]);
  const hit = _glitchRowsCache.get(key);
  if (hit && hit.candidates === candidates) {
    _glitchRowsCache.delete(key);
    _glitchRowsCache.set(key, hit); // refresh recency
    return [...hit.rows];           // copy: callers sort in place
  }
  const rows = buildGlitchRows(candidates, params);
  _glitchRowsCache.set(key, { candidates, rows });
  while (_glitchRowsCache.size > GLITCH_ROWS_CACHE_MAX) {
    _glitchRowsCache.delete(_glitchRowsCache.keys().next().value);
  }
  return [...rows];
};

export const getIisGlitches = async (req, res, next) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const pageSize = Math.min(200, Math.max(1, parseInt(req.query.limit ?? req.query.pageSize, 10) || 20));
    const agingThreshold = Math.max(1, parseInt(req.query.agingThreshold, 10) || GLITCH_AGING_DEFAULT);
    const minAverageDays = Math.max(0, Number.isFinite(parseInt(req.query.minAverageDays, 10)) ? parseInt(req.query.minAverageDays, 10) : GLITCH_AVG_DAYS_THRESHOLD);
    const glitchType = cleanText(req.query.glitchType);
    const search = cleanText(req.query.search || req.query.employeeName).toLowerCase();
    const employeeId = cleanText(req.query.employeeId);
    const statusFilter = splitMonitoringParam(req.query.status);
    const resignedCosOnly = ['true', '1'].includes(String(req.query.resignedCos ?? req.query.resignedCosOnly).toLowerCase());
    const sortBy = ['avgProcessingDays', 'affectedCount', 'employeeName', 'oldestStaleDate', 'latestValidDate'].includes(req.query.sortBy)
      ? req.query.sortBy : 'avgProcessingDays';
    const sortOrder = req.query.sortOrder === 'asc' ? 1 : -1;

    // Broad candidate set loaded once and cached (pagination/filters run in memory).
    const candidates = await loadGlitchCandidates();

    // Grouping every candidate by employee is the expensive half of this
    // endpoint, and it depends only on the candidate snapshot plus the four
    // params below — not on page, sort, search or type. Paging through the
    // flagged list therefore re-derived an identical result set on every click;
    // it is memoized per parameter combination now, and drops automatically when
    // the candidate snapshot is replaced.
    let rows = glitchRowsFromCache({
      agingThreshold,
      minAverageDays,
      statuses: statusFilter,
      dateFrom: req.query.dateFrom,
      dateTo: req.query.dateTo,
    }, candidates);

    if (search) rows = rows.filter((row) => row.employeeName.toLowerCase().includes(search) || (row.matchedAccount?.embId || '').toLowerCase().includes(search));
    if (employeeId) rows = rows.filter((row) => row.matchedAccount?._id === employeeId);
    if (glitchType) rows = rows.filter((row) => row.glitchTypes.some((entry) => entry.type === glitchType));
    if (resignedCosOnly) rows = rows.filter((row) => isResignedCos(row.matchedAccount));

    rows.sort((left, right) => {
      const leftValue = left[sortBy];
      const rightValue = right[sortBy];
      if (typeof leftValue === 'string' || typeof rightValue === 'string') {
        return String(leftValue).localeCompare(String(rightValue)) * sortOrder;
      }
      return ((leftValue || 0) - (rightValue || 0)) * sortOrder;
    });

    const total = rows.length;
    const paged = rows.slice((page - 1) * pageSize, page * pageSize);

    const typeCounts = {};
    rows.forEach((row) => row.glitchTypes.forEach((entry) => { typeCounts[entry.type] = (typeCounts[entry.type] || 0) + 1; }));

    // Resolved glitches count (indexed field) for the summary badges.
    const resolvedCount = await IISTransaction.countDocuments({ glitchResolved: true }).maxTimeMS(8000).catch(() => 0);

    return res.json({
      data: paged,
      total,
      page,
      pageSize,
      minAverageDays,
      agingThreshold,
      defaultThreshold: GLITCH_AVG_DAYS_THRESHOLD,
      flaggedEmployees: total,
      resolvedCount,
      typeCounts: Object.entries(typeCounts).map(([type, count]) => ({ type, label: GLITCH_LABELS[type] || type, count })),
    });
  } catch (error) {
    return next(error);
  }
};

// Lazy-loaded affected transactions for a single flagged employee (row expand).
// Server-side paginated so an employee with many aging transactions never ships
// its full list to the client. Only computed when the row is expanded.
export const getIisGlitchEmployeeTransactions = async (req, res, next) => {
  try {
    const key = cleanText(req.query.employeeKey);
    if (!key) return res.status(400).json({ message: 'employeeKey is required.' });
    const agingThreshold = Math.max(1, parseInt(req.query.agingThreshold, 10) || GLITCH_AGING_DEFAULT);
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const pageSize = Math.min(100, Math.max(1, parseInt(req.query.pageSize ?? req.query.limit, 10) || 10));

    const candidates = await loadGlitchCandidates();
    const nowMs = Date.now();
    const transactions = [];
    candidates.forEach((row) => {
      if (glitchEmployeeKey(row) !== key) return;
      const aging = rowAgingDays(row, nowMs);
      const glitch = detectGlitch(row, nowMs, agingThreshold);
      const isAffected = glitch != null || (aging != null && aging >= agingThreshold);
      if (!isAffected) return;
      transactions.push({
        ...toPublicTransaction(row),
        agingDays: aging,
        glitchType: glitch?.type || 'stale_open',
        glitchLabel: GLITCH_LABELS[glitch?.type] || 'Stale open transaction',
        glitchReason: glitch?.reason || `Open for ${aging ?? '?'} days without completion.`,
      });
    });
    transactions.sort((left, right) => (right.agingDays || 0) - (left.agingDays || 0));
    const total = transactions.length;
    const paged = transactions.slice((page - 1) * pageSize, page * pageSize);
    return res.json({ data: paged, total, page, pageSize });
  } catch (error) {
    return next(error);
  }
};

export const resolveIisGlitch = async (req, res, next) => {
  try {
    const justification = cleanText(req.body?.justification);
    if (justification.length < 5) {
      return res.status(400).json({ message: 'A justification of at least 5 characters is required to resolve a glitch.' });
    }
    const action = cleanText(req.body?.resolutionAction) || 'close';
    const resolvedStatus = cleanText(req.body?.resolvedStatus) || 'Closed';

    const transaction = await IISTransaction.findOne(idFilter(cleanText(req.params.id)));
    if (!transaction) return res.status(404).json({ message: 'Transaction was not found.' });
    if (transaction.glitchResolved) return res.status(400).json({ message: 'This glitch has already been resolved.' });

    transaction.previousStatus = transaction.status || '';
    transaction.status = resolvedStatus;
    transaction.resolvedStatus = resolvedStatus;
    transaction.resolutionAction = action;
    transaction.resolutionJustification = justification;
    transaction.resolvedBy = req.user?.email || req.user?.name || 'system';
    transaction.resolvedAt = new Date();
    transaction.glitchResolved = true;
    await transaction.save();

    invalidateIisDataCache();
    invalidateGlitchCache();
    logTransactionActivity(
      req,
      'iis_transactions.glitch_resolved',
      `Resolved IIS glitch ${transaction.transactionNo || transaction.transactionKey} (${transaction.previousStatus || 'no status'} → ${resolvedStatus}).`,
      {
        transactionKey: transaction.transactionKey,
        previousStatus: transaction.previousStatus,
        resolvedStatus,
        resolutionAction: action,
        justification,
      },
      'warn',
    );

    return res.json({ data: toPublicTransaction(transaction.toObject()) });
  } catch (error) {
    return next(error);
  }
};

// PATCH /api/iis-transactions/glitches/resolve-bulk
// Resolves MANY IIS glitch transactions in one request (e.g. every extremely
// aging transaction selected for one employee). Already-resolved transactions
// are skipped, and each update is guarded by `glitchResolved: { $ne: true }` so
// repeated/duplicate resolution can never double-apply or corrupt glitch counts.
// Resolved transactions drop out of the flagged/aging calculations because the
// glitch candidate scan filters on `glitchResolved: { $ne: true }`.
export const resolveIisGlitchesBulk = async (req, res, next) => {
  try {
    const justification = cleanText(req.body?.justification);
    if (justification.length < 5) {
      return res.status(400).json({ message: 'A justification of at least 5 characters is required to resolve glitches.' });
    }
    const action = cleanText(req.body?.resolutionAction) || 'close';
    const resolvedStatus = cleanText(req.body?.resolvedStatus) || 'Closed';

    const rawIds = Array.isArray(req.body?.ids) ? req.body.ids : [];
    const ids = [...new Set(rawIds.map((id) => cleanText(id)).filter(Boolean))];
    if (ids.length === 0) {
      return res.status(400).json({ message: 'Select at least one transaction to resolve.' });
    }
    if (ids.length > 500) {
      return res.status(400).json({ message: 'You can resolve at most 500 transactions at once.' });
    }

    // Fetch only the still-unresolved matches; each may be keyed by transactionKey or _id.
    // Only `_id` and `status` are read below, so this stays a lean projection
    // rather than hydrating up to 500 full Mongoose documents.
    const orFilters = ids.flatMap((id) => idFilter(id).$or);
    const transactions = await IISTransaction.find({
      $and: [{ $or: orFilters }, { glitchResolved: { $ne: true } }],
    }).select('_id status').lean();

    const resolvedBy = req.user?.email || req.user?.name || 'system';
    const now = new Date();
    const ops = transactions.map((transaction) => ({
      updateOne: {
        // Re-check glitchResolved in the filter so concurrent resolves can't double-apply.
        filter: { _id: transaction._id, glitchResolved: { $ne: true } },
        update: {
          $set: {
            previousStatus: transaction.status || '',
            status: resolvedStatus,
            resolvedStatus,
            resolutionAction: action,
            resolutionJustification: justification,
            resolvedBy,
            resolvedAt: now,
            glitchResolved: true,
          },
        },
      },
    }));

    let resolved = 0;
    if (ops.length) {
      const result = await IISTransaction.bulkWrite(ops, { ordered: false });
      resolved = result.modifiedCount || 0;
    }
    const skipped = ids.length - resolved;

    if (resolved > 0) {
      invalidateIisDataCache();
      invalidateGlitchCache();
    }
    logTransactionActivity(
      req,
      'iis_transactions.glitch_resolved_bulk',
      `Bulk-resolved ${resolved} IIS glitch transaction${resolved === 1 ? '' : 's'} → ${resolvedStatus}.`,
      { requested: ids.length, resolved, skipped, resolutionAction: action, resolvedStatus, justification },
      'warn',
    );

    return res.json({ resolved, requested: ids.length, skipped });
  } catch (error) {
    return next(error);
  }
};

// GET /api/iis-transactions/glitches/resolved
// Paginated, searchable list of resolved IIS transactions for the Developer
// Manager > Resolved IIS Transactions tab. Sourced from the live `iis-data`
// collection (rows flagged glitchResolved:true) — no duplicate store needed. The
// resolution audit fields (resolvedBy/resolvedAt/status/justification) live on
// each row and persist even though the row is excluded from active glitch/aging
// calculations, so the history is retained.
const RESOLVED_SORT_MAP = {
  resolvedAt: 'resolvedAt',
  employeeName: 'receiverName',
  agingDaysBeforeResolution: 'daysFromLastActed',
  transactionDate: 'transactionDate',
  resolvedBy: 'resolvedBy',
  resolvedStatus: 'resolvedStatus',
};

export const getResolvedIisTransactions = async (req, res, next) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const pageSize = Math.min(200, Math.max(1, parseInt(req.query.pageSize ?? req.query.limit, 10) || 25));
    const search = cleanText(req.query.search);
    const sortField = RESOLVED_SORT_MAP[req.query.sortField] || 'resolvedAt';
    const sortOrder = (req.query.sortOrder === 'ascend' || req.query.sortOrder === 'asc') ? 1 : -1;

    const filter = { glitchResolved: true };
    if (search) {
      const regex = parseRegex(search);
      filter.$or = [
        { receiverName: regex },
        { 'receiverEmployee.name': regex },
        { 'receiverEmployee.embId': regex },
        { 'receiverEmployee.section': regex },
        { 'receiverEmployee.division': regex },
        { transactionNo: regex },
        { resolvedBy: regex },
        { resolvedStatus: regex },
        { companyName: regex },
        { resolutionJustification: regex },
      ];
    }

    const total = await IISTransaction.countDocuments(filter);
    const rows = await IISTransaction.find(filter)
      .select('transactionKey transactionNo companyName subject type receiverName receiverEmployee transactionDate dateLastActed daysFromLastActed status previousStatus resolvedStatus resolutionAction resolutionJustification resolvedBy resolvedAt')
      .sort({ [sortField]: sortOrder, _id: -1 })
      .skip((page - 1) * pageSize)
      .limit(pageSize)
      .lean()
      .maxTimeMS(15000);

    const data = rows.map((row) => ({
      id: row.transactionKey,
      transactionKey: row.transactionKey,
      transactionNo: row.transactionNo || '',
      employeeName: row.receiverEmployee?.name || row.receiverName || '',
      employeeEmbId: row.receiverEmployee?.embId || '',
      division: row.receiverEmployee?.division || '',
      section: row.receiverEmployee?.section || '',
      companyName: row.companyName || '',
      subject: row.subject || '',
      transactionType: row.type || '',
      transactionDate: row.transactionDate || '',
      agingDaysBeforeResolution: Number(row.daysFromLastActed) || 0,
      previousStatus: row.previousStatus || '',
      resolvedStatus: row.resolvedStatus || row.status || '',
      resolutionAction: row.resolutionAction || '',
      remarks: row.resolutionJustification || '',
      resolvedBy: row.resolvedBy || 'system',
      resolvedAt: row.resolvedAt || null,
    }));

    return res.json({ data, total, page, pageSize });
  } catch (error) {
    return next(error);
  }
};

// GET /api/iis-transactions/glitches/export
// Streams an .xlsx of every AFFECTED transaction for the flagged employees that
// match the current IIS Glitches filters (not just the visible page). Each row
// includes the IIS Transaction Ref No (transactionNo) so exported glitches can
// be traced back to the source IIS transaction record.
export const exportIisGlitches = async (req, res, next) => {
  try {
    const agingThreshold = Math.max(1, parseInt(req.query.agingThreshold, 10) || GLITCH_AGING_DEFAULT);
    const minAverageDays = Math.max(0, Number.isFinite(parseInt(req.query.minAverageDays, 10)) ? parseInt(req.query.minAverageDays, 10) : GLITCH_AVG_DAYS_THRESHOLD);
    const glitchType = cleanText(req.query.glitchType);
    const search = cleanText(req.query.search || req.query.employeeName).toLowerCase();
    const employeeId = cleanText(req.query.employeeId);
    const statusFilter = splitMonitoringParam(req.query.status);
    const resignedCosOnly = ['true', '1'].includes(String(req.query.resignedCos ?? req.query.resignedCosOnly).toLowerCase());

    const candidates = await loadGlitchCandidates();
    const nowMs = Date.now();

    let scoped = candidates;
    if (statusFilter.length) scoped = scoped.filter((row) => statusFilter.includes(row.status));
    scoped = buildDateRangeFilter(scoped, req.query.dateFrom, req.query.dateTo);

    // Group candidate transactions per employee, keeping each affected row so
    // the export can emit one line per traceable IIS transaction.
    const groups = new Map();
    scoped.forEach((row) => {
      const key = glitchEmployeeKey(row);
      if (!groups.has(key)) {
        groups.set(key, {
          key,
          employeeName: row.receiverEmployee?.name || row.receiverName || 'Unassigned Receiver',
          matchedAccount: row.receiverEmployee || null,
          matchStatus: row.receiverMatchStatus || (row.receiverEmployee ? 'matched' : 'unmatched'),
          agings: [], affected: 0, types: new Set(), affectedRows: [],
        });
      }
      const group = groups.get(key);
      const aging = rowAgingDays(row, nowMs);
      if (aging != null) group.agings.push(aging);
      const glitch = detectGlitch(row, nowMs, agingThreshold);
      if (glitch) group.types.add(glitch.type);
      const isAffected = glitch != null || (aging != null && aging >= agingThreshold);
      if (isAffected) {
        group.affected += 1;
        group.affectedRows.push({ row, aging, glitch });
      }
    });

    // Score + filter employees with the SAME rules as getIisGlitches so the
    // export mirrors exactly what the table would show for these filters.
    let employees = [...groups.values()].map((group) => {
      const avg = group.agings.length ? group.agings.reduce((sum, value) => sum + value, 0) / group.agings.length : 0;
      return {
        ...group,
        avgProcessingDays: Math.round(avg * 10) / 10,
        glitchReason: buildEmployeeGlitchReason(avg, group.affected, [...group.types], minAverageDays),
      };
    }).filter((group) => group.avgProcessingDays >= minAverageDays && group.affected > 0);

    if (search) employees = employees.filter((group) => group.employeeName.toLowerCase().includes(search) || (group.matchedAccount?.embId || '').toLowerCase().includes(search));
    if (employeeId) employees = employees.filter((group) => String(group.matchedAccount?._id || '') === employeeId);
    if (glitchType) employees = employees.filter((group) => group.types.has(glitchType));
    if (resignedCosOnly) employees = employees.filter((group) => isResignedCos(group.matchedAccount));

    // Flatten to one row per affected IIS transaction.
    const exportRows = [];
    employees.forEach((group) => {
      group.affectedRows.forEach(({ row, glitch }) => {
        const type = glitch?.type || 'stale_open';
        const derivedTime = parseIisDateTime(row.transactionDate || row.dateLastActed || row.dateStarted);
        exportRows.push({
          employeeName: group.employeeName,
          employeeId: group.matchedAccount?.embId || '',
          employeeStatus: group.matchedAccount?.status || '',
          matchStatus: group.matchStatus || '',
          // IIS Transaction Ref No — required for traceability back to the source record.
          refNo: cleanText(row.transactionNo) || row.transactionKey || '',
          transactionDate: row.transactionDate || (derivedTime ? toDateKey(derivedTime) : ''),
          transactionType: row.type || '',
          receiver: row.receiverName || '',
          office: group.matchedAccount?.division || group.matchedAccount?.section || '',
          glitchType: GLITCH_LABELS[type] || type,
          glitchReason: glitch?.reason || group.glitchReason || '',
          remaining: group.affected,
          dateDetected: row.createdAt ? new Date(row.createdAt).toISOString().slice(0, 10) : '',
        });
      });
    });

    // Validation: surface any rows that could not be traced to a ref no.
    const missingRef = exportRows.filter((entry) => !entry.refNo).length;
    if (missingRef > 0) {
      console.warn(`[iis-glitches-export] ${missingRef}/${exportRows.length} exported rows are missing an IIS Transaction Ref No.`);
    }

    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('IIS Glitches');
    sheet.columns = [
      { header: 'Employee Name', key: 'employeeName', width: 26 },
      { header: 'Employee ID', key: 'employeeId', width: 16 },
      { header: 'Employee Status', key: 'employeeStatus', width: 16 },
      { header: 'Match Status', key: 'matchStatus', width: 14 },
      { header: 'IIS Transaction Ref No', key: 'refNo', width: 22 },
      { header: 'Transaction Date', key: 'transactionDate', width: 16 },
      { header: 'Transaction Type', key: 'transactionType', width: 22 },
      { header: 'Receiver', key: 'receiver', width: 24 },
      { header: 'Office / Division', key: 'office', width: 22 },
      { header: 'Glitch Type', key: 'glitchType', width: 20 },
      { header: 'Glitch Reason', key: 'glitchReason', width: 50 },
      { header: 'Remaining IIS Transactions', key: 'remaining', width: 22 },
      { header: 'Date Detected', key: 'dateDetected', width: 14 },
    ];
    sheet.getRow(1).font = { bold: true };
    exportRows.forEach((entry) => sheet.addRow(entry));

    logTransactionActivity(
      req,
      'iis_transactions.glitch_export',
      `Exported ${exportRows.length} IIS glitch transaction${exportRows.length === 1 ? '' : 's'} across ${employees.length} flagged employee${employees.length === 1 ? '' : 's'}.`,
      { rowCount: exportRows.length, employees: employees.length, missingRef },
    );

    const stamp = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="iis-glitches-export-${stamp}.xlsx"`);
    await workbook.xlsx.write(res);
    return res.end();
  } catch (error) {
    return next(error);
  }
};



const buildMonitoringFilterOptions = (rows = []) => ({
  types: [...new Set(rows.map((row) => row.employeeType).filter(Boolean))].sort(),
  divisions: [...new Set(rows.map((row) => row.division).filter(Boolean))].sort(),
  sections: [...new Set(rows.map((row) => row.section).filter(Boolean))].sort(),
});

const buildMonitoringStats = (rows = []) => {
  const totalPending = rows.reduce((sum, row) => sum + Number(row.latestPendingCount || 0), 0);
  // Each row's average is over THAT employee's pending transactions, so rolling
  // them up has to weight by the pending count. A plain mean of the averages let
  // one employee holding a single 568-day transaction count as much as a
  // colleague carrying 577 — the same defect the dashboard carried.
  const avgRows = rows.filter((row) => Number(row.averageDaysFromLastActed || 0) > 0
    && Number(row.latestPendingCount || 0) > 0);
  const weight = avgRows.reduce((sum, row) => sum + Number(row.latestPendingCount || 0), 0);
  const avgDays = weight
    ? avgRows.reduce(
      (sum, row) => sum + Number(row.averageDaysFromLastActed || 0) * Number(row.latestPendingCount || 0),
      0,
    ) / weight
    : 0;
  return {
    personnel: rows.length,
    totalPending,
    withPending: rows.filter((row) => Number(row.latestPendingCount || 0) > 0).length,
    // Work cleared through IIS Glitches across the listed personnel, so resolved
    // effort is visible on the monitoring summary rather than only per-employee.
    totalResolved: rows.reduce((sum, row) => sum + Number(row.resolvedCount || 0), 0),
    avgDays: Number(avgDays.toFixed(1)),
  };
};

const buildMonitoringDateColumns = (rows = []) => {
  const dates = new Map();
  rows.forEach((row) => {
    (row.pendingHistory || []).forEach((entry) => {
      if (!entry.date) return;
      const key = new Date(entry.date).toISOString();
      if (!dates.has(key)) dates.set(key, entry.label || '');
    });
  });
  return [...dates.entries()]
    .map(([date, label]) => ({ date, label }))
    .sort((left, right) => new Date(left.date) - new Date(right.date));
};

const resolveMonitoringSummaryData = async () => {
  const dataViz = await loadDataVizMonitoringRows();
  const analytics = await getCachedIisAnalytics();
  if (await latestUploadWins(analytics, dataViz)) {
    return {
      rows: mergeMonitoringRowsWithUploadBatch(dataViz.rows || [], analytics.monitoringRows || [], analytics.latestUploadBatch),
      source: 'latest-upload',
      latestUploadBatch: analytics.latestUploadBatch,
    };
  }
  if (dataViz.rows?.length) return { rows: dataViz.rows, source: 'summary.xlsx', latestUploadBatch: null };
  return { rows: analytics.monitoringRows || [], source: 'iis-data', latestUploadBatch: null };
};

export const getTransactionMonitoringSummary = async (req, res, next) => {
  try {
    const { rows: allRows, source, latestUploadBatch } = await resolveMonitoringSummaryData();

    const filterOptions = buildMonitoringFilterOptions(allRows);
    const search = cleanText(req.query.search).toLowerCase();
    const empTypes = splitMonitoringParam(req.query.employeeType);
    const divisions = splitMonitoringParam(req.query.division);
    const sections = splitMonitoringParam(req.query.section);

    const filtered = allRows.filter((row) => {
      if (search) {
        const haystack = `${row.employeeName || ''} ${row.division || ''} ${row.section || ''} ${row.employeeType || ''}`.toLowerCase();
        if (!haystack.includes(search)) return false;
      }
      if (empTypes.length && !empTypes.includes(row.employeeType)) return false;
      if (divisions.length && !divisions.includes(row.division)) return false;
      if (sections.length && !sections.includes(row.section)) return false;
      return true;
    }).sort((left, right) =>
      (Number(right.latestPendingCount || 0) - Number(left.latestPendingCount || 0))
      || String(left.employeeName || '').localeCompare(String(right.employeeName || '')));

    const stats = buildMonitoringStats(filtered);
    const dateColumns = buildMonitoringDateColumns(filtered);
    const total = filtered.length;
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const pageSize = Math.min(500, Math.max(1, parseInt(req.query.pageSize, 10) || 20));
    const data = req.query.all === 'true' ? filtered : filtered.slice((page - 1) * pageSize, page * pageSize);

    return res.json({ data, total, page, pageSize, stats, filterOptions, dateColumns, source, latestUploadBatch });
  } catch (error) {
    return next(error);
  }
};

const anchoredRegex = (value) => new RegExp(`^${String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');

/**
 * One employee's IIS transaction profile.
 *
 * Three things this used to get wrong, all of which surfaced as zeroes in the
 * profile modal:
 *
 *   1. It returned only `{ transactions }`. The UI reads `group.avgDays`,
 *      `group.threadCount`, `group.typeCounts` and `group.statusCounts`, so
 *      "Avg Days" and "Conversation Threads" always rendered 0 and the analytics
 *      tab fell through to "No IIS transaction profile found".
 *   2. It matched the employee on `receiverName` only. That is the RAW IIS
 *      string, while the caller passes the matched HR-PMS name — so for anyone
 *      whose IIS spelling differs from the roster (exactly the mismatch cases)
 *      the lookup returned nothing.
 *   3. It hard-scoped to the newest upload wave, so an employee last seen in an
 *      earlier extract showed an empty profile even though the dashboard listed
 *      them with pending work.
 *
 * Resolved transactions are reported separately rather than dropped: they are no
 * longer pending, but they are work the employee cleared.
 */
export const getEmployeeProfile = async (req, res, next) => {
  try {
    const employeeId = cleanText(req.query.employeeId);
    const employeeName = cleanText(req.query.employeeName);
    const orFilters = [];
    if (employeeName) {
      // Match the raw IIS receiver string AND the matched roster name.
      orFilters.push({ receiverName: anchoredRegex(employeeName) });
      orFilters.push({ 'receiverEmployee.name': anchoredRegex(employeeName) });
    }
    if (employeeId && /^[a-f\d]{24}$/i.test(employeeId)) orFilters.push({ 'receiverEmployee._id': employeeId });
    if (orFilters.length === 0) return res.json({ data: { transactions: [], group: null } });

    const identityFilter = { $or: orFilters };
    const latestUploadFilter = await getLatestUploadFilter();
    const fields = `${TRANSACTION_LIST_FIELDS} glitchResolved resolvedStatus previousStatus resolvedBy resolvedAt resolutionJustification`;

    const load = (filter) => IISTransaction.find(filter)
      .select(fields)
      .sort({ dateLastActed: -1, uploadedAt: -1 })
      .limit(5000)
      .lean()
      .maxTimeMS(20000);

    // Prefer the newest extract, but fall back to the employee's whole history
    // rather than showing an empty profile.
    let rows = latestUploadFilter ? await load({ $and: [identityFilter, latestUploadFilter] }) : [];
    let scope = 'latest-upload';
    if (rows.length === 0) {
      rows = await load(identityFilter);
      scope = latestUploadFilter ? 'all-uploads' : 'latest-upload';
    }

    const pending = rows.filter((row) => row.glitchResolved !== true);
    const resolved = rows.filter((row) => row.glitchResolved === true);

    const tally = (list, field) => list.reduce((acc, row) => {
      const key = cleanText(row[field]) || 'Unspecified';
      acc[key] = (acc[key] || 0) + 1;
      return acc;
    }, {});

    // Average days over PENDING work only — a resolved transaction is no longer
    // ageing, so including it would understate the live backlog.
    //
    // The dashboard's employee table derives this from the weekly monitoring
    // window, which is a different scope from the rows loaded here; computing it
    // independently made the profile modal disagree with the table for the same
    // person (69d vs 96d). The analytics figure wins where it exists so the two
    // surfaces always match, and the local computation is the fallback.
    const agingRows = pending.filter((row) => Number.isFinite(Number(row.daysFromLastActed)));
    const localAvgDays = agingRows.length
      ? agingRows.reduce((sum, row) => sum + Number(row.daysFromLastActed || 0), 0) / agingRows.length
      : 0;
    const threadKeys = new Set(pending.map((row) => row.transactionNo || row.transactionKey).filter(Boolean));
    const matched = rows.find((row) => row.receiverEmployee)?.receiverEmployee || null;

    // Monitoring rows are keyed by the MATCHED roster name, so a lookup by the raw
    // IIS spelling has to resolve through the matched account (or its EMB ID) —
    // otherwise the profile silently fell back to its own average and disagreed
    // with the table for exactly the mismatched employees.
    const candidateNames = new Set(
      [employeeName, matched?.name].filter(Boolean).map((value) => normalizePersonKey(value)),
    );
    const monitoringRow = await getCachedIisAnalytics()
      .then((analytics) => (analytics.monitoringRows || []).find((candidate) => (
        (matched?.embId && candidate.embId && candidate.embId === matched.embId)
        || candidateNames.has(normalizePersonKey(candidate.employeeName))
      )))
      .catch(() => null);
    const avgDays = monitoringRow?.averageDaysFromLastActed || localAvgDays;

    return res.json({
      data: {
        employee: matched,
        transactions: rows.map(toPublicTransaction),
        group: {
          key: employeeId || employeeName,
          receiverName: matched?.name || employeeName,
          receiverEmployee: matched,
          scope,
          rowCount: pending.length,
          latestPendingCount: pending.length,
          avgDays: Number(avgDays.toFixed(1)),
          threadCount: threadKeys.size,
          types: [...new Set(pending.map((row) => cleanText(row.type)).filter(Boolean))],
          statuses: [...new Set(pending.map((row) => cleanText(row.status)).filter(Boolean))],
          typeCounts: tally(pending, 'type'),
          statusCounts: tally(pending, 'status'),
          // Work cleared through IIS Glitches, credited to this employee.
          resolvedCount: resolved.length,
          resolvedStatusCounts: tally(resolved, 'resolvedStatus'),
          latestResolvedAt: resolved.reduce((latest, row) => {
            const at = row.resolvedAt ? new Date(row.resolvedAt).getTime() : 0;
            return at > latest ? at : latest;
          }, 0) || null,
          totalHandledCount: pending.length + resolved.length,
        },
      },
    });
  } catch (error) {
    return next(error);
  }
};