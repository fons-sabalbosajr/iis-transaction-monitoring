import { secureSessionStorage } from './secureStorage.js';

export const DASHBOARD_CACHE_KEY = 'embr3.dashboard.cache.v10';
export const TX_GROUP_CACHE_KEY = 'embr3.iisTransactions.receiverGroups.v5';
export const MONITORING_CACHE_KEY = 'embr3.iisMonitoring.rows.v5';
export const ACCOUNTS_MONITORING_CACHE_KEY = 'embr3.iisAccounts.monitoringRows.v2';
export const PERSONNEL_CACHE_KEY = 'iis.personnel.rows';
// Timestamp marker: any client cache saved before this time is considered stale
// (set whenever IIS data changes, e.g. after an upload).
export const IIS_DATA_INVALIDATED_AT_KEY = 'embr3.iisData.invalidatedAt';

export const clearIisDataClientCaches = () => {
  try {
    [
      DASHBOARD_CACHE_KEY,
      'embr3.dashboard.cache.v1',
      'embr3.dashboard.cache.v2',
      'embr3.dashboard.cache.v3',
      'embr3.dashboard.cache.v4',
      'embr3.dashboard.cache.v5',
      'embr3.dashboard.cache.v6',
      'embr3.dashboard.cache.v7',
      'embr3.dashboard.cache.v8',
      'embr3.dashboard.cache.v9',
      'embr3.dashboard.public.cache.v1',
      'embr3.dashboard.public.cache.v2',
      'embr3.dashboard.public.cache.v3',
      'embr3.dashboard.public.cache.v4',
      'embr3.dashboard.public.cache.v5',
      'embr3.dashboard.public.cache.v6',
      'embr3.dashboard.public.cache.v7',
      'embr3.dashboard.public.cache.v8',
      'embr3.dashboard.public.cache.v9',
      TX_GROUP_CACHE_KEY,
      'embr3.iisTransactions.receiverGroups.v1',
      'embr3.iisTransactions.receiverGroups.v2',
      'embr3.iisTransactions.receiverGroups.v3',
      'embr3.iisTransactions.receiverGroups.v4',
    ].forEach((key) => secureSessionStorage.removeItem(key));
    secureSessionStorage.setItemSync(IIS_DATA_INVALIDATED_AT_KEY, Date.now());
  } catch {
    // Session cache cleanup is best-effort.
  }
  [MONITORING_CACHE_KEY, 'embr3.iisMonitoring.rows.v1', 'embr3.iisMonitoring.rows.v2', 'embr3.iisMonitoring.rows.v3', 'embr3.iisMonitoring.rows.v4'].forEach((key) => secureSessionStorage.removeItem(key));
  secureSessionStorage.removeItem(ACCOUNTS_MONITORING_CACHE_KEY);
  secureSessionStorage.removeItem('embr3.iisAccounts.monitoringRows.v1');
};

export const clearPersonnelClientCache = () => {
  secureSessionStorage.removeItem(PERSONNEL_CACHE_KEY);
};
