import {
  BarChartOutlined,
  BgColorsOutlined,
  BellOutlined,
  CheckOutlined,
  DatabaseOutlined,
  DeleteOutlined,
  MoonOutlined,
  ReloadOutlined,
  RobotOutlined,
  SaveOutlined,
  SearchOutlined,
  SettingOutlined,
  SunOutlined,
  UserOutlined
} from '@ant-design/icons';
import { Alert, Badge, Button, Card, Collapse, Empty, Flex, List, Popconfirm, Select, Slider, Space, Switch, Table, Tabs, Tag, Tooltip, Typography } from 'antd';
import { motion } from 'framer-motion';
import { useEffect, useState } from 'react';
import Swal from 'sweetalert2';
import VeraSettings from '../components/vera/VeraSettings.jsx';
import { useAuth } from '../context/useAuth.js';
import { useTheme } from '../context/ThemeContext.jsx';
import { api, authApi, adminApi, getApiMessage } from '../services/api.js';
import { refreshHolidayDecorSetting } from '../components/holiday/useHolidayDecorSetting.js';
import { listAppNotifications, markAllNotificationsRead } from '../utils/appNotifications.js';
import { canEdit } from '../utils/accessPolicy.js';
import {
  loadDashboardSettings,
  saveDashboardSettings,
  resetDashboardSettings,
  loadKnownSections
} from '../utils/dashboardSettings.js';

const { Title, Text } = Typography;

const fadeIn = {
  initial: { opacity: 0, y: 12 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: 0.3 }
};

export default function SettingsPage() {
  const { mode, applySettings, palette, PRESET_COLORS } = useTheme();
  const { user, refreshUser } = useAuth();
  const [draftMode, setDraftMode] = useState(mode);
  const [draftPalette, setDraftPalette] = useState({ ...palette });
  const [saved, setSaved] = useState(false);
  const [notifications, setNotifications] = useState([]);
  const [draftDashboard, setDraftDashboard] = useState(() => loadDashboardSettings());
  const [savedDashboard, setSavedDashboard] = useState(() => loadDashboardSettings());
  const [dashboardSaved, setDashboardSaved] = useState(false);
  const [knownSections] = useState(() => loadKnownSections());
  const [dupPreview, setDupPreview] = useState(null);
  const [dupLoading, setDupLoading] = useState(false);
  const [deduping, setDeduping] = useState(false);

  // Seed draft from server preferences on first load
  useEffect(() => {
    if (user?.preferences?.dashboardSettings) {
      const merged = { ...loadDashboardSettings(), ...user.preferences.dashboardSettings };
      setDraftDashboard(merged);
      setSavedDashboard(merged);
      saveDashboardSettings(merged);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.preferences?.dashboardSettings?.defaultTrendSection]);

  useEffect(() => {
    const themeSettings = user?.preferences?.themeSettings;
    if (!themeSettings?.palette) return;
    const nextMode = themeSettings.mode === 'dark' ? 'dark' : 'light';
    const nextPalette = { ...palette, ...themeSettings.palette };
    setDraftMode(nextMode);
    setDraftPalette(nextPalette);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.preferences?.themeSettings]);

  useEffect(() => {
    setDraftMode(mode);
    setDraftPalette({ ...palette });
  }, [mode, palette]);

  useEffect(() => {
    const refresh = () => listAppNotifications().then(setNotifications).catch(() => {});
    refresh();
    window.addEventListener('embr3:notifications-changed', refresh);
    return () => window.removeEventListener('embr3:notifications-changed', refresh);
  }, []);

  const isDraftDark = draftMode === 'dark';
  const hasChanges = draftMode !== mode || JSON.stringify(draftPalette) !== JSON.stringify(palette);
  const hasDashboardChanges = JSON.stringify(draftDashboard) !== JSON.stringify(savedDashboard);
  const canEditSettings = canEdit(user, 'page_settings');
  // VERA's configuration decides what the assistant may read and change for every
  // user, and which vendor their questions are sent to — so the tab is only shown
  // to the roles the server will accept a change from.
  const canConfigureVera = user?.role === 'admin' || user?.role === 'developer';

  // Christmas decorations: one switch for everyone, so admins and developers
  // only (the server's requireAdmin). Saved at once, apart from the per-user
  // appearance draft above.
  const canManageHolidayDecor = canConfigureVera;
  const [holidayDecorEnabled, setHolidayDecorEnabled] = useState(null);
  const [holidayDecorSaving, setHolidayDecorSaving] = useState(false);

  useEffect(() => {
    if (!canManageHolidayDecor) return;
    api.get('/auth/holiday-decor')
      .then(({ data }) => setHolidayDecorEnabled(data?.enabled !== false))
      .catch(() => setHolidayDecorEnabled(true));
  }, [canManageHolidayDecor]);

  const handleHolidayDecorChange = async (enabled) => {
    setHolidayDecorSaving(true);
    try {
      await adminApi.saveHolidayDecor(enabled);
      setHolidayDecorEnabled(enabled);
      refreshHolidayDecorSetting(enabled);
    } catch (err) {
      Swal.fire({ icon: 'error', title: 'Could not save', text: getApiMessage(err) });
    } finally {
      setHolidayDecorSaving(false);
    }
  };

  const handleSave = async () => {
    try {
      await authApi.updatePreferences({ themeSettings: { mode: draftMode, palette: draftPalette } });
      applySettings(draftMode, draftPalette);
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
      await refreshUser?.();
      Swal.fire({ title: 'Settings saved', text: 'Appearance preferences have been applied.', icon: 'success', timer: 1800, showConfirmButton: false });
    } catch (error) {
      Swal.fire({ title: 'Settings not saved', text: getApiMessage(error, 'Could not save appearance preferences.'), icon: 'error', timer: 2200, showConfirmButton: false });
    }
  };

  const handleReset = () => {
    setDraftPalette({ primaryColor: '#1677ff', darkPrimaryColor: '#38bdf8', darkSurfaceColor: '#18191a', borderRadius: 6 });
    setDraftMode('light');
  };

  const handleSaveDashboard = async () => {
    const next = saveDashboardSettings(draftDashboard);
    setSavedDashboard(next);
    setDashboardSaved(true);
    setTimeout(() => setDashboardSaved(false), 2500);
    // Persist to server so the setting survives logout/login on any device
    try {
      await authApi.updatePreferences({ dashboardSettings: next });
    } catch {
      // Non-fatal: local setting already applied
    }
    Swal.fire({ title: 'Dashboard settings saved', text: 'Dashboard preferences have been applied.', icon: 'success', timer: 1800, showConfirmButton: false });
  };

  const handleResetDashboard = () => {
    const next = resetDashboardSettings();
    setDraftDashboard(next);
    setSavedDashboard(next);
  };

  const handlePreviewDuplicates = async () => {
    setDupLoading(true);
    try {
      const res = await adminApi.previewIisDuplicates();
      setDupPreview(res.data);
    } catch {
      Swal.fire({ title: 'Error', text: 'Could not fetch duplicate preview.', icon: 'error', timer: 2000, showConfirmButton: false });
    } finally {
      setDupLoading(false);
    }
  };

  const handleDedup = async () => {
    setDeduping(true);
    try {
      const res = await adminApi.deduplicateIisRecords();
      setDupPreview(null);
      Swal.fire({ title: 'Done', text: `Removed ${res.data.removed} duplicate record(s).`, icon: 'success', timer: 2500, showConfirmButton: false });
    } catch {
      Swal.fire({ title: 'Error', text: 'Deduplication failed.', icon: 'error', timer: 2000, showConfirmButton: false });
    } finally {
      setDeduping(false);
    }
  };

  const colorSwatches = (field) => (
    <div className="appearance-color-grid">
      {PRESET_COLORS.map((preset) => (
        <Tooltip title={preset.label} key={`${field}-${preset.value}`}>
          <button
            type="button"
            aria-label={preset.label}
            onClick={() => setDraftPalette((p) => ({ ...p, [field]: preset.value }))}
            disabled={!canEditSettings}
            className={draftPalette[field] === preset.value ? 'appearance-swatch is-active' : 'appearance-swatch'}
            style={{ background: preset.value }}
          />
        </Tooltip>
      ))}
      <input
        type="color"
        value={draftPalette[field] || '#1677ff'}
        onChange={(e) => setDraftPalette((p) => ({ ...p, [field]: e.target.value }))}
        disabled={!canEditSettings}
        className="appearance-color-input"
      />
    </div>
  );

  const appearanceItems = [
    {
      key: 'mode',
      label: (
        <div className="appearance-collapse-label">
          <span><MoonOutlined /> Theme Mode</span>
          <Tag>{isDraftDark ? 'Dark' : 'Light'}</Tag>
        </div>
      ),
      children: (
        <Space align="center" wrap className="appearance-mode-control">
          <SunOutlined style={{ color: '#faad14' }} />
          <Switch checked={isDraftDark} disabled={!canEditSettings} onChange={(v) => setDraftMode(v ? 'dark' : 'light')} />
          <MoonOutlined style={{ color: '#6366f1' }} />
        </Space>
      )
    },
    {
      key: 'color',
      label: (
        <div className="appearance-collapse-label">
          <span><BgColorsOutlined /> Primary Color</span>
          <Tag color={draftPalette.primaryColor}>{draftPalette.primaryColor}</Tag>
        </div>
      ),
      children: (
        <div className="appearance-color-tools">
          <Text type="secondary">Light mode accent used by menus, buttons, and highlights.</Text>
          {colorSwatches('primaryColor')}
        </div>
      )
    },
    {
      key: 'dark-color',
      label: (
        <div className="appearance-collapse-label">
          <span><BgColorsOutlined /> Dark Mode Colors</span>
          <Tag color={draftPalette.darkPrimaryColor}>{draftPalette.darkPrimaryColor}</Tag>
        </div>
      ),
      children: (
        <div className="appearance-color-tools">
          <Text type="secondary">Dark accent color</Text>
          {colorSwatches('darkPrimaryColor')}
          <Text type="secondary">Dark surface color</Text>
          <input
            type="color"
            value={draftPalette.darkSurfaceColor || '#18191a'}
            onChange={(e) => setDraftPalette((p) => ({ ...p, darkSurfaceColor: e.target.value }))}
            disabled={!canEditSettings}
            className="appearance-surface-input"
          />
        </div>
      )
    },
    {
      key: 'radius',
      label: (
        <div className="appearance-collapse-label">
          <span>Border Radius</span>
          <Tag>{draftPalette.borderRadius}px</Tag>
        </div>
      ),
      children: (
        <Slider
          min={0}
          max={16}
          step={1}
          value={draftPalette.borderRadius}
          onChange={(v) => setDraftPalette((p) => ({ ...p, borderRadius: v }))}
          disabled={!canEditSettings}
          marks={{ 0: 'Sharp', 8: '8', 16: 'Round' }}
          tooltip={{ formatter: (v) => `${v}px` }}
        />
      )
    },
    canManageHolidayDecor && {
      key: 'holiday',
      label: (
        <div className="appearance-collapse-label">
          <span>Christmas Decorations</span>
          <Tag color={holidayDecorEnabled === false ? 'default' : 'green'}>
            {holidayDecorEnabled === false ? 'Off' : 'On'}
          </Tag>
        </div>
      ),
      children: (
        <div style={{ display: 'grid', gap: 6 }}>
          <Space align="center" wrap>
            <Switch
              checked={holidayDecorEnabled !== false}
              loading={holidayDecorEnabled === null || holidayDecorSaving}
              onChange={handleHolidayDecorChange}
              checkedChildren="On"
              unCheckedChildren="Off"
            />
            <Text>Snow in the sidebar, parols in the header and a decorated sign-in page</Text>
          </Space>
          <Text type="secondary">Applies to everyone and saves right away. Shows only from Dec 1 to Jan 6.</Text>
        </div>
      )
    }
  ].filter(Boolean);

  const tabItems = [
    {
      key: 'appearance',
      label: <><SunOutlined /> Appearance</>,
      children: (
        <motion.div {...fadeIn}>
          <Card size="small" className="settings-appearance-card">
            <Collapse size="small" items={appearanceItems} defaultActiveKey={['mode', 'color', 'dark-color', 'radius', 'holiday']} />
            <Space wrap style={{ marginTop: 14 }}>
              {hasChanges && <Alert type="warning" showIcon title="Unsaved changes" style={{ padding: '4px 10px' }} />}
              {saved && !hasChanges && <Alert type="success" showIcon title="Settings saved" style={{ padding: '4px 10px' }} />}
              <Button type="primary" size="small" disabled={!hasChanges || !canEditSettings} onClick={handleSave} icon={<CheckOutlined />}>Save Changes</Button>
              <Button size="small" onClick={handleReset} disabled={!hasChanges || !canEditSettings} icon={<ReloadOutlined />}>Reset</Button>
            </Space>
          </Card>
        </motion.div>
      )
    },
    {
      key: 'notifications',
      label: <><BellOutlined /> Notifications</>,
      children: (
        <motion.div {...fadeIn}>
          <Card
            size="small"
            extra={<Button size="small" onClick={() => markAllNotificationsRead()}>Mark all read</Button>}
          >
            {notifications.length === 0 ? (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No notifications" />
            ) : (
              <List
                size="small"
                dataSource={notifications}
                renderItem={(item) => (
                  <List.Item>
                    <List.Item.Meta
                      avatar={<Badge status={item.read ? 'default' : item.type === 'warning' ? 'warning' : 'processing'} />}
                      title={<Text strong={!item.read} style={{ fontSize: 12 }}>{item.title}</Text>}
                      description={
                        <Flex vertical gap={0}>
                          <Text type="secondary" style={{ fontSize: 11 }}>{item.message}</Text>
                          <Text type="secondary" style={{ fontSize: 10 }}>{item.source} - {new Date(item.createdAt).toLocaleString()}</Text>
                        </Flex>
                      }
                    />
                  </List.Item>
                )}
              />
            )}
          </Card>
        </motion.div>
      )
    },
    {
      key: 'dashboard',
      label: <><BarChartOutlined /> Dashboard</>,
      children: (
        <motion.div {...fadeIn}>
          <Card size="small" className="settings-formula-card">
            <Flex vertical gap={12}>
              <Alert
                type="info"
                showIcon
                title="Dashboard Preferences"
                description="Configure default views and chart behavior for the IIS Monitoring Dashboard."
              />
              <Card size="small">
                <Flex vertical gap={8}>
                  <Text strong style={{ fontSize: 12 }}>Monthly Trends — Default Section</Text>
                  <Text type="secondary" style={{ fontSize: 11 }}>
                    The section pre-selected in the Monthly Trends by Section chart when the dashboard loads.
                  </Text>
                  <Select
                    size="small"
                    allowClear
                    placeholder="All Sections (no default)"
                    value={draftDashboard.defaultTrendSection || undefined}
                    disabled={!canEditSettings}
                    onChange={(value) => setDraftDashboard((prev) => ({ ...prev, defaultTrendSection: value || '' }))}
                    style={{ maxWidth: 380 }}
                    options={[
                      { value: '', label: 'All Sections (no default)' },
                      ...knownSections.map((s) => ({ value: s, label: s })),
                    ]}
                    showSearch
                    filterOption={(input, option) =>
                      String(option?.label ?? '').toLowerCase().includes(input.toLowerCase())
                    }
                  />
                </Flex>
              </Card>
              <Space wrap>
                {hasDashboardChanges && <Alert type="warning" showIcon title="Unsaved changes" style={{ padding: '4px 10px' }} />}
                {dashboardSaved && !hasDashboardChanges && <Alert type="success" showIcon title="Settings saved" style={{ padding: '4px 10px' }} />}
                <Button type="primary" size="small" disabled={!hasDashboardChanges || !canEditSettings} onClick={handleSaveDashboard} icon={<SaveOutlined />}>Save</Button>
                <Button size="small" onClick={handleResetDashboard} disabled={!canEditSettings} icon={<ReloadOutlined />}>Reset to Default</Button>
              </Space>
            </Flex>
          </Card>
        </motion.div>
      )
    },
    canConfigureVera && {
      key: 'vera',
      label: <><RobotOutlined /> VERA Assistant</>,
      children: (
        <motion.div {...fadeIn}>
          <VeraSettings canEditSettings={canEditSettings} />
        </motion.div>
      )
    },
    {
      key: 'data-management',
      label: <><DatabaseOutlined /> Data Management</>,
      children: (
        <motion.div {...fadeIn}>
          <Card size="small">
            <Flex vertical gap={12}>
              <Alert
                type="warning"
                showIcon
                title="IIS Record Deduplication"
                description="Finds and removes duplicate backup records in the iis-data collection. Keeps the most recently synced copy of each record. Preview before removing."
              />
              <Space wrap>
                <Button
                  loading={dupLoading}
                  icon={<SearchOutlined />}
                  onClick={handlePreviewDuplicates}
                  disabled={!canEditSettings}
                >
                  Preview Duplicates
                </Button>
                {dupPreview && (
                  <Popconfirm
                    title={`Remove ${dupPreview.totalDuplicates} duplicate record(s)?`}
                    description="This action cannot be undone."
                    onConfirm={handleDedup}
                    okText="Remove"
                    okType="danger"
                    disabled={!dupPreview.totalDuplicates}
                  >
                    <Button
                      danger
                      icon={<DeleteOutlined />}
                      loading={deduping}
                      disabled={!dupPreview.totalDuplicates || !canEditSettings}
                    >
                      Remove {dupPreview.totalDuplicates} Duplicate{dupPreview.totalDuplicates !== 1 ? 's' : ''}
                    </Button>
                  </Popconfirm>
                )}
              </Space>
              {dupPreview && (
                <Card size="small">
                  {dupPreview.groups === 0 ? (
                    <Alert type="success" showIcon title="No duplicates found." />
                  ) : (
                    <Flex vertical gap={8}>
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        {dupPreview.groups} duplicate group{dupPreview.groups !== 1 ? 's' : ''} — <Text strong>{dupPreview.totalDuplicates}</Text> record{dupPreview.totalDuplicates !== 1 ? 's' : ''} to remove (showing up to 10 groups)
                      </Text>
                      <Table
                        size="small"
                        dataSource={dupPreview.samples}
                        rowKey={(_, i) => i}
                        pagination={false}
                        columns={[
                          { title: 'Receiver', dataIndex: 'receiver', key: 'receiver', width: 160 },
                          { title: 'Company / Transaction', key: 'details', ellipsis: true, render: (_, r) => `${r.companyDetails || '—'} · ${r.transactionDetails || '—'}` },
                          { title: 'Start Date', dataIndex: 'startDate', key: 'startDate', width: 120 },
                          { title: 'Dupes', dataIndex: 'duplicateCount', key: 'dup', width: 70, align: 'center' },
                        ]}
                      />
                    </Flex>
                  )}
                </Card>
              )}
            </Flex>
          </Card>
        </motion.div>
      )
    }
  ];

  return (
    <motion.div className="page-container" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.3 }}>
      <div className="settings-hero">
        <div className="settings-hero-icon">
          <SettingOutlined />
        </div>
        <div className="settings-hero-copy">
          <Text className="settings-hero-eyebrow">System Configuration</Text>
          <Title level={3} className="settings-hero-title">Settings</Title>
          <Text className="settings-hero-subtitle">
            Manage appearance, dashboard behavior, notifications and data-management tools for the IIS Transaction Monitoring System.
          </Text>
        </div>
        <div className="settings-hero-meta">
          <Tag icon={<UserOutlined />} className="settings-hero-tag">{user?.name || 'Operator'}</Tag>
          <Tag color={canEditSettings ? 'success' : 'default'} className="settings-hero-tag">
            {canEditSettings ? 'Editor access' : 'Read-only access'}
          </Tag>
        </div>
      </div>

      {!canEditSettings && (
        <Alert
          type="info"
          showIcon
          className="settings-access-alert"
          message="You are viewing settings in read-only mode. Changes are disabled for your role."
        />
      )}

      <Card size="small" className="settings-tabs-card" styles={{ body: { padding: 12 } }}>
        <Tabs items={tabItems.filter(Boolean)} type="card" size="small" tabBarGutter={4} />
      </Card>
    </motion.div>
  );
}
