import axios from 'axios';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000/api';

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
  me: () => api.get('/auth/me')
};

export const dashboardApi = {
  getAnalytics: () => api.get('/dashboard/analytics')
};

export const adminApi = {
  getUsers: (params) => api.get('/admin/users', { params }),
  updateUser: (id, payload) => api.patch(`/admin/users/${id}`, payload),
  approveUser: (id) => api.patch(`/admin/users/${id}/approve`),
  deleteUser: (id) => api.delete(`/admin/users/${id}`),
  getLogs: (params) => api.get('/admin/logs', { params }),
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
  saveAccessPolicy: (policy) => api.put('/admin/access-policy', { policy })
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
  getAll:      (params) => api.get('/iis-transactions', { params }),
  importRows:  (rows, config = {}) => api.post('/iis-transactions/import', { rows }, config),
  clear:       ()       => api.delete('/iis-transactions')
};

export const monitoringApi = {
  getAll:     ()     => api.get('/iis-monitoring'),
  importRows: (rows) => api.post('/iis-monitoring/import', { rows })
};

export const getApiMessage = (error, fallback = 'Something went wrong. Please try again.') =>
  error?.response?.data?.message || error?.response?.data?.errors?.[0]?.message || fallback;

