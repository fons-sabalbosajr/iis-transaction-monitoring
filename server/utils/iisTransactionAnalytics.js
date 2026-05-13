export const TRANSACTION_ANALYTICS_FIELDS = [
  'receiverName',
  'receiverEmployee',
  'dateLastActed',
  'daysFromLastActed',
  'uploadedAt',
].join(' ');

const MS_PER_DAY = 86400000;

const cleanText = (value = '') => String(value || '').replace(/\s+/g, ' ').trim();

export const normalizePersonKey = (value = '') =>
  cleanText(value).toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();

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

export const buildPersonnelIndex = (personnel = []) => personnel.map((employee) => {
  const identityValues = personnelIdentityValues(employee);
  const normalizedName = normalizePersonKey(employee.name);
  return {
    employee,
    identityKeys: identityValues.map(normalizeIdentity).filter(Boolean),
    normalizedNames: identityValues.map(normalizePersonKey).filter(Boolean),
    tokens: normalizedName.split(' ').filter((token) => token.length > 1),
  };
});

export const findPersonnelMatch = (name, embeddedEmployee, personnelIndex) => {
  const rowIdentityKeys = [
    embeddedEmployee?.embId,
    embeddedEmployee?._id,
    embeddedEmployee?.name,
    name,
  ].map(normalizeIdentity).filter(Boolean);

  const identityMatch = personnelIndex.find((entry) =>
    rowIdentityKeys.some((key) => entry.identityKeys.includes(key))
  );
  if (identityMatch) return identityMatch.employee;

  const normalizedName = normalizePersonKey(name || embeddedEmployee?.name);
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
  const unitTrendMap = new Map();
  const monthlyMap = new Map();
  const dataDayTotals = new Map();
  let latestDataTime = 0;
  let latestUploadTime = 0;

  transactions.forEach((transaction) => {
    const profile = receiverProfile(transaction, personnelIndex);
    const dataTime = parseIisDateTime(transaction.dateLastActed);
    const uploadTime = transaction.uploadedAt ? new Date(transaction.uploadedAt).getTime() : 0;
    latestDataTime = dataTime > latestDataTime ? dataTime : latestDataTime;
    latestUploadTime = uploadTime > latestUploadTime ? uploadTime : latestUploadTime;

    if (!receiverMap.has(profile.summaryKey)) {
      receiverMap.set(profile.summaryKey, {
        ...profile,
        count: 0,
        daysTotal: 0,
        latestDataTime: 0,
      });
    }
    const receiver = receiverMap.get(profile.summaryKey);
    setBetterProfile(receiver, profile);
    receiver.count += 1;
    receiver.daysTotal += toNumber(transaction.daysFromLastActed);
    receiver.latestDataTime = dataTime > receiver.latestDataTime ? dataTime : receiver.latestDataTime;

    const sectionKey = profile.section || 'Unassigned';
    if (!sectionMap.has(sectionKey)) sectionMap.set(sectionKey, { section: sectionKey, count: 0, latest: 0 });
    const section = sectionMap.get(sectionKey);
    section.count += 1;
    section.latest = dataTime > section.latest ? dataTime : section.latest;

    if (dataTime > 0) {
      const dayKey = toDateKey(dataTime);
      const monthKey = dayKey.slice(0, 7);
      dataDayTotals.set(dayKey, (dataDayTotals.get(dayKey) || 0) + 1);
      monthlyMap.set(monthKey, (monthlyMap.get(monthKey) || 0) + 1);

      if (!unitTrendMap.has(monthKey)) unitTrendMap.set(monthKey, {});
      const sections = unitTrendMap.get(monthKey);
      sections[sectionKey] = (sections[sectionKey] || 0) + 1;
    }
  });

  const latestDataKey = latestDataTime ? toDateKey(latestDataTime) : '';
  const latestDataCount = latestDataKey ? dataDayTotals.get(latestDataKey) || 0 : 0;

  const monitoringRows = [...receiverMap.values()]
    .map((receiver) => {
      const historyTime = latestDataTime || receiver.latestDataTime || latestUploadTime;
      const pendingHistory = historyTime
        ? [{ date: new Date(historyTime).toISOString(), label: formatUtcDateLabel(historyTime), count: receiver.count }]
        : [];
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
        latestPendingDate: pendingHistory[0]?.date || null,
        latestPendingLabel: pendingHistory[0]?.label || '',
        latestPendingCount: receiver.count,
        averageDaysFromLastActed: receiver.count ? receiver.daysTotal / receiver.count : 0,
      };
    })
    .sort((left, right) => right.latestPendingCount - left.latestPendingCount || left.employeeName.localeCompare(right.employeeName));

  const unitTrend = [...unitTrendMap.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([month, sections]) => {
      const date = new Date(`${month}-01T00:00:00Z`);
      return {
        key: month,
        label: date.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }),
        shortLabel: date.toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' }),
        sections,
      };
    });

  return {
    totalTransactions: transactions.length,
    latestDataTime,
    latestUploadTime,
    latestDataCount,
    monthlyCounts: monthlyMap,
    unitTrend,
    transactionSections: [...sectionMap.values()].sort((left, right) => right.count - left.count),
    monitoringRows,
  };
};