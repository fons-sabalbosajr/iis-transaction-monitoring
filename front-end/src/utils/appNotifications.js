import { secureStorage } from './secureStorage.js';

const NOTIFICATIONS_KEY = 'app.notifications';

export const listAppNotifications = async () => {
  const rows = await secureStorage.getItem(NOTIFICATIONS_KEY);
  return Array.isArray(rows) ? rows : [];
};

export const saveAppNotifications = (rows) => secureStorage.setItem(NOTIFICATIONS_KEY, rows.slice(0, 50));

export const addAppNotification = async ({ type = 'info', title, message, source = 'System' }) => {
  const current = await listAppNotifications();
  const existing = current.find((item) => item.title === title && item.message === message && item.source === source);
  if (existing) return existing;
  const item = {
    id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
    type,
    title,
    message,
    source,
    createdAt: new Date().toISOString(),
    read: false
  };
  await saveAppNotifications([item, ...current]);
  window.dispatchEvent(new CustomEvent('embr3:notifications-changed'));
  return item;
};

export const markAllNotificationsRead = async () => {
  const current = await listAppNotifications();
  await saveAppNotifications(current.map((item) => ({ ...item, read: true })));
  window.dispatchEvent(new CustomEvent('embr3:notifications-changed'));
};
