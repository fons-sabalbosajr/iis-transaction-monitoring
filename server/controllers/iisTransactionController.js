import IISTransaction from '../models/IISTransaction.js';
import { getMonitoringSourceConfig, saveMonitoringSourceConfig } from '../services/monitoringSourceService.js';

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
    if (req.query.receiver) filter.receiverName = parseRegex(req.query.receiver);
    if (req.query.sender) filter.senderName = parseRegex(req.query.sender);

    const limit = Math.min(10000, Math.max(1, parseInt(req.query.limit, 10) || 500));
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

    const keys = validRows.map((row) => row.transactionKey);
    const existingKeys = new Set((await IISTransaction.find({ transactionKey: { $in: keys } }).select('transactionKey').lean()).map((row) => row.transactionKey));
    const newRows = validRows.filter((row) => !existingKeys.has(row.transactionKey));
    let inserted = 0;

    if (newRows.length > 0) {
      const result = await IISTransaction.bulkWrite(
        newRows.map((row) => ({
          updateOne: {
            filter: { transactionKey: row.transactionKey },
            update: { $setOnInsert: toStoredTransaction(row, req.user?.email) },
            upsert: true
          }
        })),
        { ordered: false }
      );
      inserted = result.upsertedCount || 0;
    }

    const total = await IISTransaction.countDocuments();
    return res.status(201).json({
      parsed: rows.length,
      inserted,
      skipped: rows.length - inserted,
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
    return res.json({ deleted: result.deletedCount || 0, message: 'IIS transaction data cleared.' });
  } catch (error) {
    return next(error);
  }
};