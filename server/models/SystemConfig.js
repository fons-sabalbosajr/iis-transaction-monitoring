import mongoose from 'mongoose';

/** Generic key-value store for system-level settings */
const systemConfigSchema = new mongoose.Schema(
  {
    key:   { type: String, unique: true, required: true },
    value: { type: mongoose.Schema.Types.Mixed }
  },
  { timestamps: true }
);

export default mongoose.model('SystemConfig', systemConfigSchema);
