import IISTransaction from '../models/IISTransaction.js';

const safeTime = (value) => {
  if (!value) return 0;
  const date = value instanceof Date ? value : new Date(value);
  const time = date.getTime();
  return Number.isNaN(time) ? 0 : time;
};

const sectionName = (value) => String(value || '').trim() || 'Unassigned';

export const getDashboardAnalytics = async (_req, res, next) => {
  try {
    const rows = await IISTransaction.find({})
      .select('receiverEmployee.section senderEmployee.section dateLastActed dateStarted uploadedAt')
      .lean();
    const now = new Date();
    const months = Array.from({ length: now.getMonth() + 1 }, (_, month) => {
      const date = new Date(now.getFullYear(), month, 1);
      return {
        key: `${now.getFullYear()}-${String(month + 1).padStart(2, '0')}`,
        label: date.toLocaleDateString(undefined, { month: 'long' }),
        shortLabel: date.toLocaleDateString(undefined, { month: 'short' }),
        count: 0,
        cumulative: 0,
        sections: {}
      };
    });
    const monthIndex = new Map(months.map((month) => [month.key, month]));
    const sectionMap = new Map();
    let latestTime = 0;
    let latestUploadTime = 0;

    rows.forEach((transaction) => {
      const timestamp = safeTime(transaction.dateLastActed || transaction.dateStarted || transaction.uploadedAt);
      const uploadTime = safeTime(transaction.uploadedAt);
      latestTime = Math.max(latestTime, timestamp, uploadTime);
      latestUploadTime = Math.max(latestUploadTime, uploadTime);

      const section = sectionName(transaction.receiverEmployee?.section || transaction.senderEmployee?.section);

      if (timestamp) {
        const date = new Date(timestamp);
        if (date.getFullYear() === now.getFullYear() && date <= now) {
          const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
          if (monthIndex.has(key)) {
            const month = monthIndex.get(key);
            month.count += 1;
            month.sections[section] = (month.sections[section] || 0) + 1;
          }
        }
      }

      if (!sectionMap.has(section)) sectionMap.set(section, { key: section, section, count: 0, latest: 0 });
      const entry = sectionMap.get(section);
      entry.count += 1;
      entry.latest = Math.max(entry.latest, timestamp, uploadTime);
    });

    let runningTotal = 0;
    months.forEach((month) => {
      runningTotal += month.count;
      month.cumulative = runningTotal;
    });

    const latestUploadDate = latestUploadTime ? new Date(latestUploadTime) : null;
    const latestUploadStart = latestUploadDate ? new Date(latestUploadDate.getFullYear(), latestUploadDate.getMonth(), latestUploadDate.getDate()).getTime() : 0;
    const latestUploadEnd = latestUploadStart ? latestUploadStart + 86400000 : 0;
    const latestUploadCount = latestUploadStart
      ? rows.filter((transaction) => {
          const uploadTime = safeTime(transaction.uploadedAt);
          return uploadTime >= latestUploadStart && uploadTime < latestUploadEnd;
        }).length
      : 0;

    return res.json({
      totalTransactions: rows.length,
      previousTotalTransactions: Math.max(0, rows.length - latestUploadCount),
      latestUploadCount,
      latestTime,
      trend: months,
      transactionSections: [...sectionMap.values()].sort((left, right) => right.count - left.count)
    });
  } catch (error) {
    return next(error);
  }
};