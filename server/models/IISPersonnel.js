import mongoose from 'mongoose';

const iisPersonnelSchema = new mongoose.Schema(
  {
    embId:        { type: String, unique: true, sparse: true },
    name:         { type: String, required: true, trim: true },
    employeeType: { type: String, enum: ['COS', 'Regular'], required: true },
    division:     { type: String, required: true, trim: true },
    section:      { type: String, default: '', trim: true },
    // Active     — currently employed per HR-PMS.
    // Resigned   — HR records a separation (resignation, retirement, non-renewal).
    // Deactivated— no longer present in the HR-PMS export at all. The record was
    //              withdrawn or archived upstream, so we can no longer vouch for
    //              the person's status. Previously these silently stayed Active
    //              forever, because the sync only ever upserted what it found.
    status:       { type: String, enum: ['Active', 'Resigned', 'Deactivated'], default: 'Active', index: true },
    // Why and when, straight from HR-PMS — so the UI can explain a status rather
    // than just assert it.
    resignedAt:     { type: Date, default: null },
    resignedReason: { type: String, default: '' },
    // False once an HR sync completes without seeing this person.
    hrpmsPresent:   { type: Boolean, default: true },
    hrpmsMissingSince: { type: Date, default: null },
    hrpmsId:      { type: String, index: true, sparse: true },
    hrpmsData:    { type: mongoose.Schema.Types.Mixed, default: {} },
    hrpmsSyncedAt: Date
  },
  { timestamps: true }
);

// Auto-generate EMB ID before first save
iisPersonnelSchema.pre('save', async function () {
  if (this.embId) return;
  const last = await mongoose
    .model('IISPersonnel')
    .findOne({ embId: { $regex: /^EMBR3-IIS-\d+$/ } }, { embId: 1 })
    .sort({ createdAt: -1 });
  const lastNum = last?.embId ? parseInt(last.embId.split('-')[2], 10) : 0;
  this.embId = `EMBR3-IIS-${String(lastNum + 1).padStart(4, '0')}`;
});

export default mongoose.model('IISPersonnel', iisPersonnelSchema);
