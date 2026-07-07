import { normalizeName } from './iisTransactions.js';

// ExcelJS is lazily imported (see iisTransactions.js) to keep it out of the
// initial dependency graph and avoid the Vite/Rolldown dep-optimizer OOM.
const loadExcelJS = async () => (await import('exceljs')).default;

const SUMMARY_SHEET = 'AUTOMATED';

const extractCellValue = (cell, defval = '') => {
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

const worksheetToArrays = (sheet, defval = '') => {
  const rows = [];
  const maxCol = sheet.columnCount;
  sheet.eachRow({ includeEmpty: true }, (row) => {
    const arr = [];
    for (let c = 1; c <= maxCol; c++) {
      arr.push(extractCellValue(row.getCell(c), defval));
    }
    rows.push(arr);
  });
  return rows;
};

const toDate = (value) => {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

const toNumber = (value) => {
  if (value === '' || value === null || value === undefined) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

export const formatMonitoringDate = (value) => {
  const date = toDate(value);
  if (!date) return '';
  return date.toLocaleDateString(undefined, { month: 'short', day: '2-digit', year: 'numeric' });
};

export const getLatestPendingEntry = (row) => {
  const history = Array.isArray(row?.pendingHistory) ? row.pendingHistory : [];
  return history
    .filter((entry) => entry.count !== null && entry.count !== undefined && entry.date)
    .sort((left, right) => new Date(right.date) - new Date(left.date))[0] || null;
};

export const parseMonitoringSummaryWorkbook = async (buffer, fileName) => {
  const ExcelJS = await loadExcelJS();
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const sheet = workbook.getWorksheet(SUMMARY_SHEET);
  if (!sheet) throw new Error(`Sheet "${SUMMARY_SHEET}" was not found in this workbook.`);

  const rawRows = worksheetToArrays(sheet, '');
  const headerIndex = rawRows.findIndex((row) =>
    String(row[0]).toLowerCase().includes('no') &&
    String(row[1]).toLowerCase().includes('name') &&
    String(row[2]).toLowerCase().includes('employee')
  );
  if (headerIndex < 0) throw new Error('Could not find the AUTOMATED sheet header row.');

  const headers = rawRows[headerIndex];
  const averageIndex = headers.findIndex((header) => String(header).toLowerCase().includes('average number of days'));
  const dateColumns = headers
    .map((header, index) => ({ index, date: toDate(header), label: formatMonitoringDate(header) }))
    .filter((column) => column.index > 4 && column.index !== averageIndex && column.date);

  if (dateColumns.length === 0) throw new Error('No monitoring date columns were found in the AUTOMATED sheet.');

  return rawRows.slice(headerIndex + 1)
    .map((row) => {
      const employeeName = String(row[1] || '').trim();
      if (!employeeName) return null;
      const pendingHistory = dateColumns.map((column) => ({
        date: column.date.toISOString(),
        label: column.label,
        count: toNumber(row[column.index])
      }));
      const latest = pendingHistory
        .filter((entry) => entry.count !== null)
        .sort((left, right) => new Date(right.date) - new Date(left.date))[0] || null;
      return {
        summaryKey: normalizeName(employeeName),
        embId: '',
        employeeName,
        employeeType: String(row[2] || '').trim(),
        division: String(row[3] || '').trim(),
        section: String(row[4] || '').trim(),
        pendingHistory,
        latestPendingDate: latest?.date || null,
        latestPendingLabel: latest?.label || '',
        latestPendingCount: latest?.count ?? 0,
        averageDaysFromLastActed: averageIndex >= 0 ? toNumber(row[averageIndex]) ?? 0 : 0,
        sourceFile: fileName,
        uploadedAt: new Date().toISOString()
      };
    })
    .filter(Boolean);
};