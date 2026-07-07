import mongoose from 'mongoose';

const employeeMatchSchema = new mongoose.Schema(
  {
    _id: String,
    embId: String,
    name: String,
    employeeType: String,
    division: String,
    section: String,
    status: String
  },
  { _id: false }
);

const iisTransactionSchema = new mongoose.Schema(
  {
    transactionKey: { type: String, required: true, unique: true, index: true },
    transactionNo: { type: String, index: true },
    companyEmbId: String,
    companyName: String,
    subject: String,
    type: { type: String, index: true },
    status: { type: String, index: true },
    senderName: { type: String, index: true },
    receiverName: { type: String, index: true },
    senderEmployee: employeeMatchSchema,
    receiverEmployee: employeeMatchSchema,
    // Name-match confidence metadata (Objective E). status: matched | review | unmatched
    receiverMatchStatus: { type: String, index: true },
    receiverMatchConfidence: Number,
    senderMatchStatus: String,
    senderMatchConfidence: Number,
    dateStarted: String,
    workingDays: Number,
    dateLastActed: String,
    daysFromLastActed: Number,
    actionTaken: String,
    remarks: String,
    // Normalized day-level transaction date (YYYY-MM-DD) derived from
    // dateLastActed/dateStarted regardless of source format. Used for
    // date-based filtering, pagination and glitch detection.
    transactionDate: { type: String, index: true },
    sheetName: String,
    sourceFile: String,
    uploadedAt: Date,
    importedBy: String,
    // ── IIS Glitches resolution / audit trail (Objective F) ──────────
    glitchResolved: { type: Boolean, default: false, index: true },
    resolvedStatus: String,
    previousStatus: String,
    resolutionAction: String,
    resolutionJustification: String,
    resolvedBy: String,
    resolvedAt: Date
  },
  { timestamps: true, collection: 'iis-data' }
);

iisTransactionSchema.index({ receiverName: 1, dateLastActed: -1 });
iisTransactionSchema.index({ senderName: 1, dateLastActed: -1 });
iisTransactionSchema.index({ updatedAt: -1 });
iisTransactionSchema.index({ uploadedAt: -1 });
iisTransactionSchema.index({ uploadedAt: -1, updatedAt: -1 });
iisTransactionSchema.index({ transactionDate: -1 });
iisTransactionSchema.index({ receiverName: 1, transactionDate: -1 });
// Resolved IIS Transactions list (Developer Manager) — filter glitchResolved:true
// sorted by resolvedAt desc, served directly by this compound index.
iisTransactionSchema.index({ glitchResolved: 1, resolvedAt: -1 });
// Glitch candidate scan narrows on glitchResolved first; pairing it with the
// aging field speeds the aging/extreme-aging ordering used by IIS Glitches.
iisTransactionSchema.index({ glitchResolved: 1, daysFromLastActed: -1 });

export default mongoose.model('IISTransaction', iisTransactionSchema);