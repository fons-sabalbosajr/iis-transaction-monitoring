// The canonical "Total IIS Transactions per upload date" series.
//
// WHY THIS EXISTS
// ───────────────
// The dashboard's total card used to compare two different measures:
//   • current  = live rows in `iis-data` carrying the newest upload timestamp
//   • previous = the client-declared PARSED row count from the upload manifest
// and the section breakdown used a third basis again (the weekly transaction-date
// window). Three numbers for one week that could never reconcile: 1,999 / 2,793 /
// 1,987 for the 2026-09-03 upload.
//
// THE MEASURE
// ───────────
// One definition is used for every date: the number of DISTINCT IIS transactions
// an upload actually landed, taken from the manifest as
// `Σ(insertedCount + updatedCount)` across that date's upload sessions. That is
// the count of transaction keys the upsert touched, so it counts transactions
// rather than spreadsheet rows — 2,000 parsed rows containing one repeated key is
// 1,999 transactions. Verified against the live collection: for the newest upload
// date the two agree exactly.
//
// WHY NOT READ IT FROM `iis-data`
// ───────────────────────────────
// `uploadedAt` is RE-STAMPED whenever a transaction reappears in a later upload,
// so the collection only tells the truth about the most recent date. Aug 27
// landed 2,792 transactions but just 1,438 rows still carry its date; Aug 3
// landed 3,089 and retains 616. Historical per-date counts are therefore only
// recoverable from the manifests (and, for uploads predating them, the import
// logs) — never from the rows themselves.
//
// CONSEQUENCE FOR BREAKDOWNS
// ──────────────────────────
// The same re-stamping means a per-section/division breakdown for a PAST upload
// date cannot be reconstructed: those rows have moved to later dates. The newest
// date is computed live and reconciles exactly to its total; earlier dates use a
// snapshot recorded at import time, which only exists for uploads made after that
// recording was added. `sectionsAvailable` says which it is, so the UI can show a
// delta where one is real and omit it where it would be invented.

import IISTransaction from '../models/IISTransaction.js';
import IISUploadBatch from '../models/IISUploadBatch.js';
import { Log } from '../models/Log.js';
import { normalizeSection } from '../utils/sectionAliases.js';
import { CACHE_SCOPES, broadcastInvalidate, onRemoteInvalidate } from './clusterBus.js';

const CACHE_TTL_MS = 10 * 60 * 1000;
const UNASSIGNED = 'Unassigned';

let cache = null;
let inFlight = null;

const cleanLabel = (value) => String(value || '').replace(/\s+/g, ' ').trim() || UNASSIGNED;

/** Manifest-derived totals per upload date — the primary source. */
const manifestTotals = async () => {
  const rows = await IISUploadBatch.aggregate([
    { $match: { uploadDateKey: { $nin: [null, ''] } } },
    {
      $group: {
        _id: '$uploadDateKey',
        // Distinct transactions the upsert touched.
        distinct: { $sum: { $add: [{ $ifNull: ['$insertedCount', 0] }, { $ifNull: ['$updatedCount', 0] }] } },
        // Rows the browser parsed out of the workbook, for reference.
        parsed: { $sum: { $ifNull: ['$totalRows', '$parsedRows'] } },
        inserted: { $sum: { $ifNull: ['$insertedCount', 0] } },
        files: { $sum: 1 },
        lastUploadedAt: { $max: '$lastUploadedAt' },
        // Snapshots recorded at import time (absent on older manifests).
        sectionSnapshots: { $push: '$sectionCounts' },
        divisionSnapshots: { $push: '$divisionCounts' },
      },
    },
  ]).option({ maxTimeMS: 10000 });
  return rows;
};

/**
 * Import-log reconstruction, covering upload dates that predate the manifest
 * collection. Only `expectedRows` (the parsed count) was recorded then, so these
 * dates carry the parsed figure as their total and are marked `source: 'logs'`.
 */
const logTotals = async () => {
  const rows = await Log.aggregate([
    {
      $match: {
        action: { $in: ['iis_transactions.import_chunk', 'iis_transactions.import_completed'] },
        'meta.uploadSessionId': { $nin: [null, ''] },
      },
    },
    // One row per upload session — expectedRows is constant across its chunks.
    { $group: { _id: '$meta.uploadSessionId', expectedRows: { $max: '$meta.expectedRows' }, uploadedAt: { $first: '$meta.uploadedAt' } } },
    { $group: { _id: { $substr: [{ $toString: '$uploadedAt' }, 0, 10] }, total: { $sum: '$expectedRows' }, sessions: { $sum: 1 } } },
  ]).option({ maxTimeMS: 10000 });
  return rows;
};

/** Merge several per-label count maps into one, normalising section names. */
const mergeCounts = (maps, { normalize = false } = {}) => {
  const merged = {};
  maps.filter(Boolean).forEach((map) => {
    Object.entries(map).forEach(([label, count]) => {
      const key = normalize ? normalizeSection(cleanLabel(label)) : cleanLabel(label);
      merged[key] = (merged[key] || 0) + Number(count || 0);
    });
  });
  return merged;
};

/**
 * Live per-section and per-division counts for one upload date, computed from the
 * rows still carrying it. Only meaningful for the NEWEST date (see the header
 * note on re-stamping) — the caller decides when to trust it.
 */
export const liveBreakdownForDate = async (dateKey) => {
  const start = new Date(`${dateKey}T00:00:00.000Z`);
  const end = new Date(`${dateKey}T23:59:59.999Z`);
  const [sections, divisions] = await Promise.all([
    IISTransaction.aggregate([
      { $match: { uploadedAt: { $gte: start, $lte: end } } },
      { $group: { _id: { $ifNull: ['$receiverEmployee.section', ''] }, count: { $sum: 1 } } },
    ]).option({ maxTimeMS: 15000 }),
    IISTransaction.aggregate([
      { $match: { uploadedAt: { $gte: start, $lte: end } } },
      { $group: { _id: { $ifNull: ['$receiverEmployee.division', ''] }, count: { $sum: 1 } } },
    ]).option({ maxTimeMS: 15000 }),
  ]);
  return {
    sections: mergeCounts([Object.fromEntries(sections.map((r) => [r._id, r.count]))], { normalize: true }),
    divisions: mergeCounts([Object.fromEntries(divisions.map((r) => [r._id, r.count]))]),
  };
};

const build = async () => {
  const [manifests, logs] = await Promise.all([manifestTotals(), logTotals()]);

  const byDate = new Map();
  // Logs first so a manifest for the same date always wins.
  logs.forEach((row) => {
    if (!row._id || !(row.total > 0)) return;
    byDate.set(row._id, {
      dateKey: row._id,
      total: row.total,
      parsed: row.total,
      distinct: null, // not recorded before manifests existed
      source: 'logs',
      files: row.sessions,
      sections: null,
      divisions: null,
    });
  });
  manifests.forEach((row) => {
    if (!row._id) return;
    // A manifest with no accounting at all (an interrupted import) must not
    // overwrite a usable log figure with zero.
    const distinct = Number(row.distinct || 0);
    const parsed = Number(row.parsed || 0);
    if (distinct <= 0 && parsed <= 0) return;
    const sections = mergeCounts(row.sectionSnapshots, { normalize: true });
    const divisions = mergeCounts(row.divisionSnapshots);
    byDate.set(row._id, {
      dateKey: row._id,
      total: distinct || parsed,
      parsed,
      distinct: distinct || null,
      source: 'manifest',
      files: row.files,
      lastUploadedAt: row.lastUploadedAt || null,
      sections: Object.keys(sections).length ? sections : null,
      divisions: Object.keys(divisions).length ? divisions : null,
    });
  });

  const series = [...byDate.values()].sort((left, right) => right.dateKey.localeCompare(left.dateKey));

  // The newest date is the one `iis-data` can still describe accurately, so its
  // breakdown is computed live and will reconcile exactly to its total.
  if (series[0]) {
    try {
      const live = await liveBreakdownForDate(series[0].dateKey);
      if (Object.keys(live.sections).length) {
        series[0].sections = live.sections;
        series[0].divisions = live.divisions;
        series[0].breakdownSource = 'live';
      }
    } catch { /* fall back to whatever the manifest snapshot holds */ }
  }

  // Difference against the immediately previous upload date — the same measure on
  // both sides, which is the whole point of this module.
  series.forEach((row, index) => {
    const previous = series[index + 1] || null;
    row.previousDateKey = previous?.dateKey || null;
    row.previousTotal = previous?.total ?? null;
    row.difference = previous ? row.total - previous.total : null;
    row.percentageChange = previous && previous.total
      ? Math.round(((row.total - previous.total) / previous.total) * 10000) / 100
      : null;
    row.sectionsAvailable = Boolean(row.sections);
  });

  return series;
};

/** The series, newest upload date first. Cached; safe to call per request. */
export const getUploadDateSeries = async () => {
  if (cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.value;
  if (inFlight) return inFlight;
  inFlight = build()
    .then((value) => {
      cache = { value, at: Date.now() };
      return value;
    })
    .catch((error) => {
      console.warn('[upload-date-series] build failed:', error.message);
      return cache?.value || [];
    })
    .finally(() => { inFlight = null; });
  return inFlight;
};

export const invalidateUploadDateSeries = ({ broadcast = true } = {}) => {
  if (broadcast) broadcastInvalidate(CACHE_SCOPES.UPLOAD_SERIES);
  cache = null;
};

onRemoteInvalidate(CACHE_SCOPES.UPLOAD_SERIES, () => { cache = null; });

/**
 * Turn the series into the shape the dashboard's total card and breakdowns need.
 * Both sides of every comparison come from the same measure.
 */
export const getUploadDateSummary = async () => {
  const series = await getUploadDateSeries();
  const current = series[0] || null;
  const previous = series[1] || null;

  const toRows = (counts) => Object.entries(counts || {})
    .map(([label, count]) => ({ label, count: Number(count || 0) }))
    .filter((row) => row.count > 0)
    .sort((left, right) => right.count - left.count);

  // A per-label delta is only shown when BOTH dates have a real breakdown; for
  // historical uploads the rows have been re-stamped and any "previous" figure
  // would be fabricated.
  const withDelta = (currentCounts, previousCounts) => {
    const rows = toRows(currentCounts);
    if (!previousCounts) return rows.map((row) => ({ ...row, previous: null, difference: null }));
    return rows.map((row) => {
      const before = Number(previousCounts[row.label] || 0);
      return { ...row, previous: before, difference: row.count - before };
    });
  };

  return {
    series: series.map((row) => ({
      dateKey: row.dateKey,
      total: row.total,
      parsed: row.parsed,
      source: row.source,
      files: row.files,
      difference: row.difference,
      percentageChange: row.percentageChange,
    })),
    current: current?.total ?? 0,
    previous: previous?.total ?? 0,
    difference: current?.difference ?? 0,
    percentageChange: current?.percentageChange ?? 0,
    currentDateKey: current?.dateKey || null,
    previousDateKey: previous?.dateKey || null,
    measure: 'distinct-transactions-per-upload-date',
    sections: withDelta(current?.sections, previous?.sections),
    divisions: withDelta(current?.divisions, previous?.divisions),
    // False for every date uploaded before per-upload snapshots were recorded, so
    // the UI can hide a delta column rather than show zeroes.
    sectionDeltaAvailable: Boolean(current?.sections && previous?.sections),
  };
};
