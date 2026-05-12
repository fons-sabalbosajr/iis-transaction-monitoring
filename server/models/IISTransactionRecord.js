/**
 * IISTransactionRecord.js
 *
 * MongoDB-backed backup of live IIS DMS transaction records fetched via
 * the headless-browser scraper.  Each document represents one IIS transaction.
 * Upserts are keyed on `iisNo` — the unique transaction number from IIS.
 */

import mongoose from 'mongoose';

const iisTransactionRecordSchema = new mongoose.Schema(
  {
    // Primary key from IIS (e.g. "IIS-2024-00001")
    iisNo: { type: String, required: true, unique: true, index: true },

    // Core transaction fields (column order matches IIS DMS table)
    companyDetails:      { type: String, default: '' },
    transactionDetails:  { type: String, default: '' },
    sender:              { type: String, default: '', index: true },
    receiver:            { type: String, default: '', index: true },
    startDate:           { type: String, default: '' },
    startDateIso:        { type: Date, index: true },
    workingDaysProcessed: { type: String, default: '' },
    dateLastActed:       { type: String, default: '', index: true },
    daysFromLastActed:   { type: String, default: '' },
    action:              { type: String, default: '' },
    remarks:             { type: String, default: '' },

    // Raw column array kept for schema-change resilience (index 0..10)
    rawColumns: { type: [String], default: [] },

    // Sync bookkeeping
    firstSeenAt:  { type: Date, default: Date.now },
    lastSyncedAt: { type: Date, default: Date.now, index: true },
    syncBatchId:  { type: String, index: true },
  },
  {
    timestamps: true,
    collection: 'iis-transaction-records'
  }
);

// Compound indexes for common query patterns
iisTransactionRecordSchema.index({ receiver: 1, dateLastActed: -1 });
iisTransactionRecordSchema.index({ sender: 1, dateLastActed: -1 });
iisTransactionRecordSchema.index({ syncBatchId: 1, iisNo: 1 });

export default mongoose.model('IISTransactionRecord', iisTransactionRecordSchema);
