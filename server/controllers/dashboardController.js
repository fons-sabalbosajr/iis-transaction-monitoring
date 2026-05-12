import IISTransaction from '../models/IISTransaction.js';
import { loadWeeklyHistory, loadUnitHistory } from '../utils/excelHistoryUtils.js';
import { normalizeSection } from '../utils/sectionAliases.js';

const safeTime = (value) => {
  if (!value) return 0;
  const date = value instanceof Date ? value : new Date(value);
  const time = date.getTime();
  return Number.isNaN(time) ? 0 : time;
};

const sectionName = (value) => String(value || '').trim() || 'Unassigned';

export const getDashboardAnalytics = async (_req, res, next) => {
  try {
    const now = new Date();
    const months = Array.from({ length: now.getMonth() + 1 }, (_, month) => {
      const date = new Date(now.getFullYear(), month, 1);
      return {
        key: `${now.getFullYear()}-${String(month + 1).padStart(2, '0')}`,
        label: date.toLocaleDateString(undefined, { month: 'long' }),
        shortLabel: date.toLocaleDateString(undefined, { month: 'short' }),
        count: 0,
        cumulative: 0,
        sections: {}
      };
    });
    const [totalTransactions, latestUploadDoc, sectionRows] = await Promise.all([
      IISTransaction.countDocuments({}),
      IISTransaction.findOne({ uploadedAt: { $ne: null } }).sort({ uploadedAt: -1 }).select('uploadedAt').lean().maxTimeMS(10000),
      IISTransaction.aggregate([
        {
          $project: {
            section: {
              $ifNull: [
                '$receiverEmployee.section',
                { $ifNull: ['$senderEmployee.section', 'Unassigned'] }
              ]
            },
            latest: '$uploadedAt'
          }
        },
        { $group: { _id: '$section', count: { $sum: 1 }, latest: { $max: '$latest' } } },
        { $sort: { count: -1 } },
      ]).option({ maxTimeMS: 15000 }),
    ]);

    const currentMonth = months[months.length - 1];
    if (currentMonth) {
      currentMonth.count = totalTransactions;
      currentMonth.cumulative = totalTransactions;
    }

    const latestUploadTime = safeTime(latestUploadDoc?.uploadedAt);
    const latestUploadDate = latestUploadTime ? new Date(latestUploadTime) : null;
    const latestUploadStart = latestUploadDate ? new Date(latestUploadDate.getFullYear(), latestUploadDate.getMonth(), latestUploadDate.getDate()).getTime() : 0;
    const latestUploadEnd = latestUploadStart ? latestUploadStart + 86400000 : 0;
    const latestUploadCount = latestUploadStart
      ? await IISTransaction.countDocuments({ uploadedAt: { $gte: new Date(latestUploadStart), $lt: new Date(latestUploadEnd) } })
      : 0;

    // Find the most recent transaction date (dateLastActed) from the latest upload batch.
    // Uses JS-side parsing because dateLastActed may be in various formats (ISO, mm/dd/yyyy, etc.).
    let latestDataTime = 0;
    if (latestUploadStart) {
      try {
        // Collect distinct non-empty dateLastActed strings from the batch, then parse.
        const batchDates = await IISTransaction.distinct('dateLastActed', {
          uploadedAt: { $gte: new Date(latestUploadStart), $lt: new Date(latestUploadEnd) },
          dateLastActed: { $exists: true, $type: 'string', $gt: '' },
        });
        latestDataTime = batchDates.reduce((max, val) => {
          if (!val) return max;
          // Try ISO (e.g. "2026-05-06T00:00:00.000Z") first, then mm/dd/yyyy, then named month
          let t = 0;
          const iso = String(val).match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
          if (iso) {
            t = Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
          } else {
            const numeric = String(val).match(/(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})/);
            if (numeric) {
              let [, m, d, y] = numeric.map(Number);
              if (m > 12 && d <= 12) [d, m] = [m, d];
              if (y < 100) y += 2000;
              t = Date.UTC(y, m - 1, d);
            } else {
              const parsed = new Date(val);
              if (!Number.isNaN(parsed.getTime())) {
                t = Date.UTC(parsed.getFullYear(), parsed.getMonth(), parsed.getDate());
              }
            }
          }
          return Number.isFinite(t) && t > max ? t : max;
        }, 0);
      } catch (err) {
        // eslint-disable-next-line no-console
        console.warn('[dashboard] dateLastActed distinct failed, falling back to uploadedAt:', err.message);
      }
    }
    // eslint-disable-next-line no-console
    console.log('[dashboard] latestUploadStart:', latestUploadStart, '| latestDataTime:', latestDataTime, '| uploadedAt:', latestUploadDoc?.uploadedAt);

    const { latestTotal: excelLatestTotal, monthlyTotals: excelMonthlyTotals } = await loadWeeklyHistory();
    const { snapshots: unitSnapshots } = await loadUnitHistory();
    const excelMonthMap = new Map((excelMonthlyTotals || []).map((item) => [item.key, item.total]));
    if (excelMonthMap.size > 0) {
      months.forEach((month) => {
        if (month.key === currentMonth?.key) {
          month.count = totalTransactions;
        } else if (excelMonthMap.has(month.key)) {
          month.count = excelMonthMap.get(month.key);
        }
        month.cumulative = month.count;
      });
    }
    // Use the most recent non-zero weekly snapshot from data_viz_bd as the previous total.
    // Fall back to the upload-diff heuristic when no Excel data is available.
    const previousTotalTransactions = excelLatestTotal > 0
      ? excelLatestTotal
      : Math.max(0, totalTransactions - latestUploadCount);

    // The latest Excel unit snapshot is needed both for the live point sections and
    // for seeding transactionSections. Compute it here so it's available for both.
    const latestSnapshot = unitSnapshots.length > 0 ? unitSnapshots[unitSnapshots.length - 1] : null;

    // Build unit trend: historical snapshots from data_viz_unit + live MongoDB point
    // Use the actual data date (max dateLastActed) as the live point date so it reflects
    // when the IIS data is current as of, not when the Excel was uploaded to the app.
    const liveDate =
      latestDataTime > 0
        ? new Date(latestDataTime)
        : latestUploadDoc?.uploadedAt
          ? new Date(latestUploadDoc.uploadedAt)
          : new Date();
    const liveDateKey = `${liveDate.getFullYear()}-${String(liveDate.getMonth() + 1).padStart(2, '0')}-${String(liveDate.getDate()).padStart(2, '0')}`;
    // For the live point's per-section breakdown, use the latest Excel snapshot sections.
    // MongoDB grouping by receiverEmployee.section yields mostly null (low employee-match rate),
    // producing an "Unassigned" blob that the chart filter removes. The Excel snapshot already
    // uses the correct acronym-based section keys (AWPS, CHWPS, etc.) that match the series.
    const liveSections = { ...(latestSnapshot?.sections || {}) };
    const livePoint = {
      key: liveDateKey,
      label: liveDate.toLocaleDateString('en-US', { month: 'short', day: '2-digit', year: 'numeric' }),
      shortLabel: liveDate.toLocaleDateString('en-US', { month: 'short', day: '2-digit' }),
      sections: liveSections,
    };
    // Append live point unless the last Excel row already has the same date
    const lastExcelKey = unitSnapshots.length > 0 ? unitSnapshots[unitSnapshots.length - 1].key : null;
    // eslint-disable-next-line no-console
    console.log('[dashboard] lastExcelKey:', lastExcelKey, '| liveDateKey:', liveDateKey, '| liveSections keys:', Object.keys(liveSections));
    const unitTrend = [
      ...unitSnapshots,
      ...(lastExcelKey !== liveDateKey ? [livePoint] : []),
    ].sort((a, b) => a.key.localeCompare(b.key));

    // Build transactionSections by merging latest Excel snapshot (as historical basis)
    // with live MongoDB section counts. Live counts take precedence.
    const excelSectionBase = latestSnapshot ? latestSnapshot.sections : {};
    const sectionMap = new Map();
    // Seed from Excel snapshot (historical basis)
    Object.entries(excelSectionBase).forEach(([section, count]) => {
      if (count > 0) sectionMap.set(section, { key: section, section, count, latest: 0 });
    });
    // Overwrite / add live MongoDB section counts (more up-to-date)
    sectionRows.forEach((row) => {
      const key = normalizeSection(sectionName(row._id));
      sectionMap.set(key, {
        key,
        section: key,
        count: row.count,
        latest: safeTime(row.latest),
      });
    });
    const mergedTransactionSections = [...sectionMap.values()]
      .filter((row) => row.count > 0)
      .sort((a, b) => b.count - a.count);

    return res.json({
      totalTransactions,
      previousTotalTransactions,
      latestUploadCount,
      latestTime: latestUploadTime,
      latestDataTime: latestDataTime || latestUploadTime,
      trend: months,
      unitTrend,
      transactionSections: mergedTransactionSections,
    });
  } catch (error) {
    return next(error);
  }
};