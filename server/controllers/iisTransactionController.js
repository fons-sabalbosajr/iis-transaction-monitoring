import IISTransaction from '../models/IISTransaction.js';
import IISPersonnel from '../models/IISPersonnel.js';
import { logActivity } from '../models/Log.js';
import { getMonitoringSourceConfig, saveMonitoringSourceConfig } from '../services/monitoringSourceService.js';
import { getCachedIisAnalytics, getCachedReceiverGroups, invalidateIisDataCache } from '../services/iisDataCacheService.js';
import { loadDataVizMonitoringRows, loadWeeklyHistory } from '../utils/excelHistoryUtils.js';
import { mergeMonitoringRowsWithUploadBatch, normalizePersonKey, parseIisDateTime, selectLatestUploadBatch, shouldUseLatestUploadBatch, toDateKey } from '../utils/iisTransactionAnalytics.js';

const MAX_IMPORT_ROWS = 15000;
const TRANSACTION_LIST_FIELDS = [
  'transactionKey', 'transactionNo', 'companyEmbId', 'companyName', 'subject',
  'type', 'status', 'senderName', 'receiverName', 'senderEmployee', 'receiverEmployee',
  'receiverMatchStatus', 'receiverMatchConfidence', 'senderMatchStatus', 'senderMatchConfidence',
  'dateStarted', 'workingDays', 'dateLastActed', 'daysFromLastActed', 'transactionDate',
  'actionTaken', 'remarks', 'sheetName', 'sourceFile', 'uploadedAt', 'importedBy',
  'createdAt', 'updatedAt'
].join(' ');
const parseRegex = (value) => new RegExp(String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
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

const getLatestUploadFilter = async () => {
  const uploadRows = await IISTransaction.find({ uploadedAt: { $exists: true, $ne: null } })
    .select('uploadedAt')
    .sort({ uploadedAt: -1 })
    .lean()
    .maxTimeMS(20000);
  const batch = selectLatestUploadBatch(uploadRows);
  if (!batch?.endTime) return null;
  return { uploadedAt: { $gte: new Date(batch.startTime), $lte: new Date(batch.endTime) } };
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
    const legacyRowsPending = hasDateRange
      ? await IISTransaction.countDocuments({ ...filter, transactionDate: { $exists: false } }).catch(() => 0)
      : 0;
    const canUseIndexedDate = hasDateRange && legacyRowsPending === 0;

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
    }
    const uploadMeta = {
      uploadSessionId: cleanText(req.get('x-upload-session-id')),
      sourceFile: cleanText(req.get('x-upload-file-name')) || cleanText(validRows[0]?.sourceFile),
      chunkIndex: chunkIndexHeader,
      chunkCount: chunkCountHeader,
      expectedRows: Number(req.get('x-upload-total-rows') || rows.length),
      parsed: rows.length,
      validRows: validRows.length,
      inserted,
      updated,
      skipped: Math.max(0, rows.length - inserted - updated),
      collectionTotal: total,
      uploadedAt: validRows[0]?.uploadedAt || null,
    };
    logTransactionActivity(req, 'iis_transactions.import_chunk', `Imported IIS transaction chunk ${uploadMeta.chunkIndex || '?'} of ${uploadMeta.chunkCount || '?'}.`, uploadMeta);
    if (uploadMeta.chunkCount && uploadMeta.chunkIndex === uploadMeta.chunkCount) {
      logTransactionActivity(req, 'iis_transactions.import_completed', `Completed IIS Excel upload with ${uploadMeta.expectedRows.toLocaleString()} parsed row${uploadMeta.expectedRows === 1 ? '' : 's'}.`, uploadMeta);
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

// In-memory candidate cache so pagination / filter changes don't re-scan Mongo.
let _glitchCandidateCache = { rows: null, at: 0 };
const GLITCH_CACHE_TTL_MS = 5 * 60 * 1000;
const invalidateGlitchCache = () => { _glitchCandidateCache = { rows: null, at: 0 }; };

const loadGlitchCandidates = async () => {
  if (_glitchCandidateCache.rows && (Date.now() - _glitchCandidateCache.at) < GLITCH_CACHE_TTL_MS) {
    return _glitchCandidateCache.rows;
  }
  const rows = await IISTransaction.find(GLITCH_CANDIDATE_FILTER)
    .select(`${TRANSACTION_LIST_FIELDS} glitchResolved`)
    .lean()
    .maxTimeMS(30000);
  _glitchCandidateCache = { rows, at: Date.now() };
  return rows;
};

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
    const sortBy = ['avgProcessingDays', 'affectedCount', 'employeeName', 'oldestStaleDate', 'latestValidDate'].includes(req.query.sortBy)
      ? req.query.sortBy : 'avgProcessingDays';
    const sortOrder = req.query.sortOrder === 'asc' ? 1 : -1;

    // Broad candidate set loaded once and cached (pagination/filters run in memory).
    const candidates = await loadGlitchCandidates();
    const nowMs = Date.now();

    let scoped = candidates;
    if (statusFilter.length) scoped = scoped.filter((row) => statusFilter.includes(row.status));
    scoped = buildDateRangeFilter(scoped, req.query.dateFrom, req.query.dateTo);

    // Group candidate transactions per employee (receiver).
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

    let rows = [...groups.values()].map((group) => {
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

    if (search) rows = rows.filter((row) => row.employeeName.toLowerCase().includes(search) || (row.matchedAccount?.embId || '').toLowerCase().includes(search));
    if (employeeId) rows = rows.filter((row) => row.matchedAccount?._id === employeeId);
    if (glitchType) rows = rows.filter((row) => row.glitchTypes.some((entry) => entry.type === glitchType));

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
export const getIisGlitchEmployeeTransactions = async (req, res, next) => {
  try {
    const key = cleanText(req.query.employeeKey);
    if (!key) return res.status(400).json({ message: 'employeeKey is required.' });
    const agingThreshold = Math.max(1, parseInt(req.query.agingThreshold, 10) || GLITCH_AGING_DEFAULT);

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
    return res.json({ data: transactions, total: transactions.length });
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



const buildMonitoringFilterOptions = (rows = []) => ({
  types: [...new Set(rows.map((row) => row.employeeType).filter(Boolean))].sort(),
  divisions: [...new Set(rows.map((row) => row.division).filter(Boolean))].sort(),
  sections: [...new Set(rows.map((row) => row.section).filter(Boolean))].sort(),
});

const buildMonitoringStats = (rows = []) => {
  const totalPending = rows.reduce((sum, row) => sum + Number(row.latestPendingCount || 0), 0);
  const avgRows = rows.filter((row) => Number(row.averageDaysFromLastActed || 0) > 0);
  const avgDays = avgRows.length
    ? avgRows.reduce((sum, row) => sum + Number(row.averageDaysFromLastActed || 0), 0) / avgRows.length
    : 0;
  return {
    personnel: rows.length,
    totalPending,
    withPending: rows.filter((row) => Number(row.latestPendingCount || 0) > 0).length,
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

export const getEmployeeProfile = async (req, res, next) => {
  try {
    const employeeId = cleanText(req.query.employeeId);
    const employeeName = cleanText(req.query.employeeName);
    const orFilters = [];
    if (employeeName) orFilters.push({ receiverName: anchoredRegex(employeeName) });
    if (employeeId && /^[a-f\d]{24}$/i.test(employeeId)) orFilters.push({ 'receiverEmployee._id': employeeId });
    if (orFilters.length === 0) return res.json({ data: { transactions: [] } });

    const latestUploadFilter = await getLatestUploadFilter();
    const query = latestUploadFilter
      ? { $and: [{ $or: orFilters }, latestUploadFilter] }
      : { $or: orFilters };
    const rows = await IISTransaction.find(query)
      .select(TRANSACTION_LIST_FIELDS)
      .sort({ dateLastActed: -1, uploadedAt: -1 })
      .limit(5000)
      .lean()
      .maxTimeMS(20000);
    return res.json({ data: { transactions: rows.map(toPublicTransaction) } });
  } catch (error) {
    return next(error);
  }
};