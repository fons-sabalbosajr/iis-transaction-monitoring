import { Router } from 'express';
import { getDashboardAnalytics, getDashboardData, getDashboardSetupStatus, getPublicDashboardData, logDashboardActivity, logPublicDashboardAction } from '../controllers/dashboardController.js';
import { protect } from '../middleware/authMiddleware.js';

const router = Router();

router.get('/public', getPublicDashboardData);
router.post('/public/log', logPublicDashboardAction);

router.use(protect);
router.post('/activity', logDashboardActivity);
router.get('/setup-status', getDashboardSetupStatus);
router.get('/data', getDashboardData);
router.get('/analytics', getDashboardAnalytics);

export default router;
