export const DASHBOARD_SETTINGS_KEY = 'iis.dashboard.settings';
export const DASHBOARD_SETTINGS_CHANGED_EVENT = 'embr3:dashboard-settings-changed';
export const KNOWN_SECTIONS_KEY = 'iis.dashboard.knownSections';

const DEFAULTS = {
  defaultTrendSection: 'Planning and System Information Management Unit',
};

const normalize = (obj = {}) => ({ ...DEFAULTS, ...obj });

export const loadDashboardSettings = () => {
  try {
    const stored = localStorage.getItem(DASHBOARD_SETTINGS_KEY);
    return normalize(stored ? JSON.parse(stored) : null);
  } catch {
    return { ...DEFAULTS };
  }
};

export const saveDashboardSettings = (settings) => {
  const next = normalize(settings);
  localStorage.setItem(DASHBOARD_SETTINGS_KEY, JSON.stringify(next));
  window.dispatchEvent(new CustomEvent(DASHBOARD_SETTINGS_CHANGED_EVENT, { detail: next }));
  return next;
};

export const resetDashboardSettings = () => saveDashboardSettings(DEFAULTS);

export const saveKnownSections = (sections = []) => {
  try {
    if (sections.length > 0)
      localStorage.setItem(KNOWN_SECTIONS_KEY, JSON.stringify(sections));
  } catch {}
};

export const loadKnownSections = () => {
  try {
    const stored = localStorage.getItem(KNOWN_SECTIONS_KEY);
    return stored ? JSON.parse(stored) : [];
  } catch {
    return [];
  }
};
