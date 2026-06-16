import express, { Router } from 'express';
import {
 clearTransactions,
 createRawTransaction,
 deleteRawTransaction,
 downloadJsonSourceFile,
 exportJsonSourceData,
 getEmployeeProfile,
 getJsonSourceConnectionInfo,
 getJsonSourceFilePreview,
 getMonitoringSource,
 getRawTransactions,
 getReceiverGroups,
 getTransactionMonitoringSummary,
 getTransactions,
 importTransactions,
 matchReceiverToPersonnel,
 removeJsonSourceFile,
 uploadJsonSourceFiles,
 updateRawTransaction,
 updateMonitoringSource,
} from '../controllers/iisTransactionController.js';
import { protect } from '../middleware/authMiddleware.js';
import { requireExcelMonitoringSource } from '../services/monitoringSourceService.js';

const router = Router();

const ACCESS_RANK = { hidden: 0, view: 1, edit: 2, delete: 3 };
const ROLE_DEFAULT_ACCESS = { admin: 'delete', developer: 'delete', operator: 'edit', viewer: 'view' };

const getPolicyValue = (policy, key) => {
	if (!policy) return undefined;
	if (typeof policy.get === 'function') return policy.get(key);
	return policy[key];
};

const requireTransactionAccess = (minimumLevel) => (req, res, next) => {
	const roleDefault = ROLE_DEFAULT_ACCESS[req.user?.role] || 'view';
	const policyLevel = getPolicyValue(req.user?.accessPolicy, 'iis_transactions_upload');
	const effectiveLevel = policyLevel || roleDefault;
	if ((ACCESS_RANK[effectiveLevel] ?? 0) < ACCESS_RANK[minimumLevel]) {
		return res.status(403).json({ message: 'You do not have permission to upload IIS transaction data.' });
	}
	return next();
};

const blockGuestRawTransactions = (req, res, next) => {
	if (req.user?.role === 'guest') return res.status(403).json({ message: 'Guest users cannot access raw IIS transaction records.' });
	return next();
};

router.use(protect);

router.get('/source-config', getMonitoringSource);
router.put('/source-config', requireTransactionAccess('delete'), updateMonitoringSource);
router.get('/json-source-info', getJsonSourceConnectionInfo);
router.get('/json-source-files/:fileName/preview', requireTransactionAccess('view'), getJsonSourceFilePreview);
router.post('/json-source-files', requireTransactionAccess('delete'), express.json({ limit: '75mb' }), uploadJsonSourceFiles);
router.post('/json-source-export', requireTransactionAccess('view'), express.json({ limit: '2mb' }), exportJsonSourceData);
router.get('/json-source-files/:fileName/download', requireTransactionAccess('view'), downloadJsonSourceFile);
router.delete('/json-source-files/:fileName', requireTransactionAccess('delete'), removeJsonSourceFile);
router.get('/monitoring-summary', getTransactionMonitoringSummary);
router.get('/employee-profile', blockGuestRawTransactions, getEmployeeProfile);
router.get('/receiver-groups', getReceiverGroups);
router.get('/raw', blockGuestRawTransactions, requireTransactionAccess('view'), getRawTransactions);
router.post('/raw', requireTransactionAccess('edit'), createRawTransaction);
router.patch('/raw/:id', requireTransactionAccess('edit'), updateRawTransaction);
router.delete('/raw/:id', requireTransactionAccess('delete'), deleteRawTransaction);
router.patch('/receiver-match', requireTransactionAccess('edit'), matchReceiverToPersonnel);
router.get('/', blockGuestRawTransactions, getTransactions);
router.post('/import', requireTransactionAccess('edit'), requireExcelMonitoringSource, express.json({ limit: '75mb' }), importTransactions);
router.delete('/', requireTransactionAccess('delete'), clearTransactions);

export default router;