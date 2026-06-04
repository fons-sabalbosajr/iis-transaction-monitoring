import { User } from '../models/User.js';
import { verifyAuthToken } from '../utils/tokenUtils.js';

export const protect = async (req, res, next) => {
  try {
    const token = req.cookies?.embr3_session;

    if (!token) {
      return res.status(401).json({ message: 'Authentication required.' });
    }

    const decoded = verifyAuthToken(token);
    const user = await User.findById(decoded.sub).select('_id name email role accessPolicy preferences emailVerified lastLoginAt createdAt');

    if (!user) {
      return res.status(401).json({ message: 'Session is no longer valid.' });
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
    const user = await User.findById(decoded.sub).select('_id name email role accessPolicy preferences emailVerified lastLoginAt createdAt');

    if (user) {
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
