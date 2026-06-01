import IISMonitoringSummary from '../models/IISMonitoringSummary.js';
import { getCachedMonitoringSummaries, invalidateIisDataCache } from '../services/iisDataCacheService.js';

const MAX_SUMMARY_ROWS = 3000;

const normalizeKey = (value) => String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '').trim();

const toDate = (value) => {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

const toNumber = (value) => {
  if (value === '' || value === null || value === undefined) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

const toStoredSummary = (row, userEmail) => {
  const pendingHistory = Array.isArray(row.pendingHistory)
    ? row.pendingHistory
        .map((entry) => ({
          date: toDate(entry.date),
          label: String(entry.label || '').trim(),
          count: toNumber(entry.count)
        }))
        .filter((entry) => entry.date && entry.label)
    : [];
  const latest = pendingHistory
    .filter((entry) => entry.count !== null)
    .sort((left, right) => right.date - left.date)[0] || pendingHistory[pendingHistory.length - 1] || null;

  return {
    summaryKey: row.summaryKey || normalizeKey(row.employeeName),
    embId: row.embId || '',
    employeeName: row.employeeName || '',
    employeeType: row.employeeType || '',
    division: row.division || '',
    section: row.section || '',
    pendingHistory,
    latestPendingDate: latest?.date || null,
    latestPendingLabel: latest?.label || '',
    latestPendingCount: latest?.count ?? 0,
    averageDaysFromLastActed: toNumber(row.averageDaysFromLastActed) ?? 0,
    sourceFile: row.sourceFile || '',
    uploadedAt: row.uploadedAt ? toDate(row.uploadedAt) : new Date(),
    importedBy: userEmail || 'system'
  };
};

export const getMonitoringSummaries = async (_req, res, next) => {
  try {
    const rows = await getCachedMonitoringSummaries();
    return res.json({ data: rows });
  } catch (error) {
    return next(error);
  }
};

export const importMonitoringSummaries = async (req, res, next) => {
  try {
    const rows = Array.isArray(req.body.rows) ? req.body.rows : [];
    if (rows.length === 0) return res.status(400).json({ message: 'No monitoring summary rows provided.' });
    if (rows.length > MAX_SUMMARY_ROWS) return res.status(400).json({ message: `Monitoring import is limited to ${MAX_SUMMARY_ROWS.toLocaleString()} rows per upload.` });

    const validRows = rows
      .map((row) => toStoredSummary(row, req.user?.email))
      .filter((row) => row.summaryKey && row.employeeName);

    if (validRows.length === 0) return res.status(400).json({ message: 'No valid monitoring summary rows found.' });

    await IISMonitoringSummary.bulkWrite(
      validRows.map((row) => ({
        updateOne: {
          filter: { summaryKey: row.summaryKey },
          update: { $set: row },
          upsert: true
        }
      })),
      { ordered: false }
    );

    invalidateIisDataCache();
    const savedRows = await IISMonitoringSummary.find({ summaryKey: { $in: validRows.map((row) => row.summaryKey) } }).sort({ employeeName: 1 }).lean();
    return res.status(201).json({ imported: validRows.length, data: savedRows });
  } catch (error) {
    return next(error);
  }
};
