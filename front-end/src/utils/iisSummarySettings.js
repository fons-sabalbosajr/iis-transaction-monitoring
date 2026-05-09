import { parseDateTime } from './iisTransactions.js';

export const AVG_DAYS_FORMULA_STORAGE_KEY = 'iis.summary.avgDaysFormula';
export const AVG_DAYS_FORMULA_CHANGED_EVENT = 'embr3:iis-summary-formula-changed';

export const DEFAULT_AVG_DAYS_FORMULA = {
  dateSource: 'lastActedWithStartFallback',
  recordScope: 'threads',
  rounding: 'round'
};

export const AVG_DAYS_FORMULA_OPTIONS = {
  dateSource: [
    { value: 'lastActedWithStartFallback', label: 'Date Last Acted, fallback to Date Started' },
    { value: 'lastActedOnly', label: 'Date Last Acted only' },
    { value: 'importedDaysFromLastActed', label: 'Imported Days From Last Acted column' }
  ],
  recordScope: [
    { value: 'threads', label: 'Latest record per IIS thread' },
    { value: 'rows', label: 'Every transaction row' }
  ],
  rounding: [
    { value: 'round', label: 'Round to nearest day' },
    { value: 'floor', label: 'Round down' },
    { value: 'ceil', label: 'Round up' }
  ]
};

const normalizeFormula = (formula = {}) => ({
  ...DEFAULT_AVG_DAYS_FORMULA,
  ...formula
});

export const loadAvgDaysFormulaSettings = () => {
  try {
    const stored = localStorage.getItem(AVG_DAYS_FORMULA_STORAGE_KEY);
    return normalizeFormula(stored ? JSON.parse(stored) : null);
  } catch {
    return DEFAULT_AVG_DAYS_FORMULA;
  }
};

export const saveAvgDaysFormulaSettings = (formula) => {
  const next = normalizeFormula(formula);
  localStorage.setItem(AVG_DAYS_FORMULA_STORAGE_KEY, JSON.stringify(next));
  window.dispatchEvent(new CustomEvent(AVG_DAYS_FORMULA_CHANGED_EVENT, { detail: next }));
  return next;
};

export const resetAvgDaysFormulaSettings = () => saveAvgDaysFormulaSettings(DEFAULT_AVG_DAYS_FORMULA);

const getRoundedValue = (value, rounding) => {
  if (rounding === 'floor') return Math.floor(value);
  if (rounding === 'ceil') return Math.ceil(value);
  return Math.round(value);
};

const getRecordAge = (record, formula, today) => {
  if (formula.dateSource === 'importedDaysFromLastActed') {
    const importedDays = Number(record?.daysFromLastActed);
    return Number.isFinite(importedDays) && importedDays >= 0 ? importedDays : null;
  }

  const dateValue = formula.dateSource === 'lastActedOnly'
    ? record?.dateLastActed
    : record?.dateLastActed || record?.dateStarted;
  const timestamp = parseDateTime(dateValue);
  if (!timestamp) return null;
  return Math.max(0, (today - timestamp) / 86400000);
};

export const computeAvgDaysActedUpon = (group, formula = DEFAULT_AVG_DAYS_FORMULA, today = Date.now()) => {
  const normalizedFormula = normalizeFormula(formula);
  const records = normalizedFormula.recordScope === 'rows'
    ? group.transactions
    : group.threads.map((thread) => thread.latest).filter(Boolean);
  const days = records
    .map((record) => getRecordAge(record, normalizedFormula, today))
    .filter((value) => value !== null);

  if (days.length === 0) return null;
  return getRoundedValue(days.reduce((total, value) => total + value, 0) / days.length, normalizedFormula.rounding);
};

export const getAvgDaysFormulaSummary = (formula = DEFAULT_AVG_DAYS_FORMULA) => {
  const normalizedFormula = normalizeFormula(formula);
  const source = AVG_DAYS_FORMULA_OPTIONS.dateSource.find((item) => item.value === normalizedFormula.dateSource)?.label;
  const scope = AVG_DAYS_FORMULA_OPTIONS.recordScope.find((item) => item.value === normalizedFormula.recordScope)?.label;
  const rounding = AVG_DAYS_FORMULA_OPTIONS.rounding.find((item) => item.value === normalizedFormula.rounding)?.label;
  return `Average of ${scope?.toLowerCase()} using ${source?.toLowerCase()}, then ${rounding?.toLowerCase()}.`;
};