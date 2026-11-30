import axios from 'axios';

// Where the API lives. Production always sets VITE_API_URL to the real domain
// (see DEPLOYMENT_HOSTINGER_KVM2.md). In development it is normally unset, and
// the API host is derived from whatever address the page was loaded from — open
// the app on localhost and it calls localhost, open it on the machine's LAN
// address and it calls that. Pinning a LAN IP in .env is what previously broke
// the whole app whenever DHCP moved the machine.
const inferApiUrl = () => {
  if (typeof window === 'undefined') return 'http://localhost:5000/api';
  return `${window.location.protocol}//${window.location.hostname}:5000/api`;
};

const API_URL = import.meta.env.VITE_API_URL || inferApiUrl();

export const api = axios.create({
  baseURL: API_URL,
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json'
  }
});

export const authApi = {
  login: (payload) => api.post('/auth/login', payload),
  guestLogin: () => api.post('/auth/guest'),
  register: (payload) => api.post('/auth/register', payload),
  verifyEmail: (payload) => api.post('/auth/verify-email', payload),
  resendVerification: (payload) => api.post('/auth/resend-verification', payload),
  forgotPassword: (payload) => api.post('/auth/forgot-password', payload),
  resetPassword: (payload) => api.post('/auth/reset-password', payload),
  logout: () => api.post('/auth/logout'),
  me: () => api.get('/auth/me'),
  updatePreferences: (prefs) => api.patch('/auth/me/preferences', prefs),
};

export const dashboardApi = {
  getAnalytics: () => api.get('/dashboard/analytics'),
  getData: (refresh = false) => api.get('/dashboard/data', { params: refresh ? { refresh: 'true' } : undefined }),
  getSetupStatus: () => api.get('/dashboard/setup-status'),
  getPublicData: (visitorId) => api.get('/dashboard/public', { headers: visitorId ? { 'x-public-visitor-id': visitorId } : undefined }),
  logAction: (payload) => api.post('/dashboard/activity', payload),
  logPublicAction: (payload) => api.post('/dashboard/public/log', payload)
};

export const adminApi = {
  getUsers: (params) => api.get('/admin/users', { params }),
  updateUser: (id, payload) => api.patch(`/admin/users/${id}`, payload),
  approveUser: (id) => api.patch(`/admin/users/${id}/approve`),
  deleteUser: (id) => api.delete(`/admin/users/${id}`),
  getLogs: (params) => api.get('/admin/logs', { params }),
  getLogNotifications: () => api.get('/admin/log-notifications'),
  createLog: (payload) => api.post('/admin/logs', payload),
  updateLog: (id, payload) => api.patch(`/admin/logs/${id}`, payload),
  deleteLog: (id) => api.delete(`/admin/logs/${id}`),
  getDbStatus: () => api.get('/admin/db-status'),
  getAppStatus: () => api.get('/admin/app-status'),
  backup: (format, options = {}) => api.get('/admin/backup', {
    params: { ...options, format, collections: options.collections?.join(',') },
    responseType: 'blob'
  }),
  getAccessPolicy: () => api.get('/admin/access-policy'),
  saveAccessPolicy: (policy) => api.put('/admin/access-policy', { policy }),
  saveHolidayDecor: (enabled) => api.put('/admin/holiday-decor', { enabled }),
  getIisLinkStatus: () => api.get('/admin/iis-link/status'),
  probeIisLink: (payload = {}) => api.post('/admin/iis-link/probe', payload),
  // IIS transaction record backup (MongoDB)
  getIisRecords:           (params) => api.get('/admin/iis-records', { params }),
  getIisRecordStats:       ()       => api.get('/admin/iis-records/stats'),
  getIisRecordSessions:    ()       => api.get('/admin/iis-records/sessions'),
  fetchAllIisPreview:      (body)   => api.post('/admin/iis-records/fetch-all', body),
  fetchIisLivePage:        (params) => api.get('/admin/iis-records/live-page', { params }),
  startIisSync:            (body)   => api.post('/admin/iis-records/sync', body),
  stopIisSync:             ()       => api.post('/admin/iis-records/sync/stop'),
  getSyncStatus:           ()       => api.get('/admin/iis-records/sync/status'),
  clearIisRecords:         ()       => api.delete('/admin/iis-records'),
  deduplicateIisRecords:   ()       => api.post('/admin/iis-records/deduplicate'),
  previewIisDuplicates:    ()       => api.get('/admin/iis-records/deduplicate'),
  getIisSyncNotifications: (since)  => api.get('/admin/iis-records/notifications', { params: since ? { since } : {} }),
  getAutoSyncConfig:       ()       => api.get('/admin/iis-records/auto-sync'),
  setAutoSyncConfig:       (body)   => api.post('/admin/iis-records/auto-sync', body),
};

export const personnelApi = {
  getAll:          ()            => api.get('/iis-personnel'),
  create:          (data)        => api.post('/iis-personnel', data),
  update:          (id, data)    => api.patch(`/iis-personnel/${id}`, data),
  remove:          (id)          => api.delete(`/iis-personnel/${id}`),
  importRows:      (rows)        => api.post('/iis-personnel/import', { rows }),
  getDbConfig:     ()            => api.get('/iis-personnel/db-config'),
  saveDbConfig:    (cfg)         => api.post('/iis-personnel/db-config', cfg),
  testConnection:  (uri)         => api.post('/iis-personnel/test-connection', { uri }),
  syncFromHRPMS:   ()            => api.post('/iis-personnel/sync-hrpms'),
  getHrpmsStatus:  ()            => api.get('/iis-personnel/hrpms-status'),
  testEnvHrpms:    ()            => api.post('/iis-personnel/test-env-hrpms'),
  getHrpmsDetails: (id)          => api.get(`/iis-personnel/${id}/hrpms-details`)
};

export const transactionApi = {
  getAll:                  (params) => api.get('/iis-transactions', { params }),
  getReceiverGroups:       ()       => api.get('/iis-transactions/receiver-groups'),
  getEmployeeProfile:      (params) => api.get('/iis-transactions/employee-profile', { params }),
  getMonitoringSummary:    (params) => api.get('/iis-transactions/monitoring-summary', { params }),
  getRaw:                  (params) => api.get('/iis-transactions/raw', { params }),
  createRaw:               (payload) => api.post('/iis-transactions/raw', payload),
  updateRaw:               (id, payload) => api.patch(`/iis-transactions/raw/${encodeURIComponent(id)}`, payload),
  deleteRaw:               (id) => api.delete(`/iis-transactions/raw/${encodeURIComponent(id)}`),
  matchReceiver:           (payload) => api.patch('/iis-transactions/receiver-match', payload),
  getGlitches:             (params) => api.get('/iis-transactions/glitches', { params }),
  exportGlitches:          (params) => api.get('/iis-transactions/glitches/export', { params, responseType: 'blob' }),
  getGlitchEmployeeTransactions: (params) => api.get('/iis-transactions/glitches/employee', { params }),
  resolveGlitch:           (id, payload) => api.patch(`/iis-transactions/glitches/${encodeURIComponent(id)}/resolve`, payload),
  resolveGlitchesBulk:     (payload) => api.patch('/iis-transactions/glitches/resolve-bulk', payload),
  getResolvedGlitches:     (params) => api.get('/iis-transactions/glitches/resolved', { params }),
  getSourceConfig:         ()       => api.get('/iis-transactions/source-config'),
  saveSourceConfig:        (mode)   => api.put('/iis-transactions/source-config', { mode }),
  importRows:              (rows, config = {}) => api.post('/iis-transactions/import', { rows }, config),
  clear:                   ()       => api.delete('/iis-transactions')
};

export const veraApi = {
  // Authenticated: the server reads the role from the session cookie, so the
  // client never states which knowledge base or scope it wants.
  status:        ()        => api.get('/vera/status'),
  chat:          (payload) => api.post('/vera/chat', payload),
  // Tokenless, for the auth pages. No account data is reachable from these.
  publicStatus:  ()        => api.get('/vera/public-status'),
  publicChat:    (payload) => api.post('/vera/public-chat', payload),
  // Admin / developer diagnostics and configuration.
  insights:      (q)       => api.get('/vera/insights', { params: q ? { q } : undefined }),
  testConnection: ()       => api.post('/vera/test-connection'),
  getSettings:   ()        => api.get('/vera/settings'),
  saveSettings:  (payload) => api.put('/vera/settings', payload),
  // Actions VERA proposes. `applyReceiverMatch` is the only write, and it runs
  // only when a person clicks Apply — never from the assistant's own output.
  unmatchedReceivers: (params) => api.get('/vera/actions/unmatched-receivers', { params }),
  applyReceiverMatch: (payload) => api.post('/vera/actions/receiver-match', payload),
};

export const monitoringApi = {
  getAll:     ()     => api.get('/iis-monitoring'),
  importRows: (rows) => api.post('/iis-monitoring/import', { rows })
};

export const getApiMessage = (error, fallback = 'Something went wrong. Please try again.') =>
  error?.response?.data?.message || error?.response?.data?.errors?.[0]?.message || fallback;

