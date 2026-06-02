import IISTransaction from '../models/IISTransaction.js';
import IISPersonnel from '../models/IISPersonnel.js';
import IISMonitoringSummary from '../models/IISMonitoringSummary.js';
import { getMonitoringSourceConfig, MONITORING_SOURCE_MODES } from './monitoringSourceService.js';
import { loadDataVizMonitoringRows } from '../utils/excelHistoryUtils.js';
import {
  buildIisTransactionAnalytics,
  buildPersonnelIndex,
  findPersonnelMatch,
  normalizePersonKey,
  parseIisDateTime,
  selectLatestUploadBatch,
  toDateKey,
} from '../utils/iisTransactionAnalytics.js';

const CACHE_TTL_MS = 5 * 60 * 1000;
const EMPLOYEE_PROFILE_LIMIT = 1500;
const MAX_EMPLOYEE_PROFILE_CACHE_ENTRIES = 75;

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
let analyticsRequest = null;
let receiverGroupsCache = null;
let receiverGroupsRequest = null;
let personnelRowsCache = null;
let monitoringSummariesCache = null;
let monitoringSummariesRequest = null;
let employeeProfileCache = new Map();
let transactionMonitoringSummaryCache = null;
let transactionMonitoringSummaryRequest = null;
let dataCacheVersion = 0;
let dataSetupStatus = {
  running: false,
  process: 'Ready',
  step: 'idle',
  startedAt: null,
  endedAt: null,
  expectedTransactions: 0,
  expectedPersonnel: 0,
  loadedTransactions: 0,
  loadedPersonnel: 0,
};

const isFresh = (entry) => entry && Date.now() - entry.createdAt < CACHE_TTL_MS;
const updateDataSetupStatus = (patch = {}) => {
  dataSetupStatus = { ...dataSetupStatus, ...patch, updatedAt: Date.now() };
  return dataSetupStatus;
};
export const getIisDataCacheStatus = () => ({
  ...dataSetupStatus,
  dataCacheVersion,
  cacheReady: Boolean(isFresh(baseCache) && isFresh(analyticsCache)),
  baseCacheReady: Boolean(isFresh(baseCache)),
  analyticsCacheReady: Boolean(isFresh(analyticsCache)),
});
const cleanText = (value = '') => String(value || '').replace(/\s+/g, ' ').trim();
const normalizeLooseText = (value = '') => cleanText(value).toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
const looseTokens = (value = '') => normalizeLooseText(value).split(' ').filter((token) => token.length >= 2);
const escapeRegex = (value = '') => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const looseTokenRegex = (token) => new RegExp(escapeRegex(token), 'i');

const pruneEmployeeProfileCache = () => {
  const now = Date.now();
  for (const [key, entry] of employeeProfileCache.entries()) {
    if (!entry || now - entry.createdAt >= CACHE_TTL_MS) {
      employeeProfileCache.delete(key);
    }
  }
  while (employeeProfileCache.size > MAX_EMPLOYEE_PROFILE_CACHE_ENTRIES) {
    const oldestKey = employeeProfileCache.keys().next().value;
    if (!oldestKey) break;
    employeeProfileCache.delete(oldestKey);
  }
};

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
  dataCacheVersion += 1;
  baseCache = null;
  baseRequest = null;
  analyticsCache = null;
  analyticsRequest = null;
  receiverGroupsCache = null;
  receiverGroupsRequest = null;
  personnelRowsCache = null;
  monitoringSummariesCache = null;
  monitoringSummariesRequest = null;
  employeeProfileCache = new Map();
  transactionMonitoringSummaryCache = null;
  transactionMonitoringSummaryRequest = null;
};

export const getIisDataCacheVersion = () => dataCacheVersion;

const getBaseData = async ({ allowStale = true } = {}) => {
  if (isFresh(baseCache)) {
    updateDataSetupStatus({
      running: false,
      process: 'Data cache is ready',
      step: 'ready',
      endedAt: dataSetupStatus.endedAt || Date.now(),
      loadedTransactions: baseCache.value.transactions?.length || dataSetupStatus.loadedTransactions || 0,
      loadedPersonnel: baseCache.value.personnel?.length || dataSetupStatus.loadedPersonnel || 0,
    });
    return baseCache.value;
  }
  if (!baseRequest) {
    const startedAt = Date.now();
    updateDataSetupStatus({
      running: true,
      process: 'Counting IIS records before loading',
      step: 'counting',
      startedAt,
      endedAt: null,
      loadedTransactions: 0,
      loadedPersonnel: 0,
    });
    IISTransaction.countDocuments({}).maxTimeMS(10000)
      .then((count) => updateDataSetupStatus({ expectedTransactions: count }))
      .catch(() => {});
    IISPersonnel.countDocuments({}).maxTimeMS(10000)
      .then((count) => updateDataSetupStatus({ expectedPersonnel: count }))
      .catch(() => {});

    updateDataSetupStatus({
      process: 'Loading IIS transactions and personnel records',
      step: 'loading-records',
    });
    baseRequest = Promise.all([
      IISTransaction.find({}).select(TRANSACTION_CACHE_FIELDS).lean().maxTimeMS(20000),
      IISPersonnel.find({}).lean().maxTimeMS(10000),
    ])
      .then(([transactions, personnel]) => {
        const value = { transactions, personnel };
        baseCache = { value, createdAt: Date.now() };
        updateDataSetupStatus({
          running: true,
          process: 'Calculating IIS dashboard analytics',
          step: 'calculating-analytics',
          expectedTransactions: dataSetupStatus.expectedTransactions || transactions.length,
          expectedPersonnel: dataSetupStatus.expectedPersonnel || personnel.length,
          loadedTransactions: transactions.length,
          loadedPersonnel: personnel.length,
        });
        return value;
      })
      .catch((error) => {
        updateDataSetupStatus({
          running: false,
          process: 'Data setup failed',
          step: 'error',
          endedAt: Date.now(),
          error: error?.message || 'Unable to load IIS data cache.',
        });
        throw error;
      })
      .finally(() => {
        baseRequest = null;
      });
  }
  if (allowStale && baseCache) {
    baseRequest.catch(() => {});
    return baseCache.value;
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

export const getCachedIisAnalytics = async ({ allowStale = true, waitForFresh = true } = {}) => {
  if (isFresh(analyticsCache)) return analyticsCache.value;
  const refresh = () => getBaseData({ allowStale: false }).then(({ transactions, personnel }) => {
    updateDataSetupStatus({
      running: true,
      process: 'Grouping transactions, sections, trends, and pending totals',
      step: 'building-analytics',
      loadedTransactions: transactions.length,
      loadedPersonnel: personnel.length,
    });
    const value = buildIisTransactionAnalytics(transactions, personnel);
    analyticsCache = { value, createdAt: Date.now() };
    updateDataSetupStatus({
      running: false,
      process: 'IIS dashboard data is ready',
      step: 'ready',
      endedAt: Date.now(),
      loadedTransactions: transactions.length,
      loadedPersonnel: personnel.length,
    });
    return value;
  }).finally(() => {
    analyticsRequest = null;
  });
  if (!analyticsRequest) analyticsRequest = refresh();
  if (allowStale && analyticsCache) {
    analyticsRequest.catch(() => {});
    return analyticsCache.value;
  }
  if (!waitForFresh) {
    analyticsRequest.catch(() => {});
    return null;
  }
  return analyticsRequest;
};

export const getCachedReceiverGroups = async () => {
  if (isFresh(receiverGroupsCache)) return receiverGroupsCache.value;
  const refresh = () => getBaseData({ allowStale: false }).then(({ transactions, personnel }) => {
    const latestBatch = selectLatestUploadBatch(transactions);
    const value = buildReceiverGroups(latestBatch.rows.length ? latestBatch.rows : transactions, personnel);
    receiverGroupsCache = { value, createdAt: Date.now() };
    return value;
  }).finally(() => {
    receiverGroupsRequest = null;
  });
  if (!receiverGroupsRequest) receiverGroupsRequest = refresh();
  if (receiverGroupsCache) {
    receiverGroupsRequest.catch(() => {});
    return receiverGroupsCache.value;
  }
  return receiverGroupsRequest;
};

export const getCachedEmployeeTransactionProfile = async ({ employeeId = '', employeeName = '' } = {}) => {
  const cacheKey = `${employeeId || ''}:${normalizeLooseText(employeeName)}`;
  const cached = employeeProfileCache.get(cacheKey);
  if (isFresh(cached)) {
    employeeProfileCache.delete(cacheKey);
    employeeProfileCache.set(cacheKey, cached);
    return cached.value;
  }
  if (cached) employeeProfileCache.delete(cacheKey);

  const personnel = await getCachedPersonnelRows();
  const personnelIndex = buildPersonnelIndex(personnel);
  const employee = employeeId
    ? personnel.find((row) => String(row._id) === String(employeeId))
    : findPersonnelMatch(employeeName, null, personnelIndex);
  const targetName = employee?.name || employeeName;
  const targetTokens = looseTokens(targetName);
  const targetKey = employee?._id ? String(employee._id) : normalizePersonKey(targetName);

  const targetIdentityKeys = [
    employee?._id,
    employee?.embId,
    employee?.hrpmsId,
  ].map((value) => cleanText(value)).filter(Boolean);
  const exactNameRegex = targetName ? new RegExp(`^${escapeRegex(targetName)}$`, 'i') : null;
  const candidateFilter = {
    $or: [
      ...targetIdentityKeys.flatMap((value) => ([
        { 'receiverEmployee._id': value },
        { 'receiverEmployee.embId': value },
      ])),
      ...(exactNameRegex ? [
        { 'receiverEmployee.name': exactNameRegex },
        { receiverName: exactNameRegex },
      ] : []),
      ...(!employee?._id && targetTokens.length >= 2
        ? [{ $and: targetTokens.slice(0, 4).map((token) => ({ receiverName: looseTokenRegex(token) })) }]
        : []),
    ],
  };
  const hasCandidateFilter = candidateFilter.$or.length > 0;
  const candidateRows = hasCandidateFilter
    ? await IISTransaction.find(candidateFilter)
      .select(TRANSACTION_CACHE_FIELDS)
      .sort({ uploadedAt: -1, updatedAt: -1 })
      .limit(EMPLOYEE_PROFILE_LIMIT)
      .lean()
      .maxTimeMS(8000)
    : [];

  const matchedRows = candidateRows.filter((row) => {
    const receiverEmployeeId = row.receiverEmployee?._id ? String(row.receiverEmployee._id) : '';
    if (employee?._id && receiverEmployeeId === String(employee._id)) return true;
    if (employee?.embId && row.receiverEmployee?.embId === employee.embId) return true;
    if (targetName && normalizeLooseText(row.receiverEmployee?.name) === normalizeLooseText(targetName)) return true;
    if (targetName && normalizeLooseText(row.receiverName) === normalizeLooseText(targetName)) return true;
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
  pruneEmployeeProfileCache();
  return value;
};

const rowSummaryKey = (row = {}) => row.summaryKey || normalizePersonKey(row.employeeName || row.receiverName);

const mergeMonitoringRows = (baseRows = [], liveRows = []) => {
  const rowMap = new Map();
  const addRows = (rows, source) => {
    rows.forEach((row) => {
      const key = rowSummaryKey(row);
      if (!key) return;
      if (!rowMap.has(key)) {
        rowMap.set(key, {
          summaryKey: key,
          embId: '',
          employeeName: row.employeeName || row.receiverName || 'Unassigned Receiver',
          employeeType: '',
          division: 'Unassigned',
          section: 'Unassigned',
          status: '',
          matchedPersonnel: false,
          pendingHistory: [],
          averageDaysFromLastActed: 0,
          source,
        });
      }
      const target = rowMap.get(key);
      target.embId ||= row.embId || '';
      target.employeeName = target.employeeName || row.employeeName || row.receiverName || 'Unassigned Receiver';
      target.employeeType ||= row.employeeType || '';
      target.division = target.division && target.division !== 'Unassigned' ? target.division : row.division || target.division;
      target.section = target.section && target.section !== 'Unassigned' ? target.section : row.section || target.section;
      target.status ||= row.status || '';
      target.matchedPersonnel = Boolean(target.matchedPersonnel || row.matchedPersonnel);
      if (source === 'iis-data' || !target.averageDaysFromLastActed) {
        target.averageDaysFromLastActed = Number(row.averageDaysFromLastActed || target.averageDaysFromLastActed || 0);
      }
      target.pendingHistory.push(...(Array.isArray(row.pendingHistory) ? row.pendingHistory : []));
      if (!String(target.source || '').split('+').includes(source)) {
        target.source = target.source ? `${target.source}+${source}` : source;
      }
    });
  };

  addRows(baseRows, 'summary');
  addRows(liveRows, 'iis-data');

  return [...rowMap.values()].map((row) => {
    const historyByDate = new Map();
    row.pendingHistory.forEach((entry) => {
      if (!entry?.date) return;
      const time = new Date(entry.date).getTime();
      if (!time || Number.isNaN(time)) return;
      const key = toDateKey(time);
      const count = entry.count === null || entry.count === undefined ? null : Number(entry.count || 0);
      const current = historyByDate.get(key);
      if (current && count !== null && Number(current.count || 0) >= count) return;
      historyByDate.set(key, {
        date: new Date(time).toISOString(),
        label: entry.label || new Date(time).toLocaleDateString('en-US', { month: 'short', day: '2-digit', year: 'numeric', timeZone: 'UTC' }),
        count,
      });
    });
    const pendingHistory = [...historyByDate.values()].sort((left, right) => new Date(left.date) - new Date(right.date));
    const countedHistory = pendingHistory.filter((entry) => entry.count !== null && entry.count !== undefined);
    const latest = countedHistory[countedHistory.length - 1] || null;
    const previous = countedHistory[countedHistory.length - 2] || null;
    return {
      ...row,
      pendingHistory,
      latestPendingDate: latest?.date || null,
      latestPendingLabel: latest?.label || '',
      latestPendingCount: latest?.count ?? 0,
      previousPendingCount: previous?.count ?? 0,
    };
  }).sort((left, right) => right.latestPendingCount - left.latestPendingCount || left.employeeName.localeCompare(right.employeeName));
};

const buildTransactionMonitoringSummary = async () => {
  const sourceConfig = await getMonitoringSourceConfig();
  const storedRows = await getCachedMonitoringSummaries();
  const dataViz = storedRows.length ? null : await loadDataVizMonitoringRows();
  const baseRows = storedRows.length ? storedRows : (dataViz.rows || []);
  const baseSource = storedRows.length ? 'monitoring-summary' : (dataViz.rows?.length ? 'summary.xlsx' : 'empty');
  const analytics = await getCachedIisAnalytics().catch(() => null);
  const liveRows = Array.isArray(analytics?.monitoringRows) ? analytics.monitoringRows : [];

  if (sourceConfig.mode === MONITORING_SOURCE_MODES.IIS && liveRows.length) {
    return { data: liveRows, source: 'iis-data', latestWindow: analytics.currentWindow };
  }
  if (baseRows.length && liveRows.length) {
    return { data: mergeMonitoringRows(baseRows, liveRows), source: `${baseSource}+iis-data`, latestWindow: analytics.currentWindow };
  }
  if (baseRows.length) return { data: baseRows, source: baseSource };
  if (liveRows.length) return { data: liveRows, source: 'iis-data', latestWindow: analytics.currentWindow };
  return { data: [], source: 'empty' };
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
