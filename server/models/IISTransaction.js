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
    dateStarted: String,
    workingDays: Number,
    dateLastActed: String,
    daysFromLastActed: Number,
    actionTaken: String,
    remarks: String,
    sheetName: String,
    sourceFile: String,
    uploadedAt: Date,
    importedBy: String
  },
  { timestamps: true, collection: 'iis-data' }
);

iisTransactionSchema.index({ receiverName: 1, dateLastActed: -1 });
iisTransactionSchema.index({ receiverName: 1, uploadedAt: -1 });
iisTransactionSchema.index({ dateLastActed: -1 });
iisTransactionSchema.index({ dateStarted: -1 });
iisTransactionSchema.index({ dateLastActed: -1, uploadedAt: -1 });
iisTransactionSchema.index({ sourceFile: 1, uploadedAt: -1 });
iisTransactionSchema.index({ 'receiverEmployee._id': 1, uploadedAt: -1 });
iisTransactionSchema.index({ 'receiverEmployee.embId': 1, uploadedAt: -1 });
iisTransactionSchema.index({ 'receiverEmployee.name': 1, uploadedAt: -1 });
iisTransactionSchema.index({ senderName: 1, dateLastActed: -1 });
iisTransactionSchema.index({ updatedAt: -1 });
iisTransactionSchema.index({ uploadedAt: -1 });
iisTransactionSchema.index({ uploadedAt: -1, updatedAt: -1 });
iisTransactionSchema.index({ type: 1, status: 1, uploadedAt: -1 });
iisTransactionSchema.index({ uploadedAt: -1, 'receiverEmployee.section': 1 });
iisTransactionSchema.index({ uploadedAt: -1, type: 1, 'receiverEmployee.section': 1 });

export default mongoose.model('IISTransaction', iisTransactionSchema);
