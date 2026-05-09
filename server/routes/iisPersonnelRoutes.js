import { Router } from 'express';
import {
  createPersonnel,
  deletePersonnel,
  getDbConfig,
  getHrpmsEmployeeDetails,
  getHrpmsStatus,
  getPersonnel,
  importPersonnel,
  saveDbConfig,
  syncFromHRPMS,
  testConnection,
  testEnvHrpms,
  updatePersonnel
} from '../controllers/iisPersonnelController.js';
import { protect } from '../middleware/authMiddleware.js';

const router = Router();

const blockGuest = (req, res, next) => {
  if (req.user?.role === 'guest') return res.status(403).json({ message: 'Guest users cannot access IIS personnel records.' });
  return next();
};

router.use(protect);
router.use(blockGuest);

router.get('/',                  getPersonnel);
router.post('/',                 createPersonnel);
router.get('/:id/hrpms-details', getHrpmsEmployeeDetails);
router.patch('/:id',             updatePersonnel);
router.delete('/:id',            deletePersonnel);
router.post('/import',           importPersonnel);
router.get('/db-config',         getDbConfig);
router.post('/db-config',        saveDbConfig);
router.post('/test-connection',  testConnection);
router.post('/sync-hrpms',       syncFromHRPMS);
router.get('/hrpms-status',      getHrpmsStatus);
router.post('/test-env-hrpms',   testEnvHrpms);

export default router;
