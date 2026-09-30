import { normalizeSearch } from './searchText.js';
// ExcelJS (~22MB, CJS/UMD) is lazily imported inside the functions that need it
// so it is code-split into its own async chunk and kept out of the initial
// dependency graph (which otherwise forces Vite/Rolldown to prebundle it at
// dev startup — the source of the "memory allocation failed" optimizer crash).
const loadExcelJS = async () => (await import('exceljs')).default;

const HEADER_ALIASES = {
  transactionNo: ['IIS NO.', 'IIS NO', 'IIS NUMBER', 'TRANSACTION NO', 'TRANSACTION NUMBER'],
  companyEmbId: ['COMPANY EMB ID', 'EMB ID', 'COMPANY ID'],
  companyName: ['COMPANY NAME', 'COMPANY'],
  subject: ['SUBJECT', 'TITLE'],
  type: ['TYPE', 'TRANSACTION TYPE'],
  status: ['STATUS', 'STATE'],
  senderName: ['SENDER', 'FROM', 'NAME OF SENDER'],
  receiverName: ['RECEIVER', 'TO', 'NAME OF RECEIVER'],
  dateStarted: ['DATE STARTED', 'STARTED', 'START DATE'],
  workingDays: ['TOTAL NO. OF WORKING DAYS PROCESSED', 'WORKING DAYS', 'DAYS PROCESSED'],
  dateLastActed: ['DATE LAST ACTED', 'LAST ACTED', 'LAST ACTION DATE'],
  daysFromLastActed: ['NO. OF DAYS FROM LAST ACTED', 'DAYS FROM LAST ACTED', 'AGING'],
  actionTaken: ['ACTION TAKEN', 'ACTION'],
  remarks: ['REMARKS', 'NOTES']
};

const normalizeHeader = (value = '') => String(value).toLowerCase().replace(/[^a-z0-9]/g, '');

// Re-exported from the shared normaliser so search boxes, row grouping and
// employee matching all agree on what two names being "the same" means.
// Critically it now folds accents BEFORE stripping punctuation — the previous
// version turned "Ordoñez" into "ordo ez", which both broke searching for
// "Ordonez" and split one employee into two grouping keys.
export const normalizeName = normalizeSearch;

export const initials = (name = '') => name.split(' ').filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase() || 'U';

export const cleanCell = (value) => String(value ?? '')
  .replace(/<br\s*\/?\s*>/gi, '\n')
  .replace(/&quot;/g, '"')
  .replace(/&amp;/g, '&')
  .replace(/&nbsp;/g, ' ')
  .replace(/\r\n/g, '\n')
  .replace(/[ \t]+\n/g, '\n')
  .replace(/\n{3,}/g, '\n\n')
  .trim();

export const compactText = (value) => cleanCell(value).replace(/\s+/g, ' ').trim();

export const simpleHash = (parts) => {
  const input = parts.map((part) => String(part ?? '')).join('|');
  let hash = 0x811c9dc5;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
};

const toTitleCase = (value) => {
  const text = compactText(value);
  if (!text) return '';
  return text.toLowerCase().replace(/\b\w/g, (char) => char.toUpperCase());
};

const parseNumber = (value) => {
  const parsed = Number(String(value ?? '').replace(/,/g, '').trim());
  return Number.isFinite(parsed) ? parsed : 0;
};

// Excel serial dates are counted from 1899-12-30 (Lotus 1900 leap-year bug compatible).
const EXCEL_DATE_EPOCH_MS = Date.UTC(1899, 11, 30);
const MS_PER_DAY = 86400000;

// Robustly parse an IIS transaction date coming from any Excel/text source into a
// UTC millisecond timestamp. Handles: Date objects, Excel serial numbers,
// YYYY-MM-DD, MM/DD/YYYY, DD/MM/YYYY, and free-text dates. Returns null when unparseable.
const parseIisTimestamp = (value) => {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.getTime();
  const text = compactText(value);
  if (!text) return null;

  // Excel serial date (pure number, no separators). Range guards ~1900-2119.
  if (/^\d{1,6}(\.\d+)?$/.test(text)) {
    const serial = Number(text);
    if (serial >= 60 && serial <= 80000) {
      return EXCEL_DATE_EPOCH_MS + Math.round(serial * MS_PER_DAY);
    }
  }

  // ISO-like: YYYY-MM-DD or YYYY/MM/DD with optional time.
  const isoMatch = text.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (isoMatch) {
    const [, y, mo, d, h = '0', mi = '0', s = '0'] = isoMatch;
    const ms = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s));
    return Number.isNaN(ms) ? null : ms;
  }

  // Slash/dash numeric: DD/MM/YYYY or MM/DD/YYYY with optional time + AM/PM.
  const dmy = text.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})(?:[ ,]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp][Mm])?)?/);
  if (dmy) {
    const a = Number(dmy[1]);
    const b = Number(dmy[2]);
    let year = Number(dmy[3]);
    if (year < 100) year += 2000;
    let month;
    let day;
    if (a > 12 && b <= 12) { day = a; month = b; }        // unambiguous DD/MM
    else if (b > 12 && a <= 12) { month = a; day = b; }   // unambiguous MM/DD
    else { month = a; day = b; }                          // ambiguous -> US MM/DD (existing behaviour)
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      let hour = dmy[4] ? Number(dmy[4]) : 0;
      const minute = dmy[5] ? Number(dmy[5]) : 0;
      const second = dmy[6] ? Number(dmy[6]) : 0;
      const ampm = (dmy[7] || '').toLowerCase();
      if (ampm === 'pm' && hour < 12) hour += 12;
      if (ampm === 'am' && hour === 12) hour = 0;
      return Date.UTC(year, month - 1, day, hour, minute, second);
    }
  }

  // Free-text fallback (e.g. "May 28, 2026"). Rebuild from the local calendar
  // date so timezone offsets never shift the day.
  const parsed = Date.parse(text);
  if (!Number.isNaN(parsed)) {
    const d = new Date(parsed);
    return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds());
  }
  return null;
};

// Canonicalise a transaction date to a stable day-level key (YYYY-MM-DD).
// Used for de-duplication and comparisons so different input formats collapse
// to the same value. Returns { ok, time (UTC ms at day start), canonical }.
export const normalizeIisDate = (value) => {
  const ms = parseIisTimestamp(value);
  if (ms === null) return { ok: false, time: 0, canonical: '' };
  const d = new Date(ms);
  const dayMs = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  return { ok: true, time: dayMs, canonical: new Date(dayMs).toISOString().slice(0, 10) };
};

export const parseDateTime = (value) => {
  const ms = parseIisTimestamp(value);
  return ms === null ? 0 : ms;
};

export const formatDateTime = (value) => {
  const timestamp = parseDateTime(value);
  if (!timestamp) return compactText(value) || '-';
  return new Date(timestamp).toLocaleString();
};

// Render a decimal-day duration (e.g. average processing time) as a readable
// "X day(s) Y hr(s)" string. Keeps the numeric value for computation elsewhere.
// Examples: 1.5 -> "1 day 12 hrs", 0.25 -> "6 hrs", 2 -> "2 days", 0.04 -> "1 hr".
export const formatDurationFromDays = (decimalDays) => {
  const value = Number(decimalDays);
  if (!Number.isFinite(value) || value < 0) return '—';
  const totalHours = Math.round(value * 24);
  if (totalHours === 0) return '0 hrs';
  const days = Math.floor(totalHours / 24);
  const hours = totalHours % 24;
  const dayPart = days > 0 ? `${days} day${days === 1 ? '' : 's'}` : '';
  const hourPart = hours > 0 ? `${hours} hr${hours === 1 ? '' : 's'}` : '';
  return [dayPart, hourPart].filter(Boolean).join(' ') || '0 hrs';
};

// Alias used in some views for readability.
export const formatAverageDays = (decimalDays) => formatDurationFromDays(decimalDays);

// HR-PMS employment statuses that mean the employee is no longer active and
// should be shown under "Resigned Employees" rather than the active monitoring
// table. Source of truth is the HR-PMS/Account status field.
const INACTIVE_STATUS_RE = /(resign|inactive|separat|retire|terminat|awol|dropped|end\s*of\s*contract|not\s*renewed)/i;
export const isInactiveEmployeeStatus = (status) => INACTIVE_STATUS_RE.test(String(status || ''));
export const isActiveEmployeeStatus = (status) => {
  const text = String(status || '').trim();
  if (!text) return false; // unknown status is not treated as active
  return !INACTIVE_STATUS_RE.test(text);
};

// ── Historical pending logic ───────────────────────────────────────
// A transaction is pending "as of" a target date when it was received/started
// on or before that date AND had not been completed on or before that date.
// Rule: received date is INCLUSIVE (pending on the received day); completion
// date is EXCLUSIVE (no longer pending on the completion day). A transaction
// that is still open (no completion date) is pending on every date from its
// received date up to the reporting date. Dates are normalized to day-level
// UTC before comparison to avoid string comparison and off-by-one timezone bugs.
export const isPendingAsOfDate = (transaction, targetDate) => {
  const target = normalizeIisDate(targetDate).time;
  if (!target) return false;
  const received = normalizeIisDate(transaction?.dateStarted || transaction?.dateReceived).time
    || normalizeIisDate(transaction?.dateLastActed).time;
  if (!received || received > target) return false; // not yet received by target date
  const completed = normalizeIisDate(
    transaction?.completedDate || transaction?.dateCompleted || transaction?.closedDate || transaction?.actedUponDate,
  ).time;
  if (completed && completed <= target) return false; // completed on/before -> not pending
  return true;
};

export const calculateHistoricalPendingCount = (transactions = [], targetDate) =>
  (transactions || []).reduce((count, transaction) => (isPendingAsOfDate(transaction, targetDate) ? count + 1 : count), 0);

export const compactEmployee = (employee) => employee ? {
  _id: employee._id,
  embId: employee.embId,
  name: employee.name,
  employeeType: employee.employeeType,
  division: employee.division,
  section: employee.section,
  status: employee.status
} : null;

const buildEmployeeIndex = (employees) => employees.map((employee) => ({
  employee,
  normalized: normalizeName(canonicalNameForm(employee.name)),
  tokens: normalizeName(employee.name).split(' ').filter((token) => token.length > 1),
  coreTokens: nameTokens(employee.name)
}));

// ── Employee name matching with confidence scoring ─────────────────
const NAME_SUFFIXES = new Set(['jr', 'sr', 'ii', 'iii', 'iv', 'v']);
// Auto-attach threshold preserves the previous 0.66 behaviour so existing
// dashboard grouping is unchanged; high-confidence >= 0.85 is a clean match.
const AUTO_ATTACH_MIN = 0.66;
const HIGH_CONFIDENCE = 0.85;

// "Climaco A. JuradoJr." -> "Climaco A. Jurado Jr.". IIS extracts glue the
// suffix onto the surname, leaving a "juradojr" token that matches nobody. Only
// a capitalised suffix right after a lowercase letter is split. Mirrors the
// server's separateNameSuffix (server/utils/employeeNameMatch.js).
const separateNameSuffix = (value = '') =>
  String(value || '').replace(/([a-z])(Jr|Sr|II|III|IV)\b\.?/g, '$1 $2');

// Reorder "Last, First M." -> "First M Last" so reversed exports still match.
const canonicalNameForm = (value = '') => {
  const raw = separateNameSuffix(value).trim();
  if (raw.includes(',')) {
    const [last, ...rest] = raw.split(',');
    return `${rest.join(' ')} ${last}`.replace(/\s+/g, ' ').trim();
  }
  return raw;
};

// Significant tokens: drop suffixes and lone middle initials for core matching.
const nameTokens = (value = '') => normalizeName(canonicalNameForm(value))
  .split(' ')
  .filter((token) => token.length > 1 && !NAME_SUFFIXES.has(token));

const tokenOverlap = (queryTokens, entryTokens) => {
  if (!queryTokens.length || !entryTokens.length) return 0;
  const entrySet = new Set(entryTokens);
  const matched = queryTokens.filter((token) => entrySet.has(token)).length;
  return matched / Math.max(queryTokens.length, entryTokens.length);
};

// Returns { employee, confidence (0-1), strategy, ambiguous }.
export const matchEmployee = (name, employeeIndex) => {
  const canonical = canonicalNameForm(name);
  const normalized = normalizeName(canonical);
  if (!normalized) return { employee: null, confidence: 0, strategy: 'none', ambiguous: false };

  const exact = employeeIndex.find((entry) => entry.normalized === normalized);
  if (exact) return { employee: exact.employee, confidence: 1, strategy: 'exact', ambiguous: false };

  const queryTokens = nameTokens(canonical);
  if (queryTokens.length === 0) return { employee: null, confidence: 0, strategy: 'none', ambiguous: false };
  const queryFirst = queryTokens[0];
  const queryLast = queryTokens[queryTokens.length - 1];

  const scored = employeeIndex
    .map((entry) => {
      const entryTokens = entry.coreTokens;
      if (!entryTokens.length) return { employee: entry.employee, confidence: 0, strategy: 'none' };
      const entryFirst = entryTokens[0];
      const entryLast = entryTokens[entryTokens.length - 1];
      let confidence = tokenOverlap(queryTokens, entryTokens);
      let strategy = 'fuzzy';
      if (entryTokens.includes(queryFirst) && entryTokens.includes(queryLast) && queryFirst !== queryLast) {
        if (0.9 > confidence) { confidence = 0.9; strategy = 'first-last'; }
      } else if (entryLast === queryLast && queryLast) {
        if (0.55 > confidence) { confidence = 0.55; strategy = 'last-only'; }
      } else if (entryFirst === queryFirst && queryFirst) {
        if (0.5 > confidence) { confidence = 0.5; strategy = 'first-only'; }
      }
      return { employee: entry.employee, confidence, strategy };
    })
    .sort((left, right) => right.confidence - left.confidence);

  const best = scored[0] || { employee: null, confidence: 0, strategy: 'none' };
  const runnerUp = scored[1];
  const ambiguous = Boolean(
    runnerUp
    && best.employee && runnerUp.employee
    && String(best.employee._id) !== String(runnerUp.employee._id)
    && runnerUp.confidence >= 0.5
    && best.confidence - runnerUp.confidence < 0.1
  );
  return { ...best, ambiguous };
};

// Decide the review status for a matched name.
const resolveMatchStatus = (name, result, attachedEmployee) => {
  if (!name || !String(name).trim()) return 'unmatched';
  if (!attachedEmployee) return result.confidence >= 0.5 ? 'review' : 'unmatched';
  if (result.ambiguous) return 'review';
  if (result.confidence >= HIGH_CONFIDENCE && result.strategy !== 'last-only' && result.strategy !== 'first-only') return 'matched';
  return 'review';
};

const buildNameMatchMeta = (name, employeeIndex) => {
  const result = matchEmployee(name, employeeIndex);
  const attached = result.confidence >= AUTO_ATTACH_MIN ? result.employee : null;
  const status = resolveMatchStatus(name, result, attached);
  return {
    employee: compactEmployee(attached),
    confidence: Math.round(result.confidence * 100) / 100,
    strategy: result.strategy,
    status,
    suggestion: (!attached && result.employee && result.confidence >= 0.5)
      ? { _id: String(result.employee._id), name: result.employee.name, confidence: Math.round(result.confidence * 100) / 100 }
      : null,
  };
};

export const attachEmployeeMatches = (transaction, employees) => {
  const employeeIndex = buildEmployeeIndex(employees);
  const receiver = buildNameMatchMeta(transaction.receiverName, employeeIndex);
  const sender = buildNameMatchMeta(transaction.senderName, employeeIndex);
  return {
    ...transaction,
    senderEmployee: sender.employee,
    receiverEmployee: receiver.employee,
    receiverMatchStatus: receiver.status,
    receiverMatchConfidence: receiver.confidence,
    receiverMatchSuggestion: receiver.suggestion,
    senderMatchStatus: sender.status,
    senderMatchConfidence: sender.confidence,
  };
};

export const attachTransactionsEmployeeMatches = (transactions = [], employees = []) => {
  const employeeIndex = buildEmployeeIndex(employees);
  return transactions.map((transaction) => {
    const needsReceiver = !transaction.receiverEmployee;
    const needsSender = !transaction.senderEmployee;
    // Already fully resolved (matched employees + status from server): keep as-is.
    if (!needsReceiver && !needsSender && transaction.receiverMatchStatus) return transaction;
    const receiver = needsReceiver ? buildNameMatchMeta(transaction.receiverName, employeeIndex) : null;
    const sender = needsSender ? buildNameMatchMeta(transaction.senderName, employeeIndex) : null;
    return {
      ...transaction,
      senderEmployee: transaction.senderEmployee || sender?.employee || null,
      receiverEmployee: transaction.receiverEmployee || receiver?.employee || null,
      receiverMatchStatus: transaction.receiverMatchStatus || (receiver ? receiver.status : (transaction.receiverEmployee ? 'matched' : undefined)),
      receiverMatchConfidence: transaction.receiverMatchConfidence ?? receiver?.confidence,
      receiverMatchSuggestion: transaction.receiverMatchSuggestion || receiver?.suggestion,
      senderMatchStatus: transaction.senderMatchStatus || (sender ? sender.status : (transaction.senderEmployee ? 'matched' : undefined)),
      senderMatchConfidence: transaction.senderMatchConfidence ?? sender?.confidence,
    };
  });
};

export const statusColor = (status) => {
  const normalized = normalizeName(status);
  if (normalized.includes('active')) return 'green';
  if (normalized.includes('closed') || normalized.includes('complete')) return 'blue';
  if (normalized.includes('pending')) return 'gold';
  if (normalized.includes('cancel') || normalized.includes('inactive')) return 'red';
  return 'default';
};

export const typeColor = (type) => {
  const normalized = normalizeName(type);
  if (normalized.includes('communication')) return 'cyan';
  if (normalized.includes('notice')) return 'volcano';
  if (normalized.includes('certificate')) return 'purple';
  return 'geekblue';
};

const findHeaderRow = (rows) => rows.findIndex((row) => {
  const normalized = row.map(normalizeHeader);
  return normalized.includes('iisno') && normalized.includes('receiver') && normalized.includes('sender');
});

const resolveColumnIndex = (headers, field) => {
  const normalizedHeaders = headers.map(normalizeHeader);
  const aliases = HEADER_ALIASES[field].map(normalizeHeader);
  return aliases.map((alias) => normalizedHeaders.indexOf(alias)).find((index) => index >= 0) ?? -1;
};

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

const cellValueToString = (v, defval = '') => {
  if (v === null || v === undefined) return defval;
  if (v instanceof Date) return v.toISOString();
  return String(v);
};

const worksheetToStringArrays = (sheet, defval = '') => {
  const rows = [];
  const maxCol = sheet.columnCount;
  sheet.eachRow({ includeEmpty: true }, (row) => {
    const arr = [];
    for (let c = 1; c <= maxCol; c++) {
      const v = extractCellValue(row.getCell(c), null);
      arr.push(cellValueToString(v, defval));
    }
    rows.push(arr);
  });
  return rows;
};

export const parseTransactionWorkbook = async (arrayBuffer, fileName, selectedSheets = []) => {
  const ExcelJS = await loadExcelJS();
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(arrayBuffer);
  const uploadedAt = new Date().toISOString();
  const parsedRows = [];
  const sheetNames = selectedSheets.length > 0 ? selectedSheets : workbook.worksheets.map((ws) => ws.name);

  sheetNames.forEach((sheetName) => {
    const sheet = workbook.getWorksheet(sheetName);
    if (!sheet) return;
    const sheetRows = worksheetToStringArrays(sheet, '');
    const headerRowIndex = findHeaderRow(sheetRows);
    if (headerRowIndex < 0) return;
    const headers = sheetRows[headerRowIndex];
    const columnIndex = Object.fromEntries(Object.keys(HEADER_ALIASES).map((field) => [field, resolveColumnIndex(headers, field)]));
    const getCell = (row, field) => columnIndex[field] >= 0 ? cleanCell(row[columnIndex[field]]) : '';

    sheetRows.slice(headerRowIndex + 1).forEach((row) => {
      const transactionNo = getCell(row, 'transactionNo');
      const receiverName = getCell(row, 'receiverName');
      const senderName = getCell(row, 'senderName');
      if (!transactionNo && !receiverName && !senderName) return;
      const transaction = {
        id: '',
        transactionNo,
        companyEmbId: getCell(row, 'companyEmbId'),
        companyName: getCell(row, 'companyName'),
        subject: getCell(row, 'subject'),
        type: toTitleCase(getCell(row, 'type')),
        status: toTitleCase(getCell(row, 'status')),
        senderName,
        receiverName,
        dateStarted: getCell(row, 'dateStarted'),
        workingDays: parseNumber(getCell(row, 'workingDays')),
        dateLastActed: getCell(row, 'dateLastActed'),
        daysFromLastActed: parseNumber(getCell(row, 'daysFromLastActed')),
        actionTaken: getCell(row, 'actionTaken'),
        remarks: getCell(row, 'remarks'),
        sheetName,
        sourceFile: fileName,
        uploadedAt
      };
      const lastActedNorm = normalizeIisDate(transaction.dateLastActed);
      const startedNorm = normalizeIisDate(transaction.dateStarted);
      // Canonical transaction date drives analytics windows & glitch detection.
      transaction.transactionDate = lastActedNorm.canonical || startedNorm.canonical || '';
      transaction.dateValid = Boolean(lastActedNorm.ok || startedNorm.ok);
      // Key on the normalized date so the same transaction re-uploaded in a
      // different date format collapses to one row instead of duplicating.
      transaction.id = simpleHash([
        transaction.transactionNo,
        transaction.senderName,
        transaction.receiverName,
        transaction.transactionDate || compactText(transaction.dateLastActed),
        transaction.actionTaken,
        transaction.remarks
      ]);
      parsedRows.push(transaction);
    });
  });

  return parsedRows;
};

export const getWorkbookSheetNames = async (arrayBuffer) => {
  const ExcelJS = await loadExcelJS();
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(arrayBuffer);
  return workbook.worksheets.map((ws) => ws.name);
};

export const sortTransactions = (rows) => [...rows].sort((left, right) => {
  const rightTime = parseDateTime(right.dateLastActed) || parseDateTime(right.dateStarted);
  const leftTime = parseDateTime(left.dateLastActed) || parseDateTime(left.dateStarted);
  return rightTime - leftTime;
});

export const getTransactionThreadKey = (transaction = {}) => {
  const normalizedNumber = normalizeName(transaction.transactionNo).replace(/\s+/g, '');
  if (normalizedNumber) return `iis:${normalizedNumber}`;
  return `fallback:${simpleHash([
    normalizeName(transaction.receiverEmployee?._id || transaction.receiverName),
    normalizeName(transaction.companyName),
    normalizeName(transaction.subject)
  ])}`;
};

export const buildReceiverGroups = (transactions) => {
  const groups = new Map();
  transactions.forEach((transaction) => {
    const key = transaction.receiverEmployee?._id || normalizeName(transaction.receiverName) || 'unassigned';
    if (!groups.has(key)) {
      groups.set(key, {
        key,
        receiverName: transaction.receiverEmployee?.name || transaction.receiverName || 'Unassigned Receiver',
        receiverEmployee: transaction.receiverEmployee || null,
        transactions: []
      });
    }
    groups.get(key).transactions.push(transaction);
  });

  return [...groups.values()].map((group) => {
    const threadMap = new Map();
    group.transactions.forEach((transaction) => {
      const threadKey = getTransactionThreadKey(transaction);
      if (!threadMap.has(threadKey)) threadMap.set(threadKey, { key: threadKey, records: [] });
      threadMap.get(threadKey).records.push(transaction);
    });
    const threads = [...threadMap.values()].map((thread) => ({
      ...thread,
      records: sortTransactions(thread.records),
      latest: sortTransactions(thread.records)[0]
    })).sort((left, right) => (parseDateTime(right.latest?.dateLastActed) || 0) - (parseDateTime(left.latest?.dateLastActed) || 0));
    const latest = sortTransactions(group.transactions)[0];
    const senders = [...new Set(group.transactions.map((transaction) => transaction.senderEmployee?.name || transaction.senderName).filter(Boolean))];
    const types = [...new Set(group.transactions.map((transaction) => transaction.type).filter(Boolean))];
    const statuses = [...new Set(group.transactions.map((transaction) => transaction.status).filter(Boolean))];
    const sourceFiles = [...new Set(group.transactions.map((transaction) => transaction.sourceFile).filter(Boolean))];
    const needsReview = group.transactions.some((transaction) => transaction.receiverMatchStatus === 'review' || transaction.receiverMatchStatus === 'unmatched');
    return { ...group, threads, latest, senders, types, statuses, sourceFiles, needsReview };
  }).sort((left, right) => (parseDateTime(right.latest?.dateLastActed) || 0) - (parseDateTime(left.latest?.dateLastActed) || 0));
};