import IISTransaction from '../models/IISTransaction.js';
import IISPersonnel from '../models/IISPersonnel.js';
import { logActivity } from '../models/Log.js';
import { getMonitoringSourceConfig, saveMonitoringSourceConfig, MONITORING_SOURCE_MODES, MONITORING_SOURCE_VALUES } from '../services/monitoringSourceService.js';
import { getCachedIisAnalytics, getCachedReceiverGroups, invalidateIisDataCache } from '../services/iisDataCacheService.js';
import { deleteJsonSourceFile, exportJsonSourceRows, loadJsonMonitoringPayload, getJsonSourceInfo, persistUploadedJsonFiles, previewJsonSourceFile, readJsonSourceFile } from '../services/jsonMonitoringSourceService.js';
import { loadDataVizMonitoringRows, loadWeeklyHistory } from '../utils/excelHistoryUtils.js';
import { mergeMonitoringRowsWithUploadBatch, normalizePersonKey, parseIisDateTime, selectLatestUploadBatch, shouldUseLatestUploadBatch } from '../utils/iisTransactionAnalytics.js';

const MAX_IMPORT_ROWS = 15000;
const TRANSACTION_LIST_FIELDS = [
  'transactionKey', 'transactionNo', 'companyEmbId', 'companyName', 'subject',
  'type', 'status', 'senderName', 'receiverName', 'senderEmployee', 'receiverEmployee',
  'dateStarted', 'workingDays', 'dateLastActed', 'daysFromLastActed',
  'actionTaken', 'remarks', 'sheetName', 'sourceFile', 'uploadedAt', 'importedBy',
  'createdAt', 'updatedAt'
].join(' ');
const parseRegex = (value) => new RegExp(String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
const getRowKey = (row) => String(row?.transactionKey || row?.id || '').trim();

const cleanText = (value = '') => String(value || '').replace(/\s+/g, ' ').trim();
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
  dateStarted: row.dateStarted || '',
  workingDays: Number(row.workingDays || 0),
  dateLastActed: row.dateLastActed || '',
  daysFromLastActed: Number(row.daysFromLastActed || 0),
  actionTaken: row.actionTaken || '',
  remarks: row.remarks || '',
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
      { $set: { receiverEmployee } },
    );
    invalidateIisDataCache();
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

    const hasDateRange = Boolean(req.query.dateFrom || req.query.dateTo);
    let rows;
    let total;
    if (hasDateRange || req.query.export === 'true') {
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
    if (!MONITORING_SOURCE_VALUES.includes(mode)) {
      return res.status(400).json({ message: `mode must be one of: ${MONITORING_SOURCE_VALUES.join(', ')}.` });
    }
    const config = await saveMonitoringSourceConfig({ mode, updatedBy: req.user?.email || req.user?.name || 'system' });
    if (mode === MONITORING_SOURCE_MODES.JSON) {
      await loadJsonMonitoringPayload();
    }
    logTransactionActivity(req, 'iis_transactions.source_update', `Changed IIS monitoring source to ${mode}.`, { mode });
    return res.json(config);
  } catch (error) {
    return next(error);
  }
};

export const getJsonSourceConnectionInfo = async (_req, res, next) => {
  try {
    return res.json(await getJsonSourceInfo());
  } catch (error) {
    return next(error);
  }
};

export const uploadJsonSourceFiles = async (req, res, next) => {
  try {
    const files = Array.isArray(req.body?.files) ? req.body.files : [];
    const options = req.body?.options && typeof req.body.options === 'object' ? req.body.options : {};
    const result = await persistUploadedJsonFiles(files, options);
    logTransactionActivity(req, 'iis_transactions.json_source_upload', 'Uploaded JSON source files for Override DB Connection.', {
      files: result.savedFiles.join(','),
      count: result.savedFiles.length,
    });
    return res.status(201).json(result);
  } catch (error) {
    return next(error);
  }
};

export const removeJsonSourceFile = async (req, res, next) => {
  try {
    const result = await deleteJsonSourceFile(req.params.fileName);
    logTransactionActivity(req, 'iis_transactions.json_source_delete', 'Deleted a JSON snapshot file from Override DB Connection.', {
      file: result.deletedFile,
    }, 'warn');
    return res.json(result);
  } catch (error) {
    return next(error);
  }
};

export const downloadJsonSourceFile = async (req, res, next) => {
  try {
    const { fileName, content } = readJsonSourceFile(req.params.fileName);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    return res.send(content);
  } catch (error) {
    return next(error);
  }
};

export const getJsonSourceFilePreview = async (req, res, next) => {
  try {
    const limit = req.query?.limit;
    return res.json(previewJsonSourceFile(req.params.fileName, limit));
  } catch (error) {
    return next(error);
  }
};

export const exportJsonSourceData = async (req, res, next) => {
  try {
    const filters = req.body && typeof req.body === 'object' ? req.body : {};
    return res.json({ data: await exportJsonSourceRows(filters) });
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
    invalidateIisDataCache();
    const uploadMeta = {
      uploadSessionId: cleanText(req.get('x-upload-session-id')),
      sourceFile: cleanText(req.get('x-upload-file-name')) || cleanText(validRows[0]?.sourceFile),
      chunkIndex: Number(req.get('x-upload-chunk-index') || 0),
      chunkCount: Number(req.get('x-upload-chunk-count') || 0),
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
    logTransactionActivity(req, 'iis_transactions.clear', `Cleared ${Number(result.deletedCount || 0).toLocaleString()} IIS transaction row${result.deletedCount === 1 ? '' : 's'}.`, {
      deleted: result.deletedCount || 0,
    }, 'warn');
    return res.json({ deleted: result.deletedCount || 0, message: 'IIS transaction data cleared.' });
  } catch (error) {
    return next(error);
  }
};

const splitMonitoringParam = (value) => String(value || '').split(',').map((item) => item.trim()).filter(Boolean);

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
  const sourceConfig = await getMonitoringSourceConfig();
  if (sourceConfig.mode === MONITORING_SOURCE_MODES.JSON) {
    const jsonPayload = await loadJsonMonitoringPayload();
    return { rows: jsonPayload.monitoringRows, source: 'json', latestUploadBatch: null };
  }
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