import mongoose from 'mongoose';
import { Log } from '../models/Log.js';
import { User } from '../models/User.js';
import IISPersonnel from '../models/IISPersonnel.js';
import IISTransaction from '../models/IISTransaction.js';
import SystemConfig from '../models/SystemConfig.js';
import { sendAccountApprovedEmail, sendAccountRejectedEmail } from '../services/emailService.js';
import { getIisLinkStatus } from '../services/iisLinkService.js';
import { probeIisTransactionListingBrowser } from '../services/iisPlaywrightService.js';

const BACKUP_COLLECTIONS = {
  users: {
    label: 'users',
    load: () => User.find().select('-passwordHash -resetPasswordTokenHash -emailVerificationCode -emailVerificationExpires -__v').lean()
  },
  logs: {
    label: 'logs',
    load: (limit) => Log.find().sort({ createdAt: -1 }).limit(limit).lean()
  },
  iisPersonnel: {
    label: 'iisPersonnel',
    load: () => IISPersonnel.find().lean()
  },
  iisTransactions: {
    label: 'iisData',
    load: () => IISTransaction.find().lean()
  },
  systemConfigs: {
    label: 'systemConfigs',
    load: () => SystemConfig.find().lean()
  }
};

// GET /api/admin/users
export const getUsers = async (req, res, next) => {
  try {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 20));
    const skip = (page - 1) * limit;
    const search = req.query.search?.trim();

    const filter = search
      ? { $or: [{ name: { $regex: search, $options: 'i' } }, { email: { $regex: search, $options: 'i' } }] }
      : {};

    const [users, total] = await Promise.all([
      User.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).select('-__v'),
      User.countDocuments(filter)
    ]);

    return res.json({ users, total, page, limit });
  } catch (error) {
    return next(error);
  }
};

// PATCH /api/admin/users/:id
export const updateUser = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ message: 'Invalid user ID.' });
    }

    const allowed = ['role', 'name', 'emailVerified', 'accessPolicy', 'approvalStatus'];
    const updates = Object.fromEntries(
      Object.entries(req.body).filter(([key]) => allowed.includes(key))
    );

    if (updates.accessPolicy !== undefined && (!updates.accessPolicy || typeof updates.accessPolicy !== 'object' || Array.isArray(updates.accessPolicy))) {
      return res.status(400).json({ message: 'Invalid access policy.' });
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ message: 'No valid fields to update.' });
    }

    const previous = await User.findById(id).select('approvalStatus').lean();
    const user = await User.findByIdAndUpdate(id, updates, { new: true, runValidators: true });
    if (!user) {
      return res.status(404).json({ message: 'User not found.' });
    }

    // Rejection was previously silent — the requester waited indefinitely for an
    // email that was never written.
    if (updates.approvalStatus === 'rejected' && previous?.approvalStatus !== 'rejected') {
      sendAccountRejectedEmail({ to: user.email, name: user.name, reason: req.body.reason || '' });
    }
    if (updates.approvalStatus === 'approved' && previous?.approvalStatus !== 'approved') {
      sendAccountApprovedEmail({ to: user.email, name: user.name, approvedBy: req.user.email });
    }

    Log.create({
      level: 'info',
      action: 'admin.user.update',
      actor: req.user.email,
      details: `Updated user ${user.email}: ${JSON.stringify(updates)}`,
      ip: req.ip
    }).catch(() => {});

    return res.json({ user });
  } catch (error) {
    return next(error);
  }
};

// PATCH /api/admin/users/:id/approve
export const approveUser = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ message: 'Invalid user ID.' });
    }

    const user = await User.findByIdAndUpdate(
      id,
      {
        approvalStatus: 'approved',
        emailVerified: true,
        approvedAt: new Date(),
        approvedBy: req.user.email,
        emailVerificationCode: undefined,
        emailVerificationExpires: undefined
      },
      { new: true, runValidators: true }
    );

    if (!user) {
      return res.status(404).json({ message: 'User not found.' });
    }

    Log.create({
      level: 'info',
      action: 'admin.user.approve',
      actor: req.user.email,
      details: `Approved user ${user.email}`,
      ip: req.ip
    }).catch(() => {});

    sendAccountApprovedEmail({ to: user.email, name: user.name, approvedBy: req.user.email });

    return res.json({ user, message: 'User approved and notified.' });
  } catch (error) {
    return next(error);
  }
};

// DELETE /api/admin/users/:id
export const deleteUser = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ message: 'Invalid user ID.' });
    }

    if (id === req.user._id.toString()) {
      return res.status(400).json({ message: 'You cannot delete your own account.' });
    }

    const user = await User.findByIdAndDelete(id);
    if (!user) {
      return res.status(404).json({ message: 'User not found.' });
    }

    Log.create({
      level: 'warn',
      action: 'admin.user.delete',
      actor: req.user.email,
      details: `Deleted user ${user.email}`,
      ip: req.ip
    }).catch(() => {});

    return res.json({ message: 'User deleted successfully.' });
  } catch (error) {
    return next(error);
  }
};

// GET /api/admin/logs
export const getLogs = async (req, res, next) => {
  try {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(200, Math.max(1, parseInt(req.query.limit) || 50));
    const skip = (page - 1) * limit;
    const level = req.query.level;
    const action = req.query.action;

    const filter = {};
    if (level && ['info', 'warn', 'error'].includes(level)) filter.level = level;
    if (action) filter.action = { $regex: action, $options: 'i' };

    const [logs, total] = await Promise.all([
      Log.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
      Log.countDocuments(filter)
    ]);

    return res.json({ logs, total, page, limit });
  } catch (error) {
    return next(error);
  }
};

// GET /api/admin/log-notifications
export const getLogNotifications = async (_req, res, next) => {
  try {
    const logs = await Log.find({}).sort({ createdAt: -1 }).limit(8).lean();
    return res.json({ logs });
  } catch (error) {
    return next(error);
  }
};

// POST /api/admin/logs
export const createLog = async (req, res, next) => {
  try {
    const { level = 'info', action, actor, details, meta } = req.body;
    if (!action?.trim()) return res.status(400).json({ message: 'Action is required.' });
    const log = await Log.create({
      level: ['info', 'warn', 'error'].includes(level) ? level : 'info',
      action: action.trim(),
      actor: actor?.trim() || req.user.email,
      details: details?.trim() || '',
      ip: req.ip,
      meta
    });
    return res.status(201).json({ log });
  } catch (error) {
    return next(error);
  }
};

// PATCH /api/admin/logs/:id
export const updateLog = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) return res.status(400).json({ message: 'Invalid log ID.' });
    const allowed = ['level', 'action', 'actor', 'details', 'meta'];
    const updates = Object.fromEntries(Object.entries(req.body).filter(([key]) => allowed.includes(key)));
    if (updates.level && !['info', 'warn', 'error'].includes(updates.level)) delete updates.level;
    if (updates.action !== undefined && !updates.action?.trim()) return res.status(400).json({ message: 'Action is required.' });
    const log = await Log.findByIdAndUpdate(id, updates, { new: true, runValidators: true });
    if (!log) return res.status(404).json({ message: 'Log not found.' });
    return res.json({ log });
  } catch (error) {
    return next(error);
  }
};

// DELETE /api/admin/logs/:id
export const deleteLog = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) return res.status(400).json({ message: 'Invalid log ID.' });
    const log = await Log.findByIdAndDelete(id);
    if (!log) return res.status(404).json({ message: 'Log not found.' });
    return res.json({ message: 'Log deleted successfully.' });
  } catch (error) {
    return next(error);
  }
};

// GET /api/admin/db-status
export const getDbStatus = async (req, res, next) => {
  try {
    const state = mongoose.connection.readyState;
    const stats = await mongoose.connection.db.stats();
    const [userCount, logCount] = await Promise.all([
      User.countDocuments(),
      Log.countDocuments()
    ]);

    return res.json({
      state,
      dbName: mongoose.connection.name,
      stats: {
        collections: stats.collections,
        objects:     stats.objects,
        dataSize:    stats.dataSize,
        storageSize: stats.storageSize,
        indexSize:   stats.indexSize
      },
      counts: { users: userCount, logs: logCount }
    });
  } catch (error) {
    return next(error);
  }
};

// GET /api/admin/app-status
export const getAppStatus = async (_req, res) => {
  const uptimeSeconds = process.uptime();
  const mem = process.memoryUsage();

  return res.json({
    status: 'ok',
    uptimeSeconds,
    nodeVersion: process.version,
    platform: process.platform,
    environment: process.env.NODE_ENV || 'development',
    memoryMB: {
      rss:       mem.rss       / 1024 / 1024,
      heapTotal: mem.heapTotal / 1024 / 1024,
      heapUsed:  mem.heapUsed  / 1024 / 1024,
      external:  mem.external  / 1024 / 1024
    },
    pid: process.pid,
    timestamp: new Date().toISOString()
  });
};

// GET /api/admin/iis-link/status
export const getIisLinkConfigStatus = async (_req, res) => {
  return res.json(getIisLinkStatus());
};

// POST /api/admin/iis-link/probe
export const probeIisLinkTransactions = async (req, res, next) => {
  try {
    const limit = Math.min(100, Math.max(1, Number(req.body?.limit || 25)));
    const result = await probeIisTransactionListingBrowser({
      limit,
      challengeId: req.body?.challengeId || '',
      otp: req.body?.otp || '',
      sessionId: req.body?.sessionId || ''
    });
    return res.status(result.ok ? 200 : 502).json(result);
  } catch (error) {
    return next(error);
  }
};

// GET /api/admin/backup?format=json|csv
export const backupData = async (req, res, next) => {
  try {
    const format = req.query.format === 'csv' ? 'csv' : 'json';
    const requested = String(req.query.collections || '').split(',').map((item) => item.trim()).filter(Boolean);
    const selected = requested.length > 0 ? requested.filter((key) => BACKUP_COLLECTIONS[key]) : Object.keys(BACKUP_COLLECTIONS);
    const logLimit = Math.min(20000, Math.max(100, parseInt(req.query.logLimit) || 5000));
    const entries = await Promise.all(selected.map(async (key) => [BACKUP_COLLECTIONS[key].label, await BACKUP_COLLECTIONS[key].load(logLimit)]));

    const payload = {
      exportedAt: new Date().toISOString(),
      database: mongoose.connection.name,
      options: { format, collections: selected, logLimit },
      collections: Object.fromEntries(entries)
    };

    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    if (format === 'json') {
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Content-Disposition', `attachment; filename="embr3-backup-${stamp}.json"`);
      return res.send(JSON.stringify(payload, null, 2));
    }

    const flatten = (value, prefix = '') => Object.entries(value || {}).reduce((acc, [key, raw]) => {
      const name = prefix ? `${prefix}.${key}` : key;
      if (raw && typeof raw === 'object' && !Array.isArray(raw) && !(raw instanceof Date) && !raw._bsontype) {
        Object.assign(acc, flatten(raw, name));
      } else {
        acc[name] = raw instanceof Date ? raw.toISOString() : raw;
      }
      return acc;
    }, {});
    const rows = Object.entries(payload.collections).flatMap(([collection, docs]) =>
      docs.map((doc) => ({ collection, ...flatten(doc) }))
    );
    const headers = [...new Set(rows.flatMap((row) => Object.keys(row)))];
    const esc = (value) => `"${String(value ?? '').replace(/"/g, '""')}"`;
    const csv = [headers.join(','), ...rows.map((row) => headers.map((header) => esc(row[header])).join(','))].join('\n');

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="embr3-backup-${stamp}.csv"`);
    return res.send(csv);
  } catch (error) {
    return next(error);
  }
};

/* ── Access Policy ────────────────────────────────────────────── */
const ACCESS_POLICY_KEY = 'access_policy';

export const getAccessPolicy = async (req, res, next) => {
  try {
    const cfg = await SystemConfig.findOne({ key: ACCESS_POLICY_KEY });
    res.json({ policy: cfg?.value || {} });
  } catch (err) { next(err); }
};

export const saveAccessPolicy = async (req, res, next) => {
  try {
    const { policy } = req.body;
    if (!policy || typeof policy !== 'object') {
      return res.status(400).json({ message: 'Invalid policy object' });
    }
    await SystemConfig.findOneAndUpdate(
      { key: ACCESS_POLICY_KEY },
      { value: policy },
      { upsert: true, new: true }
    );
    res.json({ message: 'Access policy saved' });
  } catch (err) { next(err); }
};

/* ── Christmas decorations ────────────────────────────────────── */
// On/off switch for the sider snow, header parols and sign-in page decorations.
// They only show Dec 1 – Jan 6 (Asia/Manila); a missing value counts as on.
const HOLIDAY_DECOR_KEY = 'holiday_decor_enabled';

// Public (the sign-in page reads it before anyone logs in): only this one flag.
export const getHolidayDecor = async (req, res, next) => {
  try {
    const cfg = await SystemConfig.findOne({ key: HOLIDAY_DECOR_KEY }).lean();
    res.json({ enabled: cfg?.value !== false });
  } catch (err) { next(err); }
};

export const saveHolidayDecor = async (req, res, next) => {
  try {
    const { enabled } = req.body || {};
    if (typeof enabled !== 'boolean') {
      return res.status(400).json({ message: 'enabled must be true or false' });
    }
    await SystemConfig.findOneAndUpdate(
      { key: HOLIDAY_DECOR_KEY },
      { value: enabled },
      { upsert: true, new: true }
    );
    res.json({ enabled });
  } catch (err) { next(err); }
};
