import { Router } from 'express';
import {
  clearRecords,
  deduplicateRecords,
  previewDeduplicateRecords,
  fetchAllPreview,
  getActiveSessions,
  getAutoSync,
  getLivePage,
  getNotifications,
  getRecordStats,
  getRecords,
  getSyncJobStatus,
  setAutoSync,
  startSync,
  stopSync,
} from '../controllers/iisTransactionRecordController.js';
import { protect, requireAdmin } from '../middleware/authMiddleware.js';

const router = Router();
router.use(protect, requireAdmin);

router.post('/sync',           startSync);
router.post('/sync/stop',      stopSync);
router.post('/fetch-all',      fetchAllPreview);
router.get('/sync/status',     getSyncJobStatus);
router.get('/notifications',   getNotifications);
router.get('/auto-sync',       getAutoSync);
router.post('/auto-sync',      setAutoSync);
router.get('/sessions',        getActiveSessions);
router.get('/live-page',       getLivePage);
router.get('/stats',           getRecordStats);
router.get('/',                getRecords);
router.delete('/',             clearRecords);
router.get('/deduplicate',     previewDeduplicateRecords);
router.post('/deduplicate',    deduplicateRecords);

export default router;
