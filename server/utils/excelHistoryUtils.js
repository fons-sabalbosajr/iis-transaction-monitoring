import { existsSync, readFileSync, statSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import ExcelJS from 'exceljs';
import { foldDiacritics } from './employeeNameMatch.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

/** Path to summary.xlsx relative to the server/utils directory */
const SUMMARY_FILE = resolve(__dirname, '../../a_rawdata/summary.xlsx');
const DATA_VIZ_SHEET = 'data_viz';
const DATA_VIZ_BD_SHEET = 'data_viz_bd';
const DATA_VIZ_UNIT_SHEET = 'data_viz_unit';
const EXCLUDED_WEEK_KEYS = new Set(['2026-04-02', '2026-04-09']);

/**
 * Parsed weekly snapshot entry from the data_viz_bd sheet.
 * @typedef {{ date: Date, cpd: number, emed: number, fad: number, ord: number, total: number }} WeeklySnapshot
 */

let _cache = null;
let _unitCache = null;
let _monitoringCache = null;
let _summaryWorkbook = null;
let _summaryWorkbookPromise = null;
let _summaryWorkbookMtimeMs = 0;

const clearSummaryWorkbookState = () => {
  _summaryWorkbook = null;
  _summaryWorkbookPromise = null;
  _summaryWorkbookMtimeMs = 0;
};

const clearSummaryDerivedCaches = () => {
  _cache = null;
  _unitCache = null;
  _monitoringCache = null;
  clearSummaryWorkbookState();
};

const getSummaryWorkbook = async () => {
  if (!existsSync(SUMMARY_FILE)) {
    clearSummaryWorkbookState();
    return null;
  }

  let stats;
  try {
    stats = statSync(SUMMARY_FILE);
  } catch (err) {
    clearSummaryWorkbookState();
    throw err;
  }

  const mtimeMs = stats.mtimeMs || 0;
  if (_summaryWorkbook && _summaryWorkbookMtimeMs === mtimeMs) return _summaryWorkbook;
  if (_summaryWorkbookPromise && _summaryWorkbookMtimeMs === mtimeMs) return _summaryWorkbookPromise;

  const buffer = readFileSync(SUMMARY_FILE);
  const workbook = new ExcelJS.Workbook();
  _summaryWorkbookMtimeMs = mtimeMs;
  _summaryWorkbookPromise = workbook.xlsx.load(buffer)
    .then(() => {
      _summaryWorkbook = workbook;
      return workbook;
    })
    .catch((error) => {
      clearSummaryWorkbookState();
      throw error;
    })
    .finally(() => {
      _summaryWorkbookPromise = null;
    });

  return _summaryWorkbookPromise;
};

const extractCellValue = (cell, defval = null) => {
  let v = cell.value;
  if (v === null || v === undefined) return defval;
  if (typeof v === 'object') {
    if ('result' in v) v = v.result;
    else if ('richText' in v) v = v.richText.map((rt) => rt.text).join('');
    else if ('text' in v) v = v.text;
    else if ('error' in v) return defval;
  }
  return v !== null && v !== undefined ? v : defval;
};

const worksheetToArrays = (sheet, defval = null) => {
  const rows = [];
  const maxCol = Math.max(sheet.columnCount, 6);
  sheet.eachRow({ includeEmpty: true }, (row) => {
    const arr = [];
    for (let c = 1; c <= maxCol; c++) {
      arr.push(extractCellValue(row.getCell(c), defval));
    }
    rows.push(arr);
  });
  return rows;
};

const compactHeader = (value = '') => String(value).toLowerCase().replace(/[^a-z0-9]/g, '');

const findHeaderColumn = (headers = [], label = '', fallback = -1) => {
  const target = compactHeader(label);
  const index = headers.findIndex((header) => compactHeader(header).includes(target));
  return index >= 0 ? index : fallback;
};

/**
 * Reads and parses the data_viz_bd sheet from summary.xlsx.
 * Results are cached in memory (read once per server process).
 * @returns {Promise<{ snapshots: WeeklySnapshot[], monthlyTotals: { key: string, total: number }[], latestTotal: number, previousTotal: number }>}
 */
export const loadWeeklyHistory = async () => {
  if (_cache) return _cache;

  if (!existsSync(SUMMARY_FILE)) {
    console.warn('[excelHistoryUtils] summary.xlsx not found at:', SUMMARY_FILE);
    _cache = { snapshots: [], monthlyTotals: [], latestTotal: 0, previousTotal: 0 };
    return _cache;
  }

  try {
    const workbook = await getSummaryWorkbook();
    const sheet = workbook.getWorksheet(DATA_VIZ_BD_SHEET);

    if (!sheet) {
      console.warn(`[excelHistoryUtils] Sheet "${DATA_VIZ_BD_SHEET}" not found in summary.xlsx`);
      _cache = { snapshots: [], monthlyTotals: [], latestTotal: 0, previousTotal: 0 };
      return _cache;
    }

    const rows = worksheetToArrays(sheet, null);

    const headerIndex = rows.findIndex((row) =>
      row.some((cell) => compactHeader(cell).includes('date')) &&
      row.some((cell) => compactHeader(cell).includes('total'))
    );
    const headers = rows[headerIndex] || [];
    const dateIndex = findHeaderColumn(headers, 'date', 0);
    const cpdIndex = findHeaderColumn(headers, 'cpd', 1);
    const emedIndex = findHeaderColumn(headers, 'emed', 2);
    const fadIndex = findHeaderColumn(headers, 'fad', 3);
    const ordIndex = findHeaderColumn(headers, 'ord', 4);
    const totalIndex = findHeaderColumn(headers, 'total', 5);

    const snapshots = rows
      .slice(headerIndex >= 0 ? headerIndex + 1 : 3)
      .map((row) => {
        const date = row[dateIndex];
        const cpd = Number(row[cpdIndex]);
        const emed = Number(row[emedIndex]);
        const fad = Number(row[fadIndex]);
        const ord = Number(row[ordIndex]);
        const total = Number(row[totalIndex]);
        if (!date || !Number.isFinite(total) || total === 0) return null;
        return {
          date: date instanceof Date ? date : new Date(date),
          cpd: Number.isFinite(cpd) ? cpd : 0,
          emed: Number.isFinite(emed) ? emed : 0,
          fad: Number.isFinite(fad) ? fad : 0,
          ord: Number.isFinite(ord) ? ord : 0,
          total
        };
      })
      .filter(Boolean)
      .sort((a, b) => a.date - b.date);

    const latestTotal = snapshots.length > 0 ? snapshots[snapshots.length - 1].total : 0;
    const previousTotal = snapshots.length > 1 ? snapshots[snapshots.length - 2].total : 0;
    const monthlyTotalMap = new Map();
    snapshots.forEach((snapshot) => {
      const key = `${snapshot.date.getFullYear()}-${String(snapshot.date.getMonth() + 1).padStart(2, '0')}`;
      monthlyTotalMap.set(key, snapshot.total);
    });
    const monthlyTotals = [...monthlyTotalMap.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, total]) => ({ key, total }));

    _cache = { snapshots, monthlyTotals, latestTotal, previousTotal };
    return _cache;
  } catch (err) {
    console.error('[excelHistoryUtils] Failed to read summary.xlsx:', err.message);
    _cache = { snapshots: [], monthlyTotals: [], latestTotal: 0, previousTotal: 0 };
    return _cache;
  }
};

/** Clears the in-memory cache (useful after a file update). */
export const clearWeeklyHistoryCache = () => {
  clearSummaryDerivedCaches();
};

const formatUnitDate = (date) =>
  date.toLocaleDateString('en-US', { month: 'short', day: '2-digit', year: 'numeric' });

const shortUnitDate = (date) =>
  date.toLocaleDateString('en-US', { month: 'short', day: '2-digit' });

const isoDate = (date) => {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

const normalizePersonKey = (value = '') => foldDiacritics(value || '')
  .toLowerCase()
  .replace(/[^a-z0-9\s]/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

const numericValue = (value) => {
  if (value === '' || value === null || value === undefined) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

/**
 * Reads and parses the data_viz_unit sheet from summary.xlsx.
 * Returns upload-date snapshots of IIS transaction counts per unit.
 * @returns {Promise<{ snapshots: Array<{ key: string, label: string, shortLabel: string, sections: Record<string,number> }>, unitNames: string[] }>}
 */
export const loadUnitHistory = async () => {
  if (_unitCache) return _unitCache;

  if (!existsSync(SUMMARY_FILE)) {
    console.warn('[excelHistoryUtils] summary.xlsx not found for data_viz_unit');
    _unitCache = { snapshots: [], unitNames: [] };
    return _unitCache;
  }

  try {
    const workbook = await getSummaryWorkbook();
    const sheet = workbook.getWorksheet(DATA_VIZ_UNIT_SHEET);

    if (!sheet) {
      console.warn(`[excelHistoryUtils] Sheet "${DATA_VIZ_UNIT_SHEET}" not found in summary.xlsx`);
      _unitCache = { snapshots: [], unitNames: [] };
      return _unitCache;
    }

    const rows = worksheetToArrays(sheet, null);
    // Row 0 = merged title, Row 1 = headers (Date, AWPS, CHWPS, ..., TOTAL)
    const headerRow = rows[1] || [];
    const totalIdx = headerRow.findIndex((h) => compactHeader(h) === 'total');
    const unitNames = headerRow
      .slice(1, totalIdx > 0 ? totalIdx : headerRow.length)
      .map((h) => String(h || '').trim())
      .filter(Boolean);

    const snapshots = rows.slice(2)
      .map((row) => {
        const dateVal = row[0];
        if (!dateVal) return null;
        const date = dateVal instanceof Date ? dateVal : new Date(dateVal);
        if (Number.isNaN(date.getTime())) return null;
        const key = isoDate(date);
        const sections = {};
        unitNames.forEach((unit, i) => {
          const raw = row[i + 1];
          const num = Number(raw ?? null);
          sections[unit] = Number.isFinite(num) ? num : 0;
        });
        const total = Object.values(sections).reduce((sum, count) => sum + count, 0);
        if (EXCLUDED_WEEK_KEYS.has(key) || total <= 0) return null;
        return {
          key,
          label: formatUnitDate(date),
          shortLabel: shortUnitDate(date),
          sections,
          total,
        };
      })
      .filter(Boolean)
      .sort((a, b) => a.key.localeCompare(b.key));

    _unitCache = { snapshots, unitNames };
    return _unitCache;
  } catch (err) {
    console.error('[excelHistoryUtils] Failed to read data_viz_unit:', err.message);
    _unitCache = { snapshots: [], unitNames: [] };
    return _unitCache;
  }
};

/** Clears the unit history cache (useful after a file update). */
export const clearUnitHistoryCache = () => {
  clearSummaryDerivedCaches();
};

/**
 * Reads data_viz from summary.xlsx and returns per-person weekly monitoring rows.
 * This mirrors the sheet that feeds data_viz_bd and data_viz_unit.
 */
export const loadDataVizMonitoringRows = async () => {
  if (_monitoringCache) return _monitoringCache;

  if (!existsSync(SUMMARY_FILE)) {
    console.warn('[excelHistoryUtils] summary.xlsx not found for data_viz');
    _monitoringCache = { rows: [], latestDate: null, latestKey: '', previousDate: null, previousKey: '' };
    return _monitoringCache;
  }

  try {
    const workbook = await getSummaryWorkbook();
    const sheet = workbook.getWorksheet(DATA_VIZ_SHEET);

    if (!sheet) {
      console.warn(`[excelHistoryUtils] Sheet "${DATA_VIZ_SHEET}" not found in summary.xlsx`);
      _monitoringCache = { rows: [], latestDate: null, latestKey: '', previousDate: null, previousKey: '' };
      return _monitoringCache;
    }

    const rows = worksheetToArrays(sheet, null);
    const headerIndex = rows.findIndex((row) =>
      row.some((cell) => compactHeader(cell) === 'name') &&
      row.some((cell) => compactHeader(cell) === 'division') &&
      row.some((cell) => compactHeader(cell) === 'section')
    );
    const headers = rows[headerIndex] || [];
    const averageIndex = headers.findIndex((header) => compactHeader(header).includes('average'));
    const dateColumns = headers
      .map((header, index) => {
        if (!header) return null;
        const date = header instanceof Date ? header : new Date(header);
        if (Number.isNaN(date.getTime())) return null;
        const key = isoDate(date);
        if (!/^20\d{2}-\d{2}-\d{2}$/.test(key)) return null;
        if (EXCLUDED_WEEK_KEYS.has(key)) return null;
        return { index, date, key, label: formatUnitDate(date) };
      })
      .filter(Boolean);

    const rawEmployeeRows = rows.slice(headerIndex >= 0 ? headerIndex + 1 : 3)
      .map((row) => {
        const employeeName = String(row[1] || '').trim();
        if (!employeeName) return null;
        const history = dateColumns.map((column) => ({
          ...column,
          count: numericValue(row[column.index]),
        }));
        return {
          summaryKey: normalizePersonKey(employeeName),
          embId: '',
          employeeName,
          employeeType: String(row[2] || '').trim(),
          division: String(row[3] || '').trim() || 'Unassigned',
          section: String(row[4] || '').trim() || 'Unassigned',
          history,
          averageDaysFromLastActed: averageIndex >= 0 ? numericValue(row[averageIndex]) ?? 0 : 0,
        };
      })
      .filter(Boolean);

    const activeDateColumns = dateColumns.filter((column) =>
      rawEmployeeRows.some((row) => row.history.some((entry) => entry.key === column.key && entry.count !== null))
    );
    const latest = activeDateColumns[activeDateColumns.length - 1] || null;
    const previous = activeDateColumns.length > 1 ? activeDateColumns[activeDateColumns.length - 2] : null;

    const monitoringRows = rawEmployeeRows.map((row) => {
      const pendingHistory = dateColumns.map((column) => {
        const entry = row.history.find((item) => item.key === column.key);
        return {
          date: column.date.toISOString(),
          label: column.label,
          count: entry?.count ?? 0,
        };
      });
      const latestEntry = latest ? pendingHistory.find((entry) => entry.date === latest.date.toISOString()) : null;
      const previousEntry = previous ? pendingHistory.find((entry) => entry.date === previous.date.toISOString()) : null;
      return {
        summaryKey: row.summaryKey,
        embId: row.embId,
        employeeName: row.employeeName,
        employeeType: row.employeeType,
        division: row.division,
        section: row.section,
        pendingHistory,
        latestPendingDate: latest?.date.toISOString() || null,
        latestPendingLabel: latest?.label || '',
        latestPendingCount: latestEntry?.count ?? 0,
        previousPendingCount: previousEntry?.count ?? 0,
        averageDaysFromLastActed: row.averageDaysFromLastActed,
        matchedPersonnel: false,
      };
    });

    _monitoringCache = {
      rows: monitoringRows,
      latestDate: latest?.date || null,
      latestKey: latest?.key || '',
      previousDate: previous?.date || null,
      previousKey: previous?.key || '',
    };
    return _monitoringCache;
  } catch (err) {
    console.error('[excelHistoryUtils] Failed to read data_viz:', err.message);
    _monitoringCache = { rows: [], latestDate: null, latestKey: '', previousDate: null, previousKey: '' };
    return _monitoringCache;
  }
};

/** Clears the data_viz monitoring cache. */
export const clearDataVizMonitoringCache = () => {
  clearSummaryDerivedCaches();
};
