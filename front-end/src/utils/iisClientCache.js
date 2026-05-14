import { secureSessionStorage } from './secureStorage.js';

export const DASHBOARD_CACHE_KEY = 'embr3.dashboard.cache.v4';
export const TX_GROUP_CACHE_KEY = 'embr3.iisTransactions.receiverGroups.v4';
export const MONITORING_CACHE_KEY = 'embr3.iisMonitoring.rows.v4';
export const ACCOUNTS_MONITORING_CACHE_KEY = 'embr3.iisAccounts.monitoringRows.v1';
export const PERSONNEL_CACHE_KEY = 'iis.personnel.rows';

export const clearIisDataClientCaches = () => {
  try {
    [
      DASHBOARD_CACHE_KEY,
      'embr3.dashboard.cache.v1',
      'embr3.dashboard.cache.v2',
      'embr3.dashboard.cache.v3',
      'embr3.dashboard.public.cache.v1',
      'embr3.dashboard.public.cache.v2',
      'embr3.dashboard.public.cache.v3',
      'embr3.dashboard.public.cache.v4',
      TX_GROUP_CACHE_KEY,
      'embr3.iisTransactions.receiverGroups.v1',
      'embr3.iisTransactions.receiverGroups.v2',
      'embr3.iisTransactions.receiverGroups.v3',
    ].forEach((key) => sessionStorage.removeItem(key));
  } catch {
    // Session cache cleanup is best-effort.
  }
  [MONITORING_CACHE_KEY, 'embr3.iisMonitoring.rows.v1', 'embr3.iisMonitoring.rows.v2', 'embr3.iisMonitoring.rows.v3'].forEach((key) => secureSessionStorage.removeItem(key));
  secureSessionStorage.removeItem(ACCOUNTS_MONITORING_CACHE_KEY);
};

export const clearPersonnelClientCache = () => {
  secureSessionStorage.removeItem(PERSONNEL_CACHE_KEY);
};