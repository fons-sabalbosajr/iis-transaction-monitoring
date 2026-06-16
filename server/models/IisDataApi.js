import mongoose from 'mongoose';

const iisDataApiSchema = new mongoose.Schema(
  {
    sourceKey: { type: String, required: true, unique: true, index: true },
    sourceType: { type: String, default: 'json', index: true },
    rawId: String,
    userToken: String,
    employeeName: { type: String, required: true, index: true },
    region: { type: String, index: true },
    summaryDate: { type: Date, required: true, index: true },
    pendingFromPrevious: Number,
    incoming: Number,
    received: Number,
    processed: Number,
    pending: Number,
    sourceFile: String,
    rawCreatedAt: Date,
    backupSignature: { type: String, index: true },
    syncedAt: { type: Date, default: Date.now, index: true },
  },
  { timestamps: true, collection: 'iis_data_api' }
);

iisDataApiSchema.index({ employeeName: 1, summaryDate: -1 });
iisDataApiSchema.index({ region: 1, summaryDate: -1 });

export default mongoose.model('IisDataApi', iisDataApiSchema);