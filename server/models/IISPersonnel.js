import mongoose from 'mongoose';

const iisPersonnelSchema = new mongoose.Schema(
  {
    embId:        { type: String, unique: true, sparse: true },
    name:         { type: String, required: true, trim: true },
    employeeType: { type: String, enum: ['COS', 'Regular'], required: true },
    division:     { type: String, required: true, trim: true },
    section:      { type: String, default: '', trim: true },
    status:       { type: String, enum: ['Active', 'Resigned'], default: 'Active' },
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
