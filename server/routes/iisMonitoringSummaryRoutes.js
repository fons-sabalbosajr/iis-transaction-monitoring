import express, { Router } from 'express';
import { getMonitoringSummaries, importMonitoringSummaries } from '../controllers/iisMonitoringSummaryController.js';
import { protect } from '../middleware/authMiddleware.js';
import { requireExcelMonitoringSource } from '../services/monitoringSourceService.js';

const router = Router();

const ACCESS_RANK = { hidden: 0, view: 1, edit: 2, delete: 3 };
const ROLE_DEFAULT_ACCESS = { admin: 'delete', developer: 'delete', operator: 'edit', viewer: 'view', guest: 'view' };

const getPolicyValue = (policy, key) => {
	if (!policy) return undefined;
	if (typeof policy.get === 'function') return policy.get(key);
	return policy[key];
};

const requireMonitoringEdit = (req, res, next) => {
	const roleDefault = ROLE_DEFAULT_ACCESS[req.user?.role] || 'view';
	const policyLevel = getPolicyValue(req.user?.accessPolicy, 'page_table_manager');
	const effectiveLevel = policyLevel || roleDefault;
	if ((ACCESS_RANK[effectiveLevel] ?? 0) < ACCESS_RANK.edit) {
		return res.status(403).json({ message: 'You do not have permission to import IIS monitoring summaries.' });
	}
	return next();
};

router.use(protect);

router.get('/', getMonitoringSummaries);
router.post('/import', requireMonitoringEdit, requireExcelMonitoringSource, express.json({ limit: '25mb' }), importMonitoringSummaries);

export default router;