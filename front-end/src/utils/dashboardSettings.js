import { secureStorage } from './secureStorage.js';

export const DASHBOARD_SETTINGS_KEY = 'iis.dashboard.settings';
export const DASHBOARD_SETTINGS_CHANGED_EVENT = 'embr3:dashboard-settings-changed';
export const KNOWN_SECTIONS_KEY = 'iis.dashboard.knownSections';

const DEFAULTS = {
  defaultTrendSection: '',
};

const normalize = (obj = {}) => ({ ...DEFAULTS, ...obj });

export const loadDashboardSettings = () => {
  try {
    return normalize(secureStorage.getItemSync(DASHBOARD_SETTINGS_KEY));
  } catch {
    return { ...DEFAULTS };
  }
};

export const saveDashboardSettings = (settings) => {
  const next = normalize(settings);
  secureStorage.setItemSync(DASHBOARD_SETTINGS_KEY, next);
  window.dispatchEvent(new CustomEvent(DASHBOARD_SETTINGS_CHANGED_EVENT, { detail: next }));
  return next;
};

export const resetDashboardSettings = () => saveDashboardSettings(DEFAULTS);

export const saveKnownSections = (sections = []) => {
  try {
    if (sections.length > 0)
      secureStorage.setItemSync(KNOWN_SECTIONS_KEY, sections);
  // eslint-disable-next-line no-unused-vars
  } catch (_) {
    // ignore localStorage errors
  }
};

export const loadKnownSections = () => {
  try {
    return secureStorage.getItemSync(KNOWN_SECTIONS_KEY) || [];
  } catch {
    return [];
  }
};
