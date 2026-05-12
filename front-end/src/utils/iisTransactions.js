import ExcelJS from 'exceljs';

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

export const normalizeName = (value = '') => String(value).toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();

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

export const parseDateTime = (value) => {
  const text = compactText(value);
  if (!text) return 0;
  const timestamp = Date.parse(text);
  return Number.isNaN(timestamp) ? 0 : timestamp;
};

export const formatDateTime = (value) => {
  const timestamp = parseDateTime(value);
  if (!timestamp) return compactText(value) || '-';
  return new Date(timestamp).toLocaleString();
};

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
  normalized: normalizeName(employee.name),
  tokens: normalizeName(employee.name).split(' ').filter((token) => token.length > 1)
}));

const findEmployeeByName = (name, employeeIndex) => {
  const normalized = normalizeName(name);
  if (!normalized) return null;
  const exact = employeeIndex.find((entry) => entry.normalized === normalized);
  if (exact) return exact.employee;
  const tokens = normalized.split(' ').filter((token) => token.length > 1);
  if (tokens.length === 0) return null;
  let best = null;
  let bestScore = 0;
  employeeIndex.forEach((entry) => {
    const matched = tokens.filter((token) => entry.tokens.includes(token)).length;
    const score = matched / Math.max(tokens.length, entry.tokens.length || 1);
    if (score > bestScore) {
      best = entry.employee;
      bestScore = score;
    }
  });
  return bestScore >= 0.66 ? best : null;
};

export const attachEmployeeMatches = (transaction, employees) => {
  const employeeIndex = buildEmployeeIndex(employees);
  return {
    ...transaction,
    senderEmployee: compactEmployee(findEmployeeByName(transaction.senderName, employeeIndex)),
    receiverEmployee: compactEmployee(findEmployeeByName(transaction.receiverName, employeeIndex))
  };
};

export const attachTransactionsEmployeeMatches = (transactions = [], employees = []) => {
  const employeeIndex = buildEmployeeIndex(employees);
  return transactions.map((transaction) => ({
    ...transaction,
    senderEmployee: transaction.senderEmployee || compactEmployee(findEmployeeByName(transaction.senderName, employeeIndex)),
    receiverEmployee: transaction.receiverEmployee || compactEmployee(findEmployeeByName(transaction.receiverName, employeeIndex))
  }));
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
      transaction.id = simpleHash([transaction.transactionNo, transaction.senderName, transaction.receiverName, transaction.dateLastActed, transaction.actionTaken, transaction.remarks]);
      parsedRows.push(transaction);
    });
  });

  return parsedRows;
};

export const getWorkbookSheetNames = async (arrayBuffer) => {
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
    return { ...group, threads, latest, senders, types, statuses, sourceFiles };
  }).sort((left, right) => (parseDateTime(right.latest?.dateLastActed) || 0) - (parseDateTime(left.latest?.dateLastActed) || 0));
};