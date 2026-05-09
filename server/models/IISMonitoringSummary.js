import mongoose from 'mongoose';

const pendingHistorySchema = new mongoose.Schema(
  {
    date: Date,
    label: String,
    count: Number
  },
  { _id: false }
);

const iisMonitoringSummarySchema = new mongoose.Schema(
  {
    summaryKey: { type: String, required: true, unique: true, index: true },
    embId: String,
    employeeName: { type: String, required: true, index: true },
    employeeType: { type: String, index: true },
    division: { type: String, index: true },
    section: { type: String, index: true },
    pendingHistory: [pendingHistorySchema],
    latestPendingDate: Date,
    latestPendingLabel: String,
    latestPendingCount: Number,
    averageDaysFromLastActed: Number,
    sourceFile: String,
    uploadedAt: Date,
    importedBy: String
  },
  { timestamps: true, collection: 'iis-monitoring-summary' }
);

iisMonitoringSummarySchema.index({ division: 1, section: 1 });
iisMonitoringSummarySchema.index({ latestPendingDate: -1 });

export default mongoose.model('IISMonitoringSummary', iisMonitoringSummarySchema);