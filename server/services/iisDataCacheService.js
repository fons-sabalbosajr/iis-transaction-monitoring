import IISTransaction from '../models/IISTransaction.js';
import IISPersonnel from '../models/IISPersonnel.js';
import {
  buildIisTransactionAnalytics,
  buildPersonnelIndex,
  findPersonnelMatch,
  normalizePersonKey,
  parseIisDateTime,
  selectLatestUploadBatch,
} from '../utils/iisTransactionAnalytics.js';

const CACHE_TTL_MS = 60 * 1000;

const TRANSACTION_CACHE_FIELDS = [
  'transactionKey', 'transactionNo', 'receiverName', 'receiverEmployee',
  'senderName', 'senderEmployee', 'type', 'status', 'sourceFile',
  'dateLastActed', 'dateStarted', 'daysFromLastActed', 'uploadedAt',
].join(' ');

let baseCache = null;
let baseRequest = null;
let analyticsCache = null;
let receiverGroupsCache = null;

const isFresh = (entry) => entry && Date.now() - entry.createdAt < CACHE_TTL_MS;
const cleanText = (value = '') => String(value || '').replace(/\s+/g, ' ').trim();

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
    if (row.type) group.types.add(row.type);
    if (row.status) group.statuses.add(row.status);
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