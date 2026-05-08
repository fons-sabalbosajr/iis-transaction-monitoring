import mongoose from 'mongoose';

const logSchema = new mongoose.Schema(
  {
    level: {
      type: String,
      enum: ['info', 'warn', 'error'],
      default: 'info',
      index: true
    },
    action: {
      type: String,
      required: true,
      index: true
    },
    actor: {
      type: String, // email or 'system'
      default: 'system'
    },
    details: String,
    ip: String,
    meta: {
      type: mongoose.Schema.Types.Mixed
    }
  },
  { timestamps: true }
);

// Auto-expire logs after 90 days
logSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 90 });

export const Log = mongoose.model('Log', logSchema);

export const logActivity = ({ level = 'info', action, actor = 'system', details, ip, meta } = {}) => {
  Log.create({ level, action, actor, details, ip, meta }).catch((err) => {
    console.error('Log write failed:', err.message);
  });
};
