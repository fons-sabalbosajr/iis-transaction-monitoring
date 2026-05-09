import * as XLSX from 'xlsx';
import { normalizeName } from './iisTransactions.js';

const SUMMARY_SHEET = 'AUTOMATED';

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

export const parseMonitoringSummaryWorkbook = (buffer, fileName) => {
  const workbook = XLSX.read(buffer, { type: 'array', cellDates: true });
  const sheet = workbook.Sheets[SUMMARY_SHEET];
  if (!sheet) throw new Error(`Sheet "${SUMMARY_SHEET}" was not found in this workbook.`);

  const rawRows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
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