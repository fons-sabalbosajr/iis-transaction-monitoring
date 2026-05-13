import { secureSessionStorage } from './secureStorage.js';

export const DASHBOARD_CACHE_KEY = 'embr3.dashboard.cache.v1';
export const TX_GROUP_CACHE_KEY = 'embr3.iisTransactions.receiverGroups.v1';
export const MONITORING_CACHE_KEY = 'embr3.iisMonitoring.rows.v1';
export const ACCOUNTS_MONITORING_CACHE_KEY = 'embr3.iisAccounts.monitoringRows.v1';
export const PERSONNEL_CACHE_KEY = 'iis.personnel.rows';

export const clearIisDataClientCaches = () => {
  try {
    sessionStorage.removeItem(DASHBOARD_CACHE_KEY);
    sessionStorage.removeItem(TX_GROUP_CACHE_KEY);
  } catch {
    // Session cache cleanup is best-effort.
  }
  secureSessionStorage.removeItem(MONITORING_CACHE_KEY);
  secureSessionStorage.removeItem(ACCOUNTS_MONITORING_CACHE_KEY);
};

export const clearPersonnelClientCache = () => {
  secureSessionStorage.removeItem(PERSONNEL_CACHE_KEY);
};