import SystemConfig from '../models/SystemConfig.js';

export const MONITORING_SOURCE_CONFIG_KEY = 'iis_monitoring_source';
export const MONITORING_SOURCE_MODES = Object.freeze({
  EXCEL: 'excel',
  IIS: 'iis',
});

const DEFAULT_CONFIG = Object.freeze({
  mode: MONITORING_SOURCE_MODES.EXCEL,
  label: 'Excel Uploading',
  updatedAt: null,
  updatedBy: null,
});

const normalizeMode = (mode) => (
  mode === MONITORING_SOURCE_MODES.IIS ? MONITORING_SOURCE_MODES.IIS : MONITORING_SOURCE_MODES.EXCEL
);

export const sourceLabel = (mode) => (
  normalizeMode(mode) === MONITORING_SOURCE_MODES.IIS
    ? 'IIS Transaction Monitoring'
    : 'Excel Uploading'
);

export const getMonitoringSourceConfig = async () => {
  const config = await SystemConfig.findOne({ key: MONITORING_SOURCE_CONFIG_KEY }).lean();
  if (!config?.value || typeof config.value !== 'object') return { ...DEFAULT_CONFIG };
  const mode = normalizeMode(config.value.mode);
  return {
    ...DEFAULT_CONFIG,
    ...config.value,
    mode,
    label: sourceLabel(mode),
  };
};

export const saveMonitoringSourceConfig = async ({ mode, updatedBy = 'system' } = {}) => {
  const normalizedMode = normalizeMode(mode);
  const value = {
    mode: normalizedMode,
    label: sourceLabel(normalizedMode),
    updatedAt: new Date().toISOString(),
    updatedBy,
  };
  await SystemConfig.findOneAndUpdate(
    { key: MONITORING_SOURCE_CONFIG_KEY },
    { value },
    { upsert: true, new: true }
  );
  return value;
};

export const requireExcelMonitoringSource = async (_req, res, next) => {
  try {
    const config = await getMonitoringSourceConfig();
    if (config.mode !== MONITORING_SOURCE_MODES.EXCEL) {
      return res.status(409).json({
        message: 'Excel upload is disabled because Data Monitoring Source is set to IIS Transaction Monitoring.',
        source: config,
      });
    }
    return next();
  } catch (error) {
    return next(error);
  }
};