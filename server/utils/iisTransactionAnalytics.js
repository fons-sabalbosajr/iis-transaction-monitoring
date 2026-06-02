export const TRANSACTION_ANALYTICS_FIELDS = [
  'receiverName',
  'receiverEmployee',
  'dateLastActed',
  'daysFromLastActed',
  'uploadedAt',
].join(' ');

const MS_PER_DAY = 86400000;
const UPLOAD_WAVE_MAX_GAP_MS = 2 * 60 * 60 * 1000;
const MIN_UPLOAD_BATCH_BASELINE_RATIO = 0.85;
const PARTIAL_UPLOAD_WINDOW_RATIO = 0.5;
const MONTHLY_TREND_START_TIME = Date.UTC(2025, 9, 1);
const MONTHLY_TREND_START_KEY = '2025-10';
const EXCLUDED_WEEK_END_KEYS = new Set(['2026-04-02', '2026-04-09']);

const cleanText = (value = '') => String(value || '').replace(/\s+/g, ' ').trim();

export const normalizePersonKey = (value = '') =>
  cleanText(value).toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();

const normalizeIdentity = (value = '') => normalizePersonKey(value).replace(/\s+/g, '');

const toNumber = (value) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
};

const rowPersonKey = (row = {}) => row.summaryKey || normalizePersonKey(row.employeeName || row.receiverName);

const mergeRowsByPersonKey = (rows = []) => {
  const map = new Map();
  rows.forEach((row) => {
    const key = rowPersonKey(row);
    if (!key) return;
    if (!map.has(key)) {
      map.set(key, {
        ...row,
        summaryKey: key,
        pendingHistory: [],
        latestPendingCount: 0,
        previousPendingCount: 0,
      });
    }
    const target = map.get(key);
    target.embId ||= row.embId || '';
    target.employeeName = target.employeeName || row.employeeName || row.receiverName || 'Unassigned Receiver';
    target.employeeType ||= row.employeeType || '';
    target.division = target.division && target.division !== 'Unassigned' ? target.division : row.division || target.division;
    target.section = target.section && target.section !== 'Unassigned' ? target.section : row.section || target.section;
    target.status ||= row.status || '';
    target.matchedPersonnel = Boolean(target.matchedPersonnel || row.matchedPersonnel);
    target.averageDaysFromLastActed = Math.max(toNumber(target.averageDaysFromLastActed), toNumber(row.averageDaysFromLastActed));
    target.pendingHistory.push(...(Array.isArray(row.pendingHistory) ? row.pendingHistory : []));
  });

  return [...map.values()].map((row) => {
    const historyByDate = new Map();
    row.pendingHistory.forEach((entry) => {
      if (!entry?.date) return;
      const time = new Date(entry.date).getTime();
      if (!time || Number.isNaN(time)) return;
      const key = toDateKey(time);
      const count = Number(entry.count || 0);
      const current = historyByDate.get(key);
      if (current && Number(current.count || 0) >= count) return;
      historyByDate.set(key, {
        date: new Date(time).toISOString(),
        label: entry.label || formatUtcDateLabel(time),
        count,
      });
    });
    const pendingHistory = [...historyByDate.values()]
      .sort((left, right) => new Date(left.date) - new Date(right.date));
    const latest = pendingHistory[pendingHistory.length - 1] || null;
    const previous = pendingHistory[pendingHistory.length - 2] || null;
    return {
      ...row,
      pendingHistory,
      latestPendingDate: latest?.date || row.latestPendingDate || null,
      latestPendingLabel: latest?.label || row.latestPendingLabel || '',
      latestPendingCount: latest?.count ?? toNumber(row.latestPendingCount),
      previousPendingCount: previous?.count ?? toNumber(row.previousPendingCount),
    };
  });
};

const readPath = (source, path) =>
  path.split('.').reduce((current, part) => {
    if (!current || typeof current !== 'object') return undefined;
    if (current[part] !== undefined) return current[part];
    const normalizedPart = normalizeIdentity(part);
    const matchedKey = Object.keys(current).find((key) => normalizeIdentity(key) === normalizedPart);
    return matchedKey ? current[matchedKey] : undefined;
  }, source);

const readFirst = (source, paths) => {
  for (const path of paths) {
    const value = readPath(source, path);
    if (value !== undefined && value !== null && cleanText(value)) return cleanText(value);
  }
  return '';
};

const personnelIdentityValues = (employee = {}) => [
  employee.embId,
  employee.hrpmsId,
  employee.name,
  readFirst(employee.hrpmsData, ['_id', 'empId', 'empNo', 'employeeId', 'employee_id', 'idNo', 'iisTransactionNo']),
  readFirst(employee.hrpmsData, ['name', 'fullName', 'full_name', 'employeeName', 'employee_name']),
].filter(Boolean);

export const buildPersonnelIndex = (personnel = []) => {
  const index = personnel.map((employee) => {
    const identityValues = personnelIdentityValues(employee);
    const normalizedName = normalizePersonKey(employee.name);
    return {
      employee,
      identityKeys: identityValues.map(normalizeIdentity).filter(Boolean),
      normalizedNames: identityValues.map(normalizePersonKey).filter(Boolean),
      tokens: normalizedName.split(' ').filter((token) => token.length > 1),
    };
  });
  index.identityMap = new Map();
  index.nameMap = new Map();
  index.forEach((entry) => {
    entry.identityKeys.forEach((key) => {
      if (key && !index.identityMap.has(key)) index.identityMap.set(key, entry.employee);
    });
    entry.normalizedNames.forEach((name) => {
      if (name && !index.nameMap.has(name)) index.nameMap.set(name, entry.employee);
    });
  });
  return index;
};

export const findPersonnelMatch = (name, embeddedEmployee, personnelIndex) => {
  const rowIdentityKeys = [
    embeddedEmployee?.embId,
    embeddedEmployee?._id,
    embeddedEmployee?.name,
    name,
  ].map(normalizeIdentity).filter(Boolean);

  const identityMap = personnelIndex.identityMap;
  if (identityMap) {
    for (const key of rowIdentityKeys) {
      const employee = identityMap.get(key);
      if (employee) return employee;
    }
  }

  const identityMatch = personnelIndex.find((entry) =>
    rowIdentityKeys.some((key) => entry.identityKeys.includes(key))
  );
  if (identityMatch) return identityMatch.employee;

  const normalizedName = normalizePersonKey(name || embeddedEmployee?.name);
  const nameMatch = personnelIndex.nameMap?.get(normalizedName);
  if (nameMatch) return nameMatch;

  const exactNameMatch = personnelIndex.find((entry) => entry.normalizedNames.includes(normalizedName));
  if (exactNameMatch) return exactNameMatch.employee;

  const rowTokens = normalizedName.split(' ').filter((token) => token.length > 1);
  if (rowTokens.length === 0) return null;

  let best = null;
  let bestScore = 0;
  personnelIndex.forEach((entry) => {
    const matched = rowTokens.filter((token) => entry.tokens.includes(token)).length;
    const score = matched / Math.max(rowTokens.length, entry.tokens.length || 1);
    if (score > bestScore) {
      best = entry.employee;
      bestScore = score;
    }
  });

  return bestScore >= 0.58 ? best : null;
};

export const parseIisDateTime = (value) => {
  const text = cleanText(value);
  if (!text) return 0;

  const iso = text.match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (iso) return Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));

  const numeric = text.match(/\b(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})\b/);
  if (numeric) {
    let month = Number(numeric[1]);
    let day = Number(numeric[2]);
    let year = Number(numeric[3]);
    if (month > 12 && day <= 12) [day, month] = [month, day];
    if (year < 100) year += 2000;
    return Date.UTC(year, month - 1, day);
  }

  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return 0;
  return Date.UTC(parsed.getFullYear(), parsed.getMonth(), parsed.getDate());
};

export const toDateKey = (time) => new Date(time).toISOString().slice(0, 10);

export const formatUtcDateLabel = (time) =>
  new Date(time).toLocaleDateString('en-US', { month: 'short', day: '2-digit', year: 'numeric', timeZone: 'UTC' });

const normalizeWeeklySnapshotTime = (time) => {
  if (!time) return time;
  const date = new Date(time);
  const day = date.getUTCDay();
  if (day === 5) return time - MS_PER_DAY;
  return time;
};

const utcDateStart = (time) => {
  const date = new Date(time);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
};

const weeklyDataWindowEnd = (time) => {
  if (!time) return 0;
  const start = utcDateStart(time);
  const day = new Date(start).getUTCDay();
  const daysUntilThursday = (4 - day + 7) % 7;
  return addUtcDays(start, daysUntilThursday);
};

const buildDataDateWindows = (preparedRows = []) => {
  const windowMap = new Map();
  preparedRows.forEach((prepared) => {
    const end = weeklyDataWindowEnd(prepared.dataTime);
    if (!end) return;
    const key = toDateKey(end);
    if (EXCLUDED_WEEK_END_KEYS.has(key)) return;
    if (!windowMap.has(key)) {
      windowMap.set(key, {
        key,
        end,
        start: addUtcDays(end, -6),
        date: new Date(end).toISOString(),
        label: formatUtcDateLabel(end),
        total: 0,
        rows: [],
        preparedRows: [],
        source: 'iis-data-window',
      });
    }
    const window = windowMap.get(key);
    window.total += 1;
    window.rows.push(prepared.transaction);
    window.preparedRows.push(prepared);
  });

  return [...windowMap.values()].sort((left, right) => left.end - right.end);
};

export const selectLatestUploadBatch = (transactions = [], maxGapMs = UPLOAD_WAVE_MAX_GAP_MS) => {
  const uploadTimes = [...new Set(transactions
    .map((transaction) => transaction.uploadedAt ? new Date(transaction.uploadedAt).getTime() : 0)
    .filter(Boolean))]
    .sort((left, right) => right - left);

  if (uploadTimes.length === 0) return { rows: transactions, count: transactions.length, startTime: 0, endTime: 0, maxGapMs };

  const endTime = uploadTimes[0];
  let startTime = endTime;
  for (let index = 1; index < uploadTimes.length; index += 1) {
    const currentTime = uploadTimes[index];
    const previousNewerTime = uploadTimes[index - 1];
    if (previousNewerTime - currentTime > maxGapMs) break;
    startTime = currentTime;
  }

  const rows = transactions.filter((transaction) => {
    const uploadTime = transaction.uploadedAt ? new Date(transaction.uploadedAt).getTime() : 0;
    return uploadTime >= startTime && uploadTime <= endTime;
  });

  return { rows, count: rows.length, startTime, endTime, maxGapMs };
};

export const selectUploadBatches = (transactions = [], maxGapMs = UPLOAD_WAVE_MAX_GAP_MS) => {
  const rowsByUploadTime = transactions
    .map((transaction) => ({
      transaction,
      uploadTime: transaction.uploadedAt ? new Date(transaction.uploadedAt).getTime() : 0,
    }))
    .filter((row) => row.uploadTime)
    .sort((left, right) => left.uploadTime - right.uploadTime);

  if (rowsByUploadTime.length === 0) return [];

  const batches = [];
  let current = {
    startTime: rowsByUploadTime[0].uploadTime,
    endTime: rowsByUploadTime[0].uploadTime,
    rows: [],
  };

  rowsByUploadTime.forEach(({ transaction, uploadTime }) => {
    if (uploadTime - current.endTime > maxGapMs) {
      batches.push(current);
      current = { startTime: uploadTime, endTime: uploadTime, rows: [] };
    }
    current.endTime = uploadTime;
    current.rows.push(transaction);
  });
  batches.push(current);

  return batches.map((batch) => ({
    ...batch,
    count: batch.rows.length,
    maxGapMs,
  }));
};

export const shouldUseLatestUploadBatch = (analytics = {}, baselineTotal = 0, baselineTime = 0) => {
  const batch = analytics.latestUploadBatch || {};
  if (!batch.count || !batch.endTime) return false;
  if (baselineTime && batch.endTime <= baselineTime) return false;
  if (!baselineTotal) return true;
  return batch.count >= baselineTotal * MIN_UPLOAD_BATCH_BASELINE_RATIO;
};

export const mergeMonitoringRowsWithUploadBatch = (previousRows = [], currentRows = [], batch = {}) => {
  const normalizedBatchTime = batch.endTime ? normalizeWeeklySnapshotTime(batch.endTime) : Date.now();
  const batchDate = new Date(normalizedBatchTime).toISOString();
  const batchLabel = formatUtcDateLabel(normalizedBatchTime);
  const currentByKey = new Map(mergeRowsByPersonKey(currentRows).map((row) => [rowPersonKey(row), row]));
  const previousByKey = new Map(mergeRowsByPersonKey(previousRows).map((row) => [rowPersonKey(row), row]));
  const keys = new Set([...currentByKey.keys(), ...previousByKey.keys()]);

  return [...keys].map((key) => {
    const current = currentByKey.get(key) || null;
    const previous = previousByKey.get(key) || null;
    const latestPendingCount = Number(current?.latestPendingCount || 0);
    const historyByDate = new Map();
    (previous?.pendingHistory || []).forEach((entry) => {
      if (!entry?.date) return;
      const time = new Date(entry.date).getTime();
      if (!time || Number.isNaN(time)) return;
      historyByDate.set(toDateKey(time), {
        date: new Date(time).toISOString(),
        label: entry.label || formatUtcDateLabel(time),
        count: Number(entry.count || 0),
      });
    });
    historyByDate.set(toDateKey(new Date(batchDate).getTime()), {
      date: batchDate,
      label: batchLabel,
      count: latestPendingCount,
    });
    const pendingHistory = [...historyByDate.values()]
      .sort((left, right) => new Date(left.date) - new Date(right.date));

    return {
      summaryKey: key,
      embId: current?.embId || previous?.embId || '',
      employeeName: current?.employeeName || previous?.employeeName || 'Unassigned Receiver',
      employeeType: current?.employeeType || previous?.employeeType || '',
      division: current?.division || previous?.division || 'Unassigned',
      section: current?.section || previous?.section || 'Unassigned',
      status: current?.status || previous?.status || '',
      matchedPersonnel: Boolean(current?.matchedPersonnel || previous?.matchedPersonnel),
      pendingHistory,
      latestPendingDate: batchDate,
      latestPendingLabel: batchLabel,
      latestPendingCount,
      averageDaysFromLastActed: latestPendingCount ? Number(current?.averageDaysFromLastActed || 0) : 0,
      previousPendingCount: Number(previous?.latestPendingCount || 0),
    };
  }).sort((left, right) => right.latestPendingCount - left.latestPendingCount || left.employeeName.localeCompare(right.employeeName));
};

const addUtcDays = (time, days) => time + (days * MS_PER_DAY);

const isWithinDateWindow = (time, start, end) => time >= start && time <= end;

const monthKeyFromTime = (time) => toDateKey(time).slice(0, 7);

const formatUtcMonth = (monthKey) => {
  const date = new Date(`${monthKey}-01T00:00:00Z`);
  return {
    label: date.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }),
    shortLabel: date.toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' }),
  };
};

const buildMonthKeys = (latestDataTime) => {
  if (!latestDataTime || latestDataTime < MONTHLY_TREND_START_TIME) return [MONTHLY_TREND_START_KEY];
  const keys = [];
  const latestDate = new Date(latestDataTime);
  let year = 2025;
  let month = 9;
  const latestYear = latestDate.getUTCFullYear();
  const latestMonth = latestDate.getUTCMonth();

  while (year < latestYear || (year === latestYear && month <= latestMonth)) {
    keys.push(`${year}-${String(month + 1).padStart(2, '0')}`);
    month += 1;
    if (month > 11) {
      month = 0;
      year += 1;
    }
  }
  return keys;
};

const buildWeeklyWindows = (latestDataTime, earliestDataTime) => {
  if (!latestDataTime) return [];
  const earliest = Math.max(MONTHLY_TREND_START_TIME, earliestDataTime || MONTHLY_TREND_START_TIME);
  const windows = [];

  for (let end = latestDataTime; end >= earliest; end = addUtcDays(end, -7)) {
    const key = toDateKey(end);
    if (EXCLUDED_WEEK_END_KEYS.has(key)) continue;
    windows.push({
      key,
      end,
      start: addUtcDays(end, -6),
      date: new Date(end).toISOString(),
      label: formatUtcDateLabel(end),
      total: 0,
    });
  }

  return windows.reverse();
};

const daysFromWindowEnd = (windowEnd, actedTime) => Math.max(0, Math.floor((windowEnd - actedTime) / MS_PER_DAY));

const receiverProfile = (transaction, personnelIndex) => {
  const receiverName = cleanText(transaction.receiverName) || 'Unassigned Receiver';
  const embeddedEmployee = transaction.receiverEmployee || null;
  const matchedEmployee = findPersonnelMatch(receiverName, embeddedEmployee, personnelIndex);
  const employee = matchedEmployee || embeddedEmployee || {};
  return {
    receiverName,
    summaryKey: normalizePersonKey(receiverName) || 'unassigned receiver',
    embId: employee.embId || '',
    employeeType: employee.employeeType || '',
    division: cleanText(employee.division) || 'Unassigned',
    section: cleanText(employee.section) || 'Unassigned',
    status: employee.status || '',
    matchedPersonnel: Boolean(matchedEmployee || embeddedEmployee),
  };
};

const setBetterProfile = (target, profile) => {
  if (!target.embId && profile.embId) target.embId = profile.embId;
  if (!target.employeeType && profile.employeeType) target.employeeType = profile.employeeType;
  if ((!target.division || target.division === 'Unassigned') && profile.division) target.division = profile.division;
  if ((!target.section || target.section === 'Unassigned') && profile.section) target.section = profile.section;
  if (!target.status && profile.status) target.status = profile.status;
  target.matchedPersonnel = target.matchedPersonnel || profile.matchedPersonnel;
};

export const buildIisTransactionAnalytics = (transactions = [], personnel = []) => {
  const personnelIndex = buildPersonnelIndex(personnel);
  const profileCache = new Map();
  const getReceiverProfile = (transaction) => {
    if (!transaction || typeof transaction !== 'object') return receiverProfile(transaction, personnelIndex);
    const cacheKey = [
      normalizePersonKey(transaction.receiverName),
      normalizeIdentity(transaction.receiverEmployee?._id),
      normalizeIdentity(transaction.receiverEmployee?.embId),
      normalizePersonKey(transaction.receiverEmployee?.name),
    ].join('|');
    const cached = profileCache.get(cacheKey);
    if (cached) return cached;
    const profile = receiverProfile(transaction, personnelIndex);
    profileCache.set(cacheKey, profile);
    return profile;
  };
  const receiverMap = new Map();
  const sectionMap = new Map();
  const typeMap = new Map();
  const unitTrendMap = new Map();
  const monthlyMap = new Map();
  let earliestDataTime = 0;
  let latestDataTime = 0;
  let latestUploadTime = 0;
  const latestUploadBatch = selectLatestUploadBatch(transactions);
  const uploadBatches = selectUploadBatches(transactions);
  const scopedTransactions = latestUploadBatch.rows.length ? latestUploadBatch.rows : transactions;
  const allPreparedRows = [];

  transactions.forEach((transaction) => {
    const uploadTime = transaction.uploadedAt ? new Date(transaction.uploadedAt).getTime() : 0;
    const uploadDate = uploadTime ? new Date(uploadTime) : null;
    const uploadDataTime = uploadDate ? Date.UTC(uploadDate.getUTCFullYear(), uploadDate.getUTCMonth(), uploadDate.getUTCDate()) : 0;
    const dataTime = parseIisDateTime(transaction.dateLastActed || transaction.dateStarted) || uploadDataTime;
    latestUploadTime = uploadTime > latestUploadTime ? uploadTime : latestUploadTime;

    if (!dataTime) return;

    const profile = getReceiverProfile(transaction);
    allPreparedRows.push({ transaction, profile, dataTime, uploadTime });
  });

  const preparedRows = allPreparedRows;

  preparedRows.forEach(({ dataTime }) => {
    earliestDataTime = earliestDataTime ? Math.min(earliestDataTime, dataTime) : dataTime;
    latestDataTime = Math.max(latestDataTime, dataTime);
  });

  const weeklyWindows = buildWeeklyWindows(latestDataTime, earliestDataTime);
  const dataDateWindows = buildDataDateWindows(allPreparedRows);
  const uploadWindows = uploadBatches
    .filter((batch) => batch.count > 0)
    .map((batch) => {
      const normalizedEndTime = normalizeWeeklySnapshotTime(batch.endTime);
      return {
        key: toDateKey(normalizedEndTime),
        end: Date.UTC(new Date(normalizedEndTime).getUTCFullYear(), new Date(normalizedEndTime).getUTCMonth(), new Date(normalizedEndTime).getUTCDate()),
        start: Date.UTC(new Date(batch.startTime).getUTCFullYear(), new Date(batch.startTime).getUTCMonth(), new Date(batch.startTime).getUTCDate()),
        date: new Date(normalizedEndTime).toISOString(),
        label: formatUtcDateLabel(normalizedEndTime),
        total: batch.count,
        rows: batch.rows,
        source: 'upload-batch',
      };
    });
  const completeUploadCounts = uploadWindows
    .map((window) => window.total)
    .filter((count) => count > 0)
    .sort((left, right) => left - right);
  const uploadBaseline = completeUploadCounts.length
    ? completeUploadCounts[Math.floor(completeUploadCounts.length / 2)]
    : 0;
  uploadWindows.forEach((window) => {
    window.partial = Boolean(uploadBaseline && window.total < uploadBaseline * PARTIAL_UPLOAD_WINDOW_RATIO);
    if (window.partial) {
      window.rows = allPreparedRows
        .filter(({ dataTime }) => dataTime <= window.end)
        .map(({ transaction }) => transaction);
      window.total = window.rows.length;
      window.source = 'derived-weekly-state';
    }
  });

  if (!uploadWindows.length) {
    const sortedDataTimes = preparedRows
      .map(({ dataTime }) => dataTime)
      .sort((left, right) => left - right);
    let dataIndex = 0;
    weeklyWindows.forEach((window) => {
      while (dataIndex < sortedDataTimes.length && sortedDataTimes[dataIndex] <= window.end) {
        dataIndex += 1;
      }
      window.total = dataIndex;
    });
  }

  const includedWeeklyWindows = dataDateWindows.length
    ? dataDateWindows
    : uploadWindows.length
      ? uploadWindows
      : weeklyWindows.filter((window) => window.total > 0 || window.end === latestDataTime);
  const currentWindow = includedWeeklyWindows[includedWeeklyWindows.length - 1] || (latestDataTime ? {
    key: toDateKey(latestDataTime),
    end: latestDataTime,
    start: addUtcDays(latestDataTime, -6),
    date: new Date(latestDataTime).toISOString(),
    label: formatUtcDateLabel(latestDataTime),
    total: 0,
  } : null);
  const previousWindow = includedWeeklyWindows.length > 1 ? includedWeeklyWindows[includedWeeklyWindows.length - 2] : null;

  const ensureReceiver = (profile) => {
    if (!receiverMap.has(profile.summaryKey)) {
      receiverMap.set(profile.summaryKey, {
        ...profile,
        count: 0,
        daysTotal: 0,
        latestDataTime: 0,
        weeklyCounts: new Map(),
      });
    }
    const receiver = receiverMap.get(profile.summaryKey);
    setBetterProfile(receiver, profile);
    return receiver;
  };

  if (includedWeeklyWindows.some((window) => Array.isArray(window.rows))) {
    includedWeeklyWindows.forEach((window) => {
      const batchReceiverStats = new Map();
      window.rows.forEach((transaction) => {
        const profile = getReceiverProfile(transaction);
        const dataTime = parseIisDateTime(transaction.dateLastActed || transaction.dateStarted) || window.end;
        const receiver = ensureReceiver(profile);
        if (!batchReceiverStats.has(profile.summaryKey)) {
          batchReceiverStats.set(profile.summaryKey, { receiver, count: 0, daysTotal: 0, latestDataTime: 0 });
        }
        const stats = batchReceiverStats.get(profile.summaryKey);
        stats.count += 1;
        stats.daysTotal += daysFromWindowEnd(window.end, dataTime);
        stats.latestDataTime = Math.max(stats.latestDataTime, dataTime);
      });

      batchReceiverStats.forEach((stats) => {
        stats.receiver.weeklyCounts.set(window.key, stats.count);
        if (window === currentWindow) {
          stats.receiver.count = stats.count;
          stats.receiver.daysTotal = stats.daysTotal;
          stats.receiver.latestDataTime = stats.latestDataTime;
        }
      });

      if (window.end >= MONTHLY_TREND_START_TIME) {
        const monthKey = monthKeyFromTime(window.end);
        monthlyMap.set(monthKey, (monthlyMap.get(monthKey) || 0) + window.total);
        const sections = unitTrendMap.get(monthKey) || {};
        window.rows.forEach((transaction) => {
          const profile = getReceiverProfile(transaction);
          const sectionKey = profile.section || 'Unassigned';
          sections[sectionKey] = (sections[sectionKey] || 0) + 1;
        });
        unitTrendMap.set(monthKey, sections);
      }
    });

    (currentWindow?.rows || []).forEach((transaction) => {
      const profile = getReceiverProfile(transaction);
      const dataTime = parseIisDateTime(transaction.dateLastActed || transaction.dateStarted) || currentWindow.end;
      const sectionKey = profile.section || 'Unassigned';
      if (!sectionMap.has(sectionKey)) sectionMap.set(sectionKey, { section: sectionKey, count: 0, latest: 0 });
      const section = sectionMap.get(sectionKey);
      section.count += 1;
      section.latest = Math.max(section.latest, dataTime);

      const typeKey = cleanText(transaction.type) || 'Unspecified';
      if (!typeMap.has(typeKey)) typeMap.set(typeKey, { type: typeKey, count: 0, latest: 0, sections: {} });
      const type = typeMap.get(typeKey);
      type.count += 1;
      type.latest = Math.max(type.latest, dataTime);
      type.sections[sectionKey] = (type.sections[sectionKey] || 0) + 1;
    });
  } else {
    preparedRows.forEach(({ profile, dataTime }) => {
    const receiver = ensureReceiver(profile);

    includedWeeklyWindows.forEach((window) => {
      if (dataTime > window.end) return;
      receiver.weeklyCounts.set(window.key, (receiver.weeklyCounts.get(window.key) || 0) + 1);
    });

    if (currentWindow && dataTime <= currentWindow.end) {
      receiver.count += 1;
      receiver.daysTotal += daysFromWindowEnd(currentWindow.end, dataTime);
      receiver.latestDataTime = Math.max(receiver.latestDataTime, dataTime);

      const sectionKey = profile.section || 'Unassigned';
      if (!sectionMap.has(sectionKey)) sectionMap.set(sectionKey, { section: sectionKey, count: 0, latest: 0 });
      const section = sectionMap.get(sectionKey);
      section.count += 1;
      section.latest = Math.max(section.latest, dataTime);

      const typeKey = cleanText(transaction.type) || 'Unspecified';
      if (!typeMap.has(typeKey)) typeMap.set(typeKey, { type: typeKey, count: 0, latest: 0, sections: {} });
      const type = typeMap.get(typeKey);
      type.count += 1;
      type.latest = Math.max(type.latest, dataTime);
      type.sections[sectionKey] = (type.sections[sectionKey] || 0) + 1;
    }

    if (dataTime >= MONTHLY_TREND_START_TIME) {
      const monthKey = monthKeyFromTime(dataTime);
      monthlyMap.set(monthKey, (monthlyMap.get(monthKey) || 0) + 1);

      if (!unitTrendMap.has(monthKey)) unitTrendMap.set(monthKey, {});
      const sections = unitTrendMap.get(monthKey);
      const sectionKey = profile.section || 'Unassigned';
      sections[sectionKey] = (sections[sectionKey] || 0) + 1;
    }
    });
  }

  const monthKeys = buildMonthKeys(latestDataTime);
  const monthlyTrend = monthKeys.map((key) => {
    const { label, shortLabel } = formatUtcMonth(key);
    return {
      key,
      label,
      shortLabel,
      count: monthlyMap.get(key) || 0,
      cumulative: monthlyMap.get(key) || 0,
    };
  });

  const monitoringRows = [...receiverMap.values()]
    .map((receiver) => {
      const pendingHistory = includedWeeklyWindows.map((window) => ({
        date: window.date,
        label: window.label,
        count: receiver.weeklyCounts.get(window.key) || 0,
      }));
      return {
        summaryKey: receiver.summaryKey,
        embId: receiver.embId,
        employeeName: receiver.receiverName,
        employeeType: receiver.employeeType,
        division: receiver.division || 'Unassigned',
        section: receiver.section || 'Unassigned',
        status: receiver.status,
        matchedPersonnel: receiver.matchedPersonnel,
        pendingHistory,
        latestPendingDate: currentWindow?.date || null,
        latestPendingLabel: currentWindow?.label || '',
        latestPendingCount: receiver.count,
        averageDaysFromLastActed: receiver.count ? receiver.daysTotal / receiver.count : 0,
        previousPendingCount: previousWindow ? receiver.weeklyCounts.get(previousWindow.key) || 0 : 0,
      };
    })
    .sort((left, right) => right.latestPendingCount - left.latestPendingCount || left.employeeName.localeCompare(right.employeeName));

  const unitTrend = monthKeys
    .map((month) => {
      const sections = unitTrendMap.get(month) || {};
      const { label, shortLabel } = formatUtcMonth(month);
      return {
        key: month,
        label,
        shortLabel,
        sections,
      };
    })
    .filter((point) => Object.values(point.sections).some((count) => toNumber(count) > 0));

  return {
    totalTransactions: currentWindow?.total || 0,
    previousTotalTransactions: previousWindow?.total || 0,
    allTransactionCount: transactions.length,
    scopedTransactionCount: scopedTransactions.length,
    latestDataTime,
    latestUploadTime,
    latestUploadBatch: {
      count: latestUploadBatch.count,
      startTime: latestUploadBatch.startTime,
      endTime: latestUploadBatch.endTime,
      maxGapMs: latestUploadBatch.maxGapMs,
    },
    latestDataCount: currentWindow?.total || 0,
    currentWindow,
    previousWindow,
    monthlyCounts: monthlyMap,
    monthlyTrend,
    unitTrend,
    transactionSections: [...sectionMap.values()].sort((left, right) => right.count - left.count),
    transactionTypes: [...typeMap.values()].sort((left, right) => right.count - left.count),
    monitoringRows,
  };
};
