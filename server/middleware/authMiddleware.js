import { User } from '../models/User.js';
import { verifyAuthToken } from '../utils/tokenUtils.js';

export const protect = async (req, res, next) => {
  try {
    const token = req.cookies?.embr3_session;

    if (!token) {
      return res.status(401).json({ message: 'Authentication required.' });
    }

    const decoded = verifyAuthToken(token);
    const user = await User.findById(decoded.sub).select('_id name email role accessPolicy preferences emailVerified approvalStatus lastLoginAt createdAt');

    if (!user) {
      return res.status(401).json({ message: 'Session is no longer valid.' });
    }

    // Session cookies live for seven days, so an account revoked after sign-in
    // kept working until its cookie expired. Re-check the approval state on
    // every request instead of trusting the state it had when issued.
    if ((user.approvalStatus || 'approved') !== 'approved') {
      res.clearCookie('embr3_session', { path: '/' });
      return res.status(403).json({ message: 'This account is no longer approved for access.' });
    }

    req.user = user;
    return next();
  } catch (error) {
    return res.status(401).json({ message: 'Session is invalid or expired.' });
  }
};

export const optionalProtect = async (req, _res, next) => {
  try {
    const token = req.cookies?.embr3_session;

    if (!token) {
      return next();
    }

    const decoded = verifyAuthToken(token);
    const user = await User.findById(decoded.sub).select('_id name email role accessPolicy preferences emailVerified approvalStatus lastLoginAt createdAt');

    if (user && (user.approvalStatus || 'approved') === 'approved') {
      req.user = user;
    }

    return next();
  } catch (_error) {
    return next();
  }
};

export const requireAdmin = (req, res, next) => {
  if (!['admin', 'developer'].includes(req.user?.role)) {
    return res.status(403).json({ message: 'Admin access required.' });
  }
  return next();
};
