import IISTransaction from '../models/IISTransaction.js';
import IISPersonnel from '../models/IISPersonnel.js';
import IISMonitoringSummary from '../models/IISMonitoringSummary.js';
import { loadDataVizMonitoringRows, loadWeeklyHistory } from '../utils/excelHistoryUtils.js';
import {
  buildIisTransactionAnalytics,
  buildPersonnelIndex,
  findPersonnelMatch,
  mergeMonitoringRowsWithUploadBatch,
  normalizePersonKey,
  parseIisDateTime,
  selectLatestUploadBatch,
  shouldUseLatestUploadBatch,
} from '../utils/iisTransactionAnalytics.js';

const CACHE_TTL_MS = 5 * 60 * 1000;

const TRANSACTION_CACHE_FIELDS = [
  'transactionKey', 'transactionNo', 'companyEmbId', 'companyName', 'subject',
  'receiverName', 'receiverEmployee', 'senderName', 'senderEmployee',
  'type', 'status', 'sourceFile', 'workingDays', 'actionTaken', 'remarks',
  'sheetName',
  'dateLastActed', 'dateStarted', 'daysFromLastActed', 'uploadedAt',
].join(' ');

let baseCache = null;
let baseRequest = null;
let analyticsCache = null;
let receiverGroupsCache = null;
let personnelRowsCache = null;
let monitoringSummariesCache = null;
let monitoringSummariesRequest = null;
let employeeProfileCache = new Map();
let transactionMonitoringSummaryCache = null;
let transactionMonitoringSummaryRequest = null;

const isFresh = (entry) => entry && Date.now() - entry.createdAt < CACHE_TTL_MS;
const cleanText = (value = '') => String(value || '').replace(/\s+/g, ' ').trim();
const normalizeLooseText = (value = '') => cleanText(value).toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
const looseTokens = (value = '') => normalizeLooseText(value).split(' ').filter((token) => token.length >= 2);

const compactEmployee = (employee) => employee ? {
  _id: String(employee._id),
  embId: employee.embId || '',
  name: employee.name || '',
  employeeType: employee.employeeType || '',
  division: employee.division || '',
  section: employee.section || '',
  status: employee.status || '',
} : null;

export const invalidateIisDataCache = () => {
  baseCache = null;
  baseRequest = null;
  analyticsCache = null;
  receiverGroupsCache = null;
  personnelRowsCache = null;
  monitoringSummariesCache = null;
  monitoringSummariesRequest = null;
  employeeProfileCache = new Map();
  transactionMonitoringSummaryCache = null;
  transactionMonitoringSummaryRequest = null;
};

const getBaseData = async () => {
  if (isFresh(baseCache)) return baseCache.value;
  if (!baseRequest) {
    baseRequest = Promise.all([
      IISTransaction.find({}).select(TRANSACTION_CACHE_FIELDS).lean().maxTimeMS(20000),
      IISPersonnel.find({}).lean().maxTimeMS(10000),
    ])
      .then(([transactions, personnel]) => {
        const value = { transactions, personnel };
        baseCache = { value, createdAt: Date.now() };
        return value;
      })
      .finally(() => {
        baseRequest = null;
      });
  }
  return baseRequest;
};

const buildReceiverGroups = (transactions, personnel) => {
  const personnelIndex = buildPersonnelIndex(personnel);
  const groupMap = new Map();

  transactions.forEach((row) => {
    const rawReceiverName = cleanText(row.receiverName) || 'Unassigned Receiver';
    const matchedEmployee = findPersonnelMatch(rawReceiverName, row.receiverEmployee, personnelIndex);
    const employee = compactEmployee(matchedEmployee || row.receiverEmployee);
    const key = employee?._id || normalizePersonKey(rawReceiverName) || 'unassigned';

    if (!groupMap.has(key)) {
      groupMap.set(key, {
        key,
        receiverName: employee?.name || rawReceiverName,
        receiverEmployee: employee,
        rawReceiverNames: new Set(),
        senders: new Set(),
        types: new Set(),
        statuses: new Set(),
        typeCounts: new Map(),
        statusCounts: new Map(),
        sourceFiles: new Set(),
        threadKeys: new Set(),
        rowCount: 0,
        daysTotal: 0,
        latestTime: 0,
        latest: null,
        transactions: [],
        threads: [],
      });
    }

    const group = groupMap.get(key);
    group.rawReceiverNames.add(rawReceiverName);
    if (!group.receiverEmployee && employee) group.receiverEmployee = employee;
    if (employee?.name) group.receiverName = employee.name;
    if (row.senderEmployee?.name || row.senderName) group.senders.add(row.senderEmployee?.name || row.senderName);
    if (row.type) {
      group.types.add(row.type);
      group.typeCounts.set(row.type, (group.typeCounts.get(row.type) || 0) + 1);
    }
    if (row.status) {
      group.statuses.add(row.status);
      group.statusCounts.set(row.status, (group.statusCounts.get(row.status) || 0) + 1);
    }
    if (row.sourceFile) group.sourceFiles.add(row.sourceFile);
    group.threadKeys.add(row.transactionNo || row.transactionKey || `${rawReceiverName}:${group.rowCount}`);
    group.rowCount += 1;

    const days = Number(row.daysFromLastActed);
    group.daysTotal += Number.isFinite(days) ? days : 0;

    const latestTime = parseIisDateTime(row.dateLastActed || row.dateStarted);
    if (latestTime >= group.latestTime) {
      group.latestTime = latestTime;
      group.latest = {
        dateLastActed: row.dateLastActed || '',
        dateStarted: row.dateStarted || '',
      };
    }
  });

  return [...groupMap.values()]
    .map((group) => ({
      ...group,
      rawReceiverNames: [...group.rawReceiverNames],
      senders: [...group.senders],
      types: [...group.types],
      statuses: [...group.statuses],
      typeCounts: Object.fromEntries(group.typeCounts),
      statusCounts: Object.fromEntries(group.statusCounts),
      sourceFiles: [...group.sourceFiles],
      threadCount: group.threadKeys.size,
      avgDays: group.rowCount ? Number((group.daysTotal / group.rowCount).toFixed(1)) : 0,
      threadKeys: undefined,
      daysTotal: undefined,
    }))
    .sort((left, right) => right.latestTime - left.latestTime);
};

export const getCachedIisAnalytics = async () => {
  if (isFresh(analyticsCache)) return analyticsCache.value;
  const { transactions, personnel } = await getBaseData();
  const value = buildIisTransactionAnalytics(transactions, personnel);
  analyticsCache = { value, createdAt: Date.now() };
  return value;
};

export const getCachedReceiverGroups = async () => {
  if (isFresh(receiverGroupsCache)) return receiverGroupsCache.value;
  const { transactions, personnel } = await getBaseData();
  const latestBatch = selectLatestUploadBatch(transactions);
  const value = buildReceiverGroups(latestBatch.rows.length ? latestBatch.rows : transactions, personnel);
  receiverGroupsCache = { value, createdAt: Date.now() };
  return value;
};

export const getCachedEmployeeTransactionProfile = async ({ employeeId = '', employeeName = '' } = {}) => {
  const cacheKey = `${employeeId || ''}:${normalizeLooseText(employeeName)}`;
  const cached = employeeProfileCache.get(cacheKey);
  if (isFresh(cached)) return cached.value;

  const { transactions, personnel } = await getBaseData();
  const personnelIndex = buildPersonnelIndex(personnel);
  const employee = employeeId
    ? personnel.find((row) => String(row._id) === String(employeeId))
    : findPersonnelMatch(employeeName, null, personnelIndex);
  const targetName = employee?.name || employeeName;
  const targetTokens = looseTokens(targetName);
  const targetKey = employee?._id ? String(employee._id) : normalizePersonKey(targetName);

  const matchedRows = transactions.filter((row) => {
    const receiverEmployeeId = row.receiverEmployee?._id ? String(row.receiverEmployee._id) : '';
    if (employee?._id && receiverEmployeeId === String(employee._id)) return true;
    const matchedEmployee = findPersonnelMatch(row.receiverName, row.receiverEmployee, personnelIndex);
    if (employee?._id && matchedEmployee?._id && String(matchedEmployee._id) === String(employee._id)) return true;
    if (!targetTokens.length) return false;
    const receiver = normalizeLooseText(row.receiverName || row.receiverEmployee?.name);
    return targetTokens.every((token) => receiver.includes(token));
  });

  const seen = new Map();
  matchedRows.forEach((row) => {
    const key = row._id || row.transactionKey || `${row.transactionNo || ''}:${row.receiverName || ''}:${row.dateLastActed || row.uploadedAt || ''}`;
    seen.set(String(key), row);
  });
  const rows = [...seen.values()].sort((left, right) =>
    parseIisDateTime(right.dateLastActed || right.dateStarted || right.uploadedAt) -
    parseIisDateTime(left.dateLastActed || left.dateStarted || left.uploadedAt)
  );

  const typeCounts = new Map();
  const statusCounts = new Map();
  const receiverNames = new Set();
  const threadKeys = new Set();
  let daysTotal = 0;
  let daysCount = 0;
  rows.forEach((row) => {
    if (row.receiverName) receiverNames.add(row.receiverName);
    if (row.type) typeCounts.set(row.type, (typeCounts.get(row.type) || 0) + 1);
    if (row.status) statusCounts.set(row.status, (statusCounts.get(row.status) || 0) + 1);
    threadKeys.add(row.transactionNo || row.transactionKey || `${row.receiverName}:${threadKeys.size}`);
    const days = Number(row.daysFromLastActed);
    if (Number.isFinite(days)) {
      daysTotal += days;
      daysCount += 1;
    }
  });

  const value = {
    employee: compactEmployee(employee) || { _id: '', name: targetName, embId: '', division: '', section: '', status: '' },
    group: rows.length ? {
      key: targetKey || targetName,
      receiverName: targetName || rows[0]?.receiverName || 'Unassigned Receiver',
      receiverEmployee: compactEmployee(employee),
      rawReceiverNames: [...receiverNames],
      rowCount: rows.length,
      threadCount: threadKeys.size,
      avgDays: daysCount ? Number((daysTotal / daysCount).toFixed(1)) : 0,
      types: [...typeCounts.keys()],
      statuses: [...statusCounts.keys()],
      typeCounts: Object.fromEntries(typeCounts),
      statusCounts: Object.fromEntries(statusCounts),
    } : null,
    transactions: rows,
    cachedAt: new Date().toISOString(),
  };

  employeeProfileCache.set(cacheKey, { value, createdAt: Date.now() });
  return value;
};

const latestUploadWins = async (analytics, dataViz = null) => {
  const weeklyHistory = await loadWeeklyHistory();
  const workbookLatestTime = new Date(dataViz?.latestDate || weeklyHistory.snapshots.at(-1)?.date || 0).getTime();
  return shouldUseLatestUploadBatch(analytics, weeklyHistory.latestTotal, workbookLatestTime);
};

const buildTransactionMonitoringSummary = async () => {
  const [dataViz, analytics] = await Promise.all([
    loadDataVizMonitoringRows(),
    getCachedIisAnalytics(),
  ]);
  if (await latestUploadWins(analytics, dataViz)) {
    return {
      data: mergeMonitoringRowsWithUploadBatch(dataViz.rows || [], analytics.monitoringRows || [], analytics.latestUploadBatch),
      source: 'latest-upload',
      latestUploadBatch: analytics.latestUploadBatch,
    };
  }
  if (dataViz.rows?.length) return { data: dataViz.rows, source: 'summary.xlsx' };
  return { data: analytics.monitoringRows, source: 'transactions' };
};

export const getCachedTransactionMonitoringSummary = async () => {
  if (isFresh(transactionMonitoringSummaryCache)) return transactionMonitoringSummaryCache.value;
  if (!transactionMonitoringSummaryRequest) {
    transactionMonitoringSummaryRequest = buildTransactionMonitoringSummary()
      .then((value) => {
        transactionMonitoringSummaryCache = { value, createdAt: Date.now() };
        return value;
      })
      .finally(() => {
        transactionMonitoringSummaryRequest = null;
      });
  }
  return transactionMonitoringSummaryRequest;
};

export const getCachedPersonnelRows = async () => {
  if (isFresh(personnelRowsCache)) return personnelRowsCache.value;
  const rows = await IISPersonnel.find().sort({ embId: 1, name: 1 }).lean().maxTimeMS(10000);
  personnelRowsCache = { value: rows, createdAt: Date.now() };
  return rows;
};

export const getCachedMonitoringSummaries = async () => {
  if (isFresh(monitoringSummariesCache)) return monitoringSummariesCache.value;
  if (!monitoringSummariesRequest) {
    monitoringSummariesRequest = IISMonitoringSummary.find()
      .sort({ employeeName: 1 })
      .lean()
      .maxTimeMS(10000)
      .then((rows) => {
        monitoringSummariesCache = { value: rows, createdAt: Date.now() };
        return rows;
      })
      .finally(() => {
        monitoringSummariesRequest = null;
      });
  }
  return monitoringSummariesRequest;
};
