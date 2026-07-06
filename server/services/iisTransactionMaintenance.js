import IISTransaction from '../models/IISTransaction.js';
import { parseIisDateTime, toDateKey } from '../utils/iisTransactionAnalytics.js';

const MISSING_DATE_FILTER = { $or: [{ transactionDate: { $exists: false } }, { transactionDate: null }] };

const resolveDateKey = (row) => {
  const time = parseIisDateTime(row.dateLastActed) || parseIisDateTime(row.dateStarted);
  return time ? toDateKey(time) : '';
};

/**
 * Idempotent backfill that populates the normalized `transactionDate` field for
 * legacy rows imported before the field existed. Runs in batches so it never
 * loads the whole collection into memory. Safe to call on every startup — once
 * everything is populated the initial count returns 0 and it exits immediately.
 */
export const backfillTransactionDates = async ({ batchSize = 2000 } = {}) => {
  try {
    const pending = await IISTransaction.countDocuments(MISSING_DATE_FILTER).maxTimeMS(20000);
    if (!pending) return { scanned: 0, updated: 0 };

    let updated = 0;
    let scanned = 0;
    // eslint-disable-next-line no-constant-condition
    while (true) {
      const batch = await IISTransaction.find(MISSING_DATE_FILTER)
        .select('_id dateLastActed dateStarted')
        .limit(batchSize)
        .lean()
        .maxTimeMS(30000);
      if (batch.length === 0) break;
      scanned += batch.length;

      const ops = batch.map((row) => ({
        updateOne: {
          filter: { _id: row._id },
          update: { $set: { transactionDate: resolveDateKey(row) } },
        },
      }));
      const result = await IISTransaction.bulkWrite(ops, { ordered: false });
      updated += result.modifiedCount || 0;
      // Rows that resolve to '' still get written so they are not re-scanned forever.
      if (batch.length < batchSize) break;
    }

    console.log(`[iis-maintenance] Backfilled transactionDate for ${updated}/${scanned} legacy rows.`);
    return { scanned, updated };
  } catch (error) {
    console.error('[iis-maintenance] transactionDate backfill failed:', error.message);
    return { scanned: 0, updated: 0, error: error.message };
  }
};
