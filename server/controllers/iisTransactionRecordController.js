/**
 * iisTransactionRecordController.js
 *
 * Handles backup sync of live IIS DMS transactions to MongoDB and
 * querying the backed-up records.
 */

import {
  cancelSync,
  configureAutoSync,
  fetchAllIisRows,
  fetchIisOnePage,
  getAutoSyncConfig,
  getIisTransactionRecordStats,
  getSyncNotifications,
  getSyncStatus,
  listStoredSessions,
  queryIisTransactionRecords,
  syncIisTransactionsToMongo,
} from '../services/iisPlaywrightService.js';
import IISTransactionRecord from '../models/IISTransactionRecord.js';

// POST /api/admin/iis-records/sync
export const startSync = async (req, res) => {
  const { sessionId, mode = 'incremental' } = req.body;
  if (!sessionId) return res.status(400).json({ message: 'sessionId is required.' });
  const result = await syncIisTransactionsToMongo({ sessionId, mode });
  return res.status(result.ok ? 202 : 409).json(result);
};

// GET /api/admin/iis-records/sync/status
export const getSyncJobStatus = (_req, res) => {
  const job = getSyncStatus();
  return res.json(job); // returns null JSON when no sync has been started
};

// POST /api/admin/iis-records/fetch-all
export const fetchAllPreview = async (req, res) => {
  const { sessionId } = req.body;
  if (!sessionId) return res.status(400).json({ message: 'sessionId is required.' });
  const result = await fetchAllIisRows({ sessionId });
  return res.json(result);
};

// GET /api/admin/iis-records/live-page
export const getLivePage = async (req, res) => {
  const { sessionId, start, pageSize } = req.query;
  if (!sessionId) return res.status(400).json({ message: 'sessionId is required.' });
  const result = await fetchIisOnePage({
    sessionId,
    start: parseInt(start, 10) || 0,
    pageSize: Math.min(500, Math.max(1, parseInt(pageSize, 10) || 50)),
  });
  return res.json(result);
};

// POST /api/admin/iis-records/sync/stop
export const stopSync = (_req, res) => {
  const result = cancelSync();
  return res.json(result);
};

// GET /api/admin/iis-records/sessions
export const getActiveSessions = (_req, res) => {
  return res.json(listStoredSessions());
};

// GET /api/admin/iis-records
export const getRecords = async (req, res) => {
  const isExport = req.query.export === 'true';
  const page     = Math.max(1, parseInt(req.query.page, 10) || 1);
  // pageSize=0 means "no limit" (export all)
  const pageSize = isExport
    ? 0
    : Math.min(200, Math.max(1, parseInt(req.query.pageSize, 10) || 25));
  const search   = String(req.query.search || '').trim().slice(0, 200);
  const sortField = String(req.query.sortField || 'iisNo');
  const sortOrder = req.query.sortOrder === 'descend' ? 'descend' : 'ascend';

  const allowedSortFields = new Set([
    'iisNo', 'companyDetails', 'transactionDetails', 'sender', 'receiver',
    'startDate', 'dateLastActed', 'daysFromLastActed', 'action', 'lastSyncedAt',
  ]);
  const safeSort = allowedSortFields.has(sortField) ? sortField : 'iisNo';

  const data = await queryIisTransactionRecords({ page, pageSize, search, sortField: safeSort, sortOrder });
  return res.json(data);
};

// GET /api/admin/iis-records/stats
export const getRecordStats = async (_req, res) => {
  return res.json(await getIisTransactionRecordStats());
};

// DELETE /api/admin/iis-records
export const clearRecords = async (_req, res) => {
  const result = await IISTransactionRecord.deleteMany({});
  return res.json({ deleted: result.deletedCount });
};

// POST /api/admin/iis-records/deduplicate
export const previewDeduplicateRecords = async (_req, res) => {
  const groups = await IISTransactionRecord.aggregate([
    {
      $group: {
        _id: {
          companyDetails:     '$companyDetails',
          transactionDetails: '$transactionDetails',
          sender:             '$sender',
          receiver:           '$receiver',
          startDate:          '$startDate',
        },
        docs: {
          $push: { _id: '$_id', iisNo: '$iisNo', lastSyncedAt: '$lastSyncedAt', receiver: '$receiver' },
        },
      },
    },
    { $match: { $expr: { $gt: [{ $size: '$docs' }, 1] } } },
    { $sort: { 'docs': -1 } },
  ]);

  const totalDuplicates = groups.reduce((sum, g) => sum + g.docs.length - 1, 0);
  const samples = groups.slice(0, 10).map((g) => ({
    receiver: g._id.receiver || '',
    companyDetails: g._id.companyDetails || '',
    transactionDetails: g._id.transactionDetails || '',
    startDate: g._id.startDate || '',
    duplicateCount: g.docs.length - 1,
    totalInGroup: g.docs.length,
  }));
  return res.json({ groups: groups.length, totalDuplicates, samples });
};

// POST /api/admin/iis-records/deduplicate
export const deduplicateRecords = async (_req, res) => {
  // Step 1: find semantic duplicates — same content fields, potentially different iisNo.
  // Group by the logical unique tuple: sender + receiver + startDate + companyDetails + transactionDetails.
  const groups = await IISTransactionRecord.aggregate([
    {
      $group: {
        _id: {
          companyDetails:     '$companyDetails',
          transactionDetails: '$transactionDetails',
          sender:             '$sender',
          receiver:           '$receiver',
          startDate:          '$startDate',
        },
        docs: {
          $push: { _id: '$_id', iisNo: '$iisNo', lastSyncedAt: '$lastSyncedAt' },
        },
      },
    },
    { $match: { $expr: { $gt: [{ $size: '$docs' }, 1] } } },
  ]);

  if (groups.length === 0) return res.json({ removed: 0 });

  // For each duplicate group, keep the doc with the most recent lastSyncedAt
  // and collect the _ids of everything else for deletion.
  const toDelete = [];
  for (const group of groups) {
    const sorted = group.docs.slice().sort(
      (a, b) => new Date(b.lastSyncedAt || 0) - new Date(a.lastSyncedAt || 0),
    );
    // sorted[0] is the keeper; the rest are duplicates
    for (let i = 1; i < sorted.length; i++) {
      toDelete.push(sorted[i]._id);
    }
  }

  if (toDelete.length === 0) return res.json({ removed: 0 });

  const result = await IISTransactionRecord.deleteMany({ _id: { $in: toDelete } });
  return res.json({ removed: result.deletedCount });
};

// GET /api/admin/iis-records/notifications
export const getNotifications = (req, res) => {
  const since = req.query.since || null;
  return res.json(getSyncNotifications(since));
};

// GET  /api/admin/iis-records/auto-sync
export const getAutoSync = (_req, res) => res.json(getAutoSyncConfig());

// POST /api/admin/iis-records/auto-sync
export const setAutoSync = (req, res) => {
  const { enabled, intervalMs } = req.body;
  const config = configureAutoSync({ enabled, intervalMs });
  return res.json(config);
};
