import { foldDiacritics, separateNameSuffix } from './employeeNameMatch.js';

export const TRANSACTION_ANALYTICS_FIELDS = [
  'type',
  'receiverName',
  'receiverEmployee',
  'dateLastActed',
  'daysFromLastActed',
  'uploadedAt',
  // Needed so resolved glitch transactions can be excluded from active
  // pending/aging calculations while still being credited to the employee that
  // cleared them.
  'glitchResolved',
  'resolvedStatus',
  'resolvedAt',
].join(' ');

const MS_PER_DAY = 86400000;
const UPLOAD_WAVE_MAX_GAP_MS = 2 * 60 * 60 * 1000;
const MIN_UPLOAD_BATCH_BASELINE_RATIO = 0.85;
const MONTHLY_TREND_START_TIME = Date.UTC(2025, 9, 1);
const MONTHLY_TREND_START_KEY = '2025-10';
const EXCLUDED_WEEK_END_KEYS = new Set(['2026-04-02', '2026-04-09']);

const cleanText = (value = '') => String(value || '').replace(/\s+/g, ' ').trim();

export const normalizePersonKey = (value = '') =>
  foldDiacritics(cleanText(value)).toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();

// Name suffixes and lone middle initials are dropped so matching focuses on the
// significant first/last name tokens (handles "Jr", "III", middle initials).
const NAME_SUFFIXES = new Set(['jr', 'sr', 'ii', 'iii', 'iv', 'v']);
const meaningfulNameTokens = (normalized = '') =>
  String(normalized).split(' ').filter((token) => token.length > 1 && !NAME_SUFFIXES.has(token));

const normalizeIdentity = (value = '') => normalizePersonKey(value).replace(/\s+/g, '');

const toNumber = (value) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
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
  const byIdentityKey = new Map();
  const byNormalizedName = new Map();
  const entries = personnel.map((employee) => {
    const identityKeys = personnelIdentityValues(employee).map(normalizeIdentity).filter(Boolean);
    const normalizedNames = personnelIdentityValues(employee).map(normalizePersonKey).filter(Boolean);
    const normalizedName = normalizePersonKey(employee.name);
    const entry = {
      employee,
      identityKeys,
      normalizedNames,
      tokens: meaningfulNameTokens(normalizedName),
    };

    identityKeys.forEach((key) => {
      if (!byIdentityKey.has(key)) byIdentityKey.set(key, employee);
    });
    normalizedNames.forEach((key) => {
      if (!byNormalizedName.has(key)) byNormalizedName.set(key, employee);
    });

    return entry;
  });

  return { entries, byIdentityKey, byNormalizedName };
};

export const findPersonnelMatch = (name, embeddedEmployee, personnelIndex) => {
  const rowIdentityKeys = [
    embeddedEmployee?.embId,
    embeddedEmployee?._id,
    embeddedEmployee?.name,
    name,
  ].map(normalizeIdentity).filter(Boolean);

  const identityMatch = rowIdentityKeys
    .map((key) => personnelIndex.byIdentityKey.get(key))
    .find(Boolean);
  if (identityMatch) return identityMatch;

  const normalizedName = normalizePersonKey(separateNameSuffix(name || embeddedEmployee?.name));
  const exactNameMatch = personnelIndex.byNormalizedName.get(normalizedName);
  if (exactNameMatch) return exactNameMatch;

  const rowTokens = meaningfulNameTokens(normalizedName);
  if (rowTokens.length === 0) return null;

  let best = null;
  let bestScore = 0;
  personnelIndex.entries.forEach((entry) => {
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

  // Excel serial date (pure number). Epoch 1899-12-30, range guarded ~1900-2119.
  if (/^\d{1,6}(\.\d+)?$/.test(text)) {
    const serial = Number(text);
    if (serial >= 60 && serial <= 80000) {
      const ms = Date.UTC(1899, 11, 30) + Math.round(serial * 86400000);
      const d = new Date(ms);
      return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
    }
  }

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

// The upload wave immediately BEFORE a given batch — i.e. the previous uploaded
// Excel file(s), grouped by upload date/time. Used so "previous total" reflects
// the actual extracted row count of the prior upload, not a workbook snapshot.
export const selectPreviousUploadBatch = (transactions = [], latestBatch = null, maxGapMs = UPLOAD_WAVE_MAX_GAP_MS) => {
  const boundary = latestBatch?.startTime || 0;
  if (!boundary) return { rows: [], count: 0, startTime: 0, endTime: 0, maxGapMs };
  const earlierRows = transactions.filter((transaction) => {
    const uploadTime = transaction.uploadedAt ? new Date(transaction.uploadedAt).getTime() : 0;
    return uploadTime && uploadTime < boundary;
  });
  // Reuse the same gap-based wave detection on everything before the boundary;
  // its newest wave is the previous upload batch.
  const previous = selectLatestUploadBatch(earlierRows, maxGapMs);
  // selectLatestUploadBatch falls back to "all rows" when none carry an upload
  // timestamp; here every earlier row has one, so an empty set means no prior upload.
  return earlierRows.length ? previous : { rows: [], count: 0, startTime: 0, endTime: 0, maxGapMs };
};

export const shouldUseLatestUploadBatch = (analytics = {}, baselineTotal = 0, baselineTime = 0) => {
  const batch = analytics.latestUploadBatch || {};
  if (!batch.count || !batch.endTime) return false;
  // Recency wins over relative size: if the imported raw data contains
  // transactions dated AFTER the workbook snapshot (and not implausibly in the
  // future), it is genuinely newer, so reflect it on the dashboard/monitoring
  // even when the batch is smaller than the previous full weekly extract.
  const futureCap = Date.now() + 2 * MS_PER_DAY;
  if (baselineTime && analytics.latestDataTime
    && analytics.latestDataTime > baselineTime
    && analytics.latestDataTime <= futureCap) {
    return true;
  }
  if (baselineTime && batch.endTime <= baselineTime) return false;
  if (!baselineTotal) return true;
  return batch.count >= baselineTotal * MIN_UPLOAD_BATCH_BASELINE_RATIO;
};

export const mergeMonitoringRowsWithUploadBatch = (previousRows = [], currentRows = [], batch = {}) => {
  const batchDate = batch.endTime ? new Date(batch.endTime).toISOString() : new Date().toISOString();
  const batchLabel = batch.endTime ? formatUtcDateLabel(batch.endTime) : formatUtcDateLabel(Date.now());
  const currentByKey = new Map(currentRows.map((row) => [row.summaryKey || normalizePersonKey(row.employeeName), row]));
  const previousByKey = new Map(previousRows.map((row) => [row.summaryKey || normalizePersonKey(row.employeeName), row]));
  const keys = new Set([...currentByKey.keys(), ...previousByKey.keys()]);

  return [...keys].map((key) => {
    const current = currentByKey.get(key) || null;
    const previous = previousByKey.get(key) || null;
    const latestPendingCount = Number(current?.latestPendingCount || 0);
    const historyByDate = new Map();

    (previous?.pendingHistory || []).forEach((entry) => {
      if (!entry?.date) return;
      historyByDate.set(new Date(entry.date).toISOString(), {
        date: new Date(entry.date).toISOString(),
        label: entry.label || formatUtcDateLabel(new Date(entry.date).getTime()),
        count: Number(entry.count || 0),
      });
    });

    (current?.pendingHistory || []).forEach((entry) => {
      if (!entry?.date) return;
      historyByDate.set(new Date(entry.date).toISOString(), {
        date: new Date(entry.date).toISOString(),
        label: entry.label || formatUtcDateLabel(new Date(entry.date).getTime()),
        count: Number(entry.count || 0),
      });
    });

    if (!historyByDate.has(batchDate)) {
      historyByDate.set(batchDate, { date: batchDate, label: batchLabel, count: latestPendingCount });
    }

    const pendingHistory = [...historyByDate.values()]
      .sort((left, right) => new Date(left.date) - new Date(right.date));
    const latestHistoryEntry = pendingHistory[pendingHistory.length - 1] || null;
    const previousHistoryEntry = pendingHistory[pendingHistory.length - 2] || null;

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
      latestPendingDate: latestHistoryEntry?.date || batchDate,
      latestPendingLabel: latestHistoryEntry?.label || batchLabel,
      latestPendingCount: Number(latestHistoryEntry?.count ?? latestPendingCount),
      averageDaysFromLastActed: latestPendingCount ? Number(current?.averageDaysFromLastActed || 0) : 0,
      previousPendingCount: Number(previousHistoryEntry?.count ?? previous?.latestPendingCount ?? 0),
      // Carried through the merge — this rebuilds row objects from scratch, so
      // anything not listed here is silently dropped, which is how the resolved
      // tally reached the IIS Monitoring page as zero.
      resolvedCount: Number(current?.resolvedCount || 0),
      resolvedStatuses: current?.resolvedStatuses || [],
      latestResolvedAt: current?.latestResolvedAt || null,
      totalHandledCount: Number(current?.totalHandledCount ?? (latestPendingCount + Number(current?.resolvedCount || 0))),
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
  const receiverMap = new Map();
  const sectionMap = new Map();
  const typeMap = new Map();
  const unitTrendMap = new Map();
  const monthlyMap = new Map();
  let earliestDataTime = 0;
  let latestDataTime = 0;
  let latestUploadTime = 0;
  const latestUploadBatch = selectLatestUploadBatch(transactions);
  const previousUploadBatch = selectPreviousUploadBatch(transactions, latestUploadBatch);
  const scopedTransactions = latestUploadBatch.rows.length ? latestUploadBatch.rows : transactions;
  const allPreparedRows = [];

  // Resolved glitches, tallied per employee. They are correctly kept OUT of
  // pending/aging (they are no longer outstanding work) — but dropping them
  // entirely erased the fact that the employee cleared them, and an employee
  // whose whole backlog was resolved disappeared from the roll-up altogether.
  // Counted here so the resolution is credited on the employee's record.
  const resolvedByReceiver = new Map();

  scopedTransactions.forEach((transaction) => {
    if (transaction.glitchResolved === true) {
      const resolvedProfile = receiverProfile(transaction, personnelIndex);
      const entry = resolvedByReceiver.get(resolvedProfile.summaryKey)
        || { profile: resolvedProfile, count: 0, latestResolvedAt: 0, statuses: new Set() };
      entry.count += 1;
      const resolvedAt = transaction.resolvedAt ? new Date(transaction.resolvedAt).getTime() : 0;
      if (resolvedAt > entry.latestResolvedAt) entry.latestResolvedAt = resolvedAt;
      if (transaction.resolvedStatus) entry.statuses.add(transaction.resolvedStatus);
      resolvedByReceiver.set(resolvedProfile.summaryKey, entry);
      return;
    }
    const uploadTime = transaction.uploadedAt ? new Date(transaction.uploadedAt).getTime() : 0;
    const uploadDate = uploadTime ? new Date(uploadTime) : null;
    const uploadDataTime = uploadDate ? Date.UTC(uploadDate.getUTCFullYear(), uploadDate.getUTCMonth(), uploadDate.getUTCDate()) : 0;
    const dataTime = parseIisDateTime(transaction.dateLastActed || transaction.dateStarted) || uploadDataTime;
    latestUploadTime = uploadTime > latestUploadTime ? uploadTime : latestUploadTime;

    if (!dataTime) return;

    const profile = receiverProfile(transaction, personnelIndex);
    allPreparedRows.push({ transaction, profile, dataTime, uploadTime });
  });

  const preparedRows = allPreparedRows;

  const futureDataCap = Date.now() + 2 * MS_PER_DAY;
  preparedRows.forEach(({ dataTime }) => {
    earliestDataTime = earliestDataTime ? Math.min(earliestDataTime, dataTime) : dataTime;
    // Ignore implausible future-dated rows when determining the latest window.
    if (dataTime <= futureDataCap) latestDataTime = Math.max(latestDataTime, dataTime);
  });

  const weeklyWindows = buildWeeklyWindows(latestDataTime, earliestDataTime);

  weeklyWindows.forEach((window) => {
    window.total = preparedRows.filter(({ dataTime }) => dataTime <= window.end).length;
  });

  const includedWeeklyWindows = weeklyWindows.filter((window) => window.total > 0 || window.end === latestDataTime);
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

  preparedRows.forEach(({ transaction, profile, dataTime }) => {
    const receiver = ensureReceiver(profile);

    // Historical pending: a still-pending transaction was pending on any past
    // window whose end date is on/after the date it was received (dateStarted).
    // Using the received date (not the last-acted date) prevents past windows
    // from being under/over-counted with the current pending snapshot.
    const receivedTime = parseIisDateTime(transaction.dateStarted) || dataTime;
    includedWeeklyWindows.forEach((window) => {
      if (receivedTime > window.end) return;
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
      if (!typeMap.has(typeKey)) typeMap.set(typeKey, { key: typeKey, type: typeKey, count: 0, latest: 0, sections: {} });
      const typeEntry = typeMap.get(typeKey);
      typeEntry.count += 1;
      typeEntry.latest = Math.max(typeEntry.latest, dataTime);
      typeEntry.sections[sectionKey] = (typeEntry.sections[sectionKey] || 0) + 1;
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

  // An employee whose entire backlog has been resolved has no entry in
  // `receiverMap` (every row was skipped above), so they used to vanish from the
  // roll-up entirely — their cleared work invisible. Seed a zero-pending row for
  // them so the resolution still shows up against their name.
  resolvedByReceiver.forEach((entry, key) => {
    if (receiverMap.has(key)) return;
    receiverMap.set(key, {
      ...entry.profile,
      count: 0,
      daysTotal: 0,
      latestDataTime: 0,
      weeklyCounts: new Map(),
    });
  });

  const monitoringRows = [...receiverMap.values()]
    .map((receiver) => {
      const pendingHistory = includedWeeklyWindows.map((window) => ({
        date: window.date,
        label: window.label,
        count: receiver.weeklyCounts.get(window.key) || 0,
      }));
      const resolved = resolvedByReceiver.get(receiver.summaryKey) || null;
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
        // Work this employee cleared through IIS Glitches. Deliberately NOT part
        // of `latestPendingCount` — it is no longer pending — but reported so the
        // record shows what was acted upon rather than silently losing it.
        resolvedCount: resolved?.count || 0,
        resolvedStatuses: resolved ? [...resolved.statuses] : [],
        latestResolvedAt: resolved?.latestResolvedAt ? new Date(resolved.latestResolvedAt).toISOString() : null,
        // Everything attributable to the employee in this extract.
        totalHandledCount: receiver.count + (resolved?.count || 0),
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
    // Extracted row count of the previous uploaded Excel (by upload date). Drives
    // the "previous total" and change on the Total IIS Transactions card.
    previousUploadBatch: {
      count: previousUploadBatch.count,
      startTime: previousUploadBatch.startTime,
      endTime: previousUploadBatch.endTime,
    },
    latestDataCount: currentWindow?.total || 0,
    currentWindow,
    previousWindow,
    monthlyCounts: monthlyMap,
    monthlyTrend,
    unitTrend,
    transactionSections: [...sectionMap.values()].sort((left, right) => right.count - left.count),
    transactionTypes: [...typeMap.values()].sort((left, right) => right.count - left.count || left.type.localeCompare(right.type)),
    monitoringRows,
  };
};