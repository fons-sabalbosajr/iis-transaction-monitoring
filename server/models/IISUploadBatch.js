/**
 * IISUploadBatch.js
 *
 * MongoDB-backed manifest of each uploaded IIS transaction Excel file. While the
 * extracted rows themselves are backed up per-record in the `iis-data`
 * collection (IISTransaction, deduped by transactionKey), this collection stores
 * the FILE-LEVEL backup/metadata for every upload event:
 *   - uploaded Excel file metadata (name, source files)
 *   - uploaded date (first/last chunk timestamps + day key)
 *   - total extracted transaction count (client-declared parsed rows)
 *   - insert/update accounting for the upload
 *
 * One document per upload session (a single Excel file uploaded in chunks maps
 * to one manifest via `batchKey`). Re-uploading the same file is a new upload
 * event (new session) — the extracted ROWS are never duplicated because
 * IISTransaction upserts by transactionKey, so this manifest simply records the
 * audit trail of each upload.
 */

import mongoose from 'mongoose';

const iisUploadBatchSchema = new mongoose.Schema(
  {
    // Stable dedup key: the upload session id when provided, otherwise
    // "<uploadDateKey>:<fileName>". Guarantees chunks of one upload collapse
    // into a single manifest instead of one document per chunk.
    batchKey: { type: String, required: true, unique: true, index: true },

    uploadSessionId: { type: String, index: true },
    uploadDateKey: { type: String, index: true }, // YYYY-MM-DD (upload date)

    // Uploaded Excel file metadata
    fileName: { type: String, default: '' },
    sourceFiles: { type: [String], default: [] },

    // Extracted transaction counts
    totalRows: { type: Number, default: 0 }, // client-declared extracted count (x-upload-total-rows)
    parsedRows: { type: Number, default: 0 }, // rows actually received across chunks
    insertedCount: { type: Number, default: 0 },
    updatedCount: { type: Number, default: 0 },
    // matchedCount from the bulk upsert. `updatedCount` is modifiedCount, which
    // excludes a row re-uploaded with identical values — so inserted+updated can
    // undercount the transactions an upload actually covered. Recorded so the
    // per-upload-date total can be exact going forward.
    matchedCount: { type: Number, default: 0 },
    chunkCount: { type: Number, default: 0 },

    // Per-upload breakdown, captured when the final chunk lands.
    //
    // This is the ONLY way a historical breakdown survives: `uploadedAt` on the
    // rows is re-stamped when a transaction reappears in a later upload, so the
    // collection cannot be re-queried for a past upload date. Uploads made before
    // this was added have no snapshot, and their breakdown is genuinely
    // unrecoverable rather than merely missing.
    sectionCounts: { type: mongoose.Schema.Types.Mixed, default: undefined },
    divisionCounts: { type: mongoose.Schema.Types.Mixed, default: undefined },

    importedBy: { type: String, default: 'system' },
    firstUploadedAt: { type: Date },
    lastUploadedAt: { type: Date, index: true },
  },
  { timestamps: true, collection: 'iis-upload-batches' }
);

iisUploadBatchSchema.index({ lastUploadedAt: -1 });
iisUploadBatchSchema.index({ uploadDateKey: -1 });

export default mongoose.model('IISUploadBatch', iisUploadBatchSchema);
