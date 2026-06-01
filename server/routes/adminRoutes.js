import { Router } from 'express';
import { approveUser, backupData, createLog, deleteLog, deleteUser, getAccessPolicy, getAppStatus, getDbStatus, getIisLinkConfigStatus, getLogNotifications, getLogs, getUsers, probeIisLinkTransactions, saveAccessPolicy, updateLog, updateUser } from '../controllers/adminController.js';
import { protect, requireAdmin } from '../middleware/authMiddleware.js';

const router = Router();

router.use(protect);
router.get('/log-notifications', getLogNotifications);

// All remaining admin routes require authentication + admin role
router.use(requireAdmin);

router.get('/users', getUsers);
router.patch('/users/:id', updateUser);
router.patch('/users/:id/approve', approveUser);
router.delete('/users/:id', deleteUser);
router.get('/logs', getLogs);
router.post('/logs', createLog);
router.patch('/logs/:id', updateLog);
router.delete('/logs/:id', deleteLog);
router.get('/db-status', getDbStatus);
router.get('/app-status', getAppStatus);
router.get('/iis-link/status', getIisLinkConfigStatus);
router.post('/iis-link/probe', probeIisLinkTransactions);
router.get('/backup', backupData);
router.get('/access-policy', getAccessPolicy);
router.put('/access-policy', saveAccessPolicy);

export default router;
