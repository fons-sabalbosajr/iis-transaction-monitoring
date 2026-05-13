import IISTransaction from '../models/IISTransaction.js';
import IISPersonnel from '../models/IISPersonnel.js';
import { getMonitoringSourceConfig, saveMonitoringSourceConfig } from '../services/monitoringSourceService.js';
import { getCachedIisAnalytics, getCachedReceiverGroups, invalidateIisDataCache } from '../services/iisDataCacheService.js';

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

    const limit = Math.min(10000, Math.max(1, parseInt(req.query.limit, 10) || 10000));
    const rows = await IISTransaction.find(filter)
      .select(TRANSACTION_LIST_FIELDS)
      .sort({ uploadedAt: -1, updatedAt: -1 })
      .limit(limit)
      .lean()
      .maxTimeMS(20000);
    return res.json({ data: rows.map(({ transactionKey, ...row }) => ({ ...row, id: transactionKey, transactionKey })) });
  } catch (error) {
    return next(error);
  }
};

export const getReceiverGroups = async (_req, res, next) => {
  try {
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
    invalidateIisDataCache();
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

export const clearTransactions = async (_req, res, next) => {
  try {
    const result = await IISTransaction.deleteMany({});
    invalidateIisDataCache();
    return res.json({ deleted: result.deletedCount || 0, message: 'IIS transaction data cleared.' });
  } catch (error) {
    return next(error);
  }
};

export const getTransactionMonitoringSummary = async (_req, res, next) => {
  try {
    const analytics = await getCachedIisAnalytics();
    return res.json({ data: analytics.monitoringRows });
  } catch (error) {
    return next(error);
  }
};