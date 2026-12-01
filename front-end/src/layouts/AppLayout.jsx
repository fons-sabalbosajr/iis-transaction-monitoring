import {
  ApartmentOutlined,
  BarChartOutlined,
  BellOutlined,
  CheckCircleOutlined,
  CloudServerOutlined,
  CodeOutlined,
  DashboardOutlined,
  FieldTimeOutlined,
  FileTextOutlined,
  LogoutOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  MoonOutlined,
  SearchOutlined,
  SettingOutlined,
  SunOutlined,
  TeamOutlined,
  UploadOutlined,
  UserOutlined,
  UserSwitchOutlined,
  WarningOutlined
} from '@ant-design/icons';
import { AutoComplete, Avatar, Badge, Button, Card, Col, Collapse, Dropdown, Empty, Grid, Layout, Menu, Modal, Row, Skeleton, Space, Statistic, Table, Tabs, Tag, Tooltip, Typography } from 'antd';
import { motion } from 'framer-motion';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import BrandLogo from '../components/BrandLogo.jsx';
import ProfileModal from '../components/ProfileModal.jsx';
import TransactionUploadModal from '../components/TransactionUploadModal.jsx';
import VeraChat from '../components/vera/VeraChat.jsx';
import { useAuth } from '../context/useAuth.js';
import { useTheme } from '../context/ThemeContext.jsx';
import { adminApi, dashboardApi, personnelApi, transactionApi } from '../services/api.js';
import { addAppNotification, listAppNotifications, markAllNotificationsRead } from '../utils/appNotifications.js';
import { canEdit, hasAccess } from '../utils/accessPolicy.js';
import { secureStorage } from '../utils/secureStorage.js';
import { buildMatcher, normalizeSearch as normalizeSearchName, searchHaystack } from '../utils/searchText.js';
import { useDebouncedValue } from '../utils/useDebouncedValue.js';
import { HeaderLanterns, HolidayGarland, HolidaySiderLayer } from '../components/holiday/HolidayDecor.jsx';
import { useHolidayOn } from '../components/holiday/useHolidayOn.js';

const { Header, Sider, Content, Footer } = Layout;
const { useBreakpoint } = Grid;
const { Text } = Typography;
const APP_LOG_LAST_SEEN_KEY = 'embr3.appLogs.lastSeenAt';
let _headerEmployeeRows = null;
let _headerEmployeeRequest = null;
const _employeeTransactionCache = new Map();

const toNumber = (value) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
};

const parseProfileDate = (value) => {
  if (!value) return 0;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 0 : date.getTime();
};

const avgSpeedMeta = (days) => {
  const value = toNumber(days);
  if (value <= 7) return { label: 'Fast', color: 'success', hex: '#10b981' };
  if (value <= 30) return { label: 'Fair', color: 'warning', hex: '#f59e0b' };
  return { label: 'Slow', color: 'error', hex: '#e11d48' };
};

const compactDate = (value) => {
  const time = parseProfileDate(value);
  if (!time) return '-';
  return new Date(time).toLocaleDateString(undefined, { month: 'short', day: '2-digit', year: 'numeric' });
};

const shiftMonthKey = (monthKey, offset) => {
  const [year, month] = String(monthKey || '').split('-').map(Number);
  if (!year || !month) return monthKey;
  const date = new Date(Date.UTC(year, month - 1 + offset, 1));
  return date.toISOString().slice(0, 7);
};

const monthLabel = (monthKey) => new Date(`${monthKey}-01T00:00:00Z`)
  .toLocaleDateString(undefined, { month: 'short', year: 'numeric', timeZone: 'UTC' });

export default function AppLayout() {
  const [collapsed, setCollapsed] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [employeeProfileOpen, setEmployeeProfileOpen] = useState(false);
  const [employeeProfile, setEmployeeProfile] = useState(null);
  const [employeeSearch, setEmployeeSearch] = useState('');
  // Filtering the whole roster on every keystroke made the header search feel
  // sticky once the personnel list grew.
  const debouncedEmployeeSearch = useDebouncedValue(employeeSearch, 200);
  const [employeeRows, setEmployeeRows] = useState([]);
  const [employeeSearchLoading, setEmployeeSearchLoading] = useState(false);
  const [employeeProfileLoading, setEmployeeProfileLoading] = useState(false);
  const [sysNotifs, setSysNotifs] = useState([]);
  const [appLogNotifs, setAppLogNotifs] = useState([]);
  const [currentTime, setCurrentTime] = useState(() => new Date());
  const [sourceConfig, setSourceConfig] = useState({ mode: 'excel', label: 'Excel Uploading' });
  const [dashboardSetupStatus, setDashboardSetupStatus] = useState(null);
  const { user, logout } = useAuth();
  // Christmas decorations, Dec 1 – Jan 6, unless an admin switched them off.
  const holidayOn = useHolidayOn();
  const { isDark, toggleMode } = useTheme();
  const screens = useBreakpoint();
  const isMobile = !screens.md;
  const location = useLocation();
  const navigate = useNavigate();
  const isIisSourceMode = sourceConfig.mode === 'iis';
  const canViewSettings = hasAccess(user, 'page_settings');
  const canCheckHrpms = canEdit(user, 'iis_personnel_sync');
  const isGuestUser = user?.role === 'guest';
  const canViewAppLogs = user?.role === 'admin' || hasAccess(user, 'page_developer');
  const dashboardSetupActive = user?.role === 'admin' && Boolean(dashboardSetupStatus?.running);

  const loadEmployeeSearchData = useCallback(async () => {
    if (_headerEmployeeRows?.length) {
      setEmployeeRows(_headerEmployeeRows);
      return _headerEmployeeRows;
    }
    setEmployeeSearchLoading(true);
    try {
      if (!_headerEmployeeRequest) {
        _headerEmployeeRequest = personnelApi.getAll().finally(() => {
          _headerEmployeeRequest = null;
        });
      }
      const personnelRes = await _headerEmployeeRequest;
      const rows = personnelRes.data.data || [];
      _headerEmployeeRows = rows;
      setEmployeeRows(rows);
      return rows;
    } catch {
      setEmployeeRows([]);
      return [];
    } finally {
      setEmployeeSearchLoading(false);
    }
  }, []);

  // Live clock
  useEffect(() => {
    const timer = setInterval(() => setCurrentTime(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  // One-time HRPMS connection check on mount
  useEffect(() => {
    const refreshNotifications = () => listAppNotifications().then(setSysNotifs).catch(() => {});
    if (!canCheckHrpms) return undefined;
    refreshNotifications();
    personnelApi.getHrpmsStatus()
      .then((res) => {
        const s = res.data;
        if (s.ok === false) {
          addAppNotification({ type: 'warning', title: 'HRPMS Connection Warning', message: s.message, source: 'HRPMS' })
            .then(refreshNotifications)
            .catch(() => {});
        }
      })
      .catch(() => {}); // silent if API unreachable
    window.addEventListener('embr3:notifications-changed', refreshNotifications);
    return () => window.removeEventListener('embr3:notifications-changed', refreshNotifications);
  }, [canCheckHrpms]);

  useEffect(() => {
    const loadSourceConfig = () => {
      transactionApi.getSourceConfig()
        .then((res) => setSourceConfig(res.data || { mode: 'excel', label: 'Excel Uploading' }))
        .catch(() => setSourceConfig({ mode: 'excel', label: 'Excel Uploading' }));
    };
    const handleSourceChanged = (event) => setSourceConfig(event.detail || { mode: 'excel', label: 'Excel Uploading' });
    loadSourceConfig();
    window.addEventListener('embr3:monitoring-source-changed', handleSourceChanged);
    return () => window.removeEventListener('embr3:monitoring-source-changed', handleSourceChanged);
  }, []);

  useEffect(() => {
    if (user?.role !== 'admin') {
      setDashboardSetupStatus(null);
      return undefined;
    }
    // Poll fast only while a setup is actually running. A flat 1.5s poll cost
    // every open admin tab ~600 requests per 15 minutes — background tabs
    // included — which alone could exhaust the API rate limit and lock the admin
    // out of signing in and uploading.
    let mounted = true;
    let timeoutId = null;
    const loadSetupStatus = async () => {
      let running = false;
      if (!document.hidden) {
        try {
          const { data } = await dashboardApi.getSetupStatus();
          running = Boolean(data?.running);
          if (mounted) setDashboardSetupStatus(data || null);
        } catch {
          if (mounted) setDashboardSetupStatus(null);
        }
      }
      if (mounted) timeoutId = window.setTimeout(loadSetupStatus, running ? 1500 : 30000);
    };
    loadSetupStatus();
    return () => {
      mounted = false;
      window.clearTimeout(timeoutId);
    };
  }, [user?.role]);

  useEffect(() => {
    if (dashboardSetupActive && location.pathname !== '/dashboard') {
      navigate('/dashboard', { replace: true });
    }
  }, [dashboardSetupActive, location.pathname, navigate]);

  useEffect(() => {
    if (!canViewAppLogs) {
      setAppLogNotifs([]);
      return undefined;
    }

    let mounted = true;
    const loadAppLogs = async () => {
      try {
        const { data } = await adminApi.getLogNotifications();
        if (!mounted) return;
        const logs = data.logs || [];
        const lastSeen = Number(secureStorage.getItemSync(APP_LOG_LAST_SEEN_KEY) || 0);
        setAppLogNotifs(logs.map((log) => ({
          id: `log-${log._id}`,
          type: log.level === 'error' ? 'error' : log.level === 'warn' ? 'warning' : 'info',
          title: log.action || 'App log',
          message: `${log.details || log.actor || 'System activity recorded'}${log.actor === 'public' && log.ip ? ` from ${log.ip}` : ''}`,
          ip: log.ip || '',
          source: 'App Logs',
          createdAt: log.createdAt,
          read: !(new Date(log.createdAt).getTime() > lastSeen),
        })));
      } catch {
        if (mounted) setAppLogNotifs([]);
      }
    };

    loadAppLogs();
    const intervalId = window.setInterval(() => loadAppLogs(), 45000);
    return () => {
      mounted = false;
      window.clearInterval(intervalId);
    };
  }, [canViewAppLogs]);

  const [openMenuKeys, setOpenMenuKeys] = useState([]);

  const notificationMenuItems = useMemo(() => {
    const rows = [...appLogNotifs, ...sysNotifs]
      .sort((left, right) => new Date(right.createdAt) - new Date(left.createdAt));
    if (rows.length === 0) {
      return [{ key: 'empty', label: <Text type="secondary" style={{ fontSize: 12 }}>No notifications</Text>, disabled: true }];
    }
    const items = rows.slice(0, 8).map((item) => ({
      key: item.id,
      icon: item.source === 'App Logs'
        ? <FileTextOutlined />
        : item.type === 'warning'
          ? <WarningOutlined style={{ color: '#faad14' }} />
          : <BellOutlined />,
      label: (
        <div className={`notification-panel-item ${item.read ? '' : 'is-unread'}`}>
          <div className="notification-panel-title">{item.title}</div>
          <div className="notification-panel-message">{item.message}</div>
          <div className="notification-panel-meta">
            <Tag color={item.type === 'error' ? 'error' : item.type === 'warning' ? 'warning' : 'processing'}>{item.source}</Tag>
            {item.ip && <Tag color="default">IP {item.ip}</Tag>}
            <span>{new Date(item.createdAt).toLocaleString()}</span>
          </div>
        </div>
      )
    }));
    if (canViewAppLogs) {
      items.push(
        { key: 'app-log-divider', type: 'divider' },
        {
          key: 'previous-app-logs',
          icon: <FileTextOutlined />,
          label: 'See previous notifications',
          onClick: () => navigate('/developer?tab=logs'),
        },
      );
    }
    return items;
  }, [appLogNotifs, canViewAppLogs, navigate, sysNotifs]);

  const unreadCount = sysNotifs.filter((item) => !item.read).length + appLogNotifs.filter((item) => !item.read).length;
  const markNotificationsRead = () => {
    if (sysNotifs.some((item) => !item.read)) markAllNotificationsRead().catch(() => {});
    const latestLogTime = appLogNotifs.reduce((latest, item) => Math.max(latest, new Date(item.createdAt).getTime()), 0);
    if (latestLogTime) {
      secureStorage.setItemSync(APP_LOG_LAST_SEEN_KEY, String(latestLogTime));
      setAppLogNotifs((prev) => prev.map((item) => ({ ...item, read: true })));
    }
  };

  const selectedKey = useMemo(() => {
    const path = location.pathname;
    if (path === '/' || path === '/dashboard') return '/dashboard';
    return path;
  }, [location.pathname]);

  const selectedMenuKeys = useMemo(() => {
    if (selectedKey === '/iis-transactions') {
      return ['/iis-transactions', '/iis-transactions-shortcut'];
    }
    return [selectedKey];
  }, [selectedKey]);

  const employeeSearchOptions = useMemo(() => {
    if (normalizeSearchName(debouncedEmployeeSearch).length < 2) return [];
    // One matcher built per query rather than re-normalising the term for every
    // row, and token-based so "santos larizze" finds "Larizze Anne A. Santos".
    const matches = buildMatcher(debouncedEmployeeSearch);
    return employeeRows
      .filter((employee) => matches(searchHaystack(
        employee.name,
        employee.embId,
        employee.division,
        employee.section,
      )))
      .slice(0, 10)
      .map((employee) => ({
        value: String(employee._id),
        label: (
          <div className="header-search-option">
            <strong>{employee.name}</strong>
            <span>{[employee.embId, employee.section, employee.division].filter(Boolean).join(' - ')}</span>
          </div>
        ),
        employee,
      }));
  }, [employeeRows, debouncedEmployeeSearch]);

  const openEmployeeProfile = async (employee) => {
    if (!employee) return;
    setEmployeeProfile({ employee, group: null, transactions: [] });
    setEmployeeProfileOpen(true);
    setEmployeeProfileLoading(true);
    setEmployeeSearch('');
    try {
      const cacheKey = String(employee._id || employee.name);
      let cachedProfile = _employeeTransactionCache.get(cacheKey) || null;
      if (!cachedProfile) {
        const res = await transactionApi.getEmployeeProfile({
          employeeId: employee._id,
          employeeName: employee.name,
        });
        cachedProfile = res.data.data || { employee, group: null, transactions: [] };
        _employeeTransactionCache.set(cacheKey, cachedProfile);
      }
      setEmployeeProfile({
        employee: { ...employee, ...(cachedProfile.employee || {}) },
        group: cachedProfile.group || null,
        transactions: cachedProfile.transactions || [],
      });
    } catch {
      setEmployeeProfile((prev) => prev || { employee, group: null, transactions: [] });
    } finally {
      setEmployeeProfileLoading(false);
    }
  };

  const employeeTypeRows = useMemo(() => {
    const group = employeeProfile?.group;
    const counts = group?.typeCounts || {};
    return Object.keys(counts).length
      ? Object.entries(counts).map(([type, count]) => ({
        key: type,
        type,
        count: Number(count || 0),
      })).sort((left, right) => right.count - left.count)
      : (group?.types || []).map((type) => ({
      key: type,
      type,
      count: 0,
    }));
  }, [employeeProfile]);

  const employeeTransactions = useMemo(
    () => [...(employeeProfile?.transactions || [])]
      .sort((left, right) => parseProfileDate(right.dateLastActed || right.dateStarted) - parseProfileDate(left.dateLastActed || left.dateStarted)),
    [employeeProfile],
  );

  const employeeStatusRows = useMemo(() => {
    const counts = employeeProfile?.group?.statusCounts || {};
    return Object.keys(counts).length
      ? Object.entries(counts).map(([status, count]) => ({ key: status, status, count: Number(count || 0) }))
      : (employeeProfile?.group?.statuses || []).map((status) => ({ key: status, status, count: 0 }));
  }, [employeeProfile]);

  const employeeTrendRows = useMemo(() => {
    const monthMap = new Map();
    employeeTransactions.forEach((row) => {
      const time = parseProfileDate(row.dateLastActed || row.dateStarted);
      if (!time) return;
      const key = new Date(time).toISOString().slice(0, 7);
      const label = new Date(`${key}-01T00:00:00Z`).toLocaleDateString(undefined, { month: 'short', year: 'numeric', timeZone: 'UTC' });
      monthMap.set(key, { key, label, count: (monthMap.get(key)?.count || 0) + 1 });
    });
    const rows = [...monthMap.values()].sort((left, right) => left.key.localeCompare(right.key));
    if (rows.length === 1) {
      const only = rows[0];
      return [
        { key: shiftMonthKey(only.key, -1), label: monthLabel(shiftMonthKey(only.key, -1)), count: 0 },
        only,
        { key: shiftMonthKey(only.key, 1), label: monthLabel(shiftMonthKey(only.key, 1)), count: 0 },
      ];
    }
    return rows;
  }, [employeeTransactions]);

  const employeeTrendChart = useMemo(() => {
    if (!employeeTrendRows.length) return null;
    const width = 320;
    const height = 118;
    const paddingX = 18;
    const paddingY = 16;
    const maxValue = Math.max(...employeeTrendRows.map((row) => row.count), 1);
    const points = employeeTrendRows.map((row, index) => {
      const x = employeeTrendRows.length === 1
        ? width / 2
        : paddingX + (index / (employeeTrendRows.length - 1)) * (width - paddingX * 2);
      const y = height - paddingY - (row.count / maxValue) * (height - paddingY * 2);
      return { ...row, x, y };
    });
    return {
      viewBox: `0 0 ${width} ${height}`,
      line: points.map((point) => `${point.x},${point.y}`).join(' '),
      area: `${paddingX},${height - paddingY} ${points.map((point) => `${point.x},${point.y}`).join(' ')} ${width - paddingX},${height - paddingY}`,
      points,
    };
  }, [employeeTrendRows]);

  const employeeAvgDays = toNumber(employeeProfile?.group?.avgDays);
  const employeeAvgMeta = avgSpeedMeta(employeeAvgDays);
  const employeeMaxTypeCount = Math.max(...employeeTypeRows.map((item) => item.count), 1);
  const employeeMaxStatusCount = Math.max(...employeeStatusRows.map((item) => item.count), 1);
  const employeeMaxTrendCount = Math.max(...employeeTrendRows.map((item) => item.count), 1);

  useEffect(() => {
    if (collapsed) {
      setOpenMenuKeys([]);
      return;
    }
    if (selectedKey.startsWith('/iis-')) setOpenMenuKeys(['iis']);
  }, [collapsed, selectedKey]);

  const menuItems = useMemo(() => {
    const navLabel = (path, label) => dashboardSetupActive && path !== '/dashboard'
      ? <span>{label}</span>
      : <Link to={path}>{label}</Link>;
    const iisChildren = [
      {
        key: '/iis-monitoring',
        accessKey: 'page_table_manager',
        icon: <BarChartOutlined />,
        disabled: dashboardSetupActive,
        label: navLabel('/iis-monitoring', 'Monitoring')
      },
      {
        key: '/iis-transactions',
        accessKey: 'page_iis_transactions',
        icon: <FileTextOutlined />,
        disabled: dashboardSetupActive,
        label: navLabel('/iis-transactions', 'Transactions')
      },
      {
        key: '/iis-accounts',
        accessKey: 'page_iis_accounts',
        icon: <UserSwitchOutlined />,
        disabled: dashboardSetupActive,
        label: navLabel('/iis-accounts', 'Accounts')
      },
      {
        key: '/iis-glitches',
        accessKey: 'page_iis_transactions',
        icon: <WarningOutlined />,
        disabled: dashboardSetupActive,
        label: navLabel('/iis-glitches', 'IIS Glitches')
      }
    ].filter((item) => hasAccess(user, item.accessKey));

    const items = [
      {
        key: '/iis-transactions-shortcut',
        accessKey: 'page_iis_transactions',
        icon: <UploadOutlined />,
        disabled: dashboardSetupActive,
        label: <span onClick={(e) => { e.preventDefault(); if (!dashboardSetupActive) setUploadOpen(true); }}>Upload Extracted Data</span>
      },
      {
        key: '/dashboard',
        accessKey: 'page_dashboard',
        icon: <DashboardOutlined />,
        label: navLabel('/dashboard', 'Dashboard')
      },
      iisChildren.length > 0 && {
        key: 'iis',
        icon: <CloudServerOutlined />,
        disabled: dashboardSetupActive,
        label: 'IIS Data Management',
        children: iisChildren
      },
      {
        key: '/settings',
        accessKey: 'page_settings',
        icon: <SettingOutlined />,
        disabled: dashboardSetupActive,
        label: navLabel('/settings', 'Settings')
      },
      {
        key: '/developer',
        accessKey: 'page_developer',
        icon: <CodeOutlined />,
        disabled: dashboardSetupActive,
        label: navLabel('/developer', 'Developer Manager')
      }
    ];

    return items.filter((item) => item && (!item.accessKey || hasAccess(user, item.accessKey)));
  }, [dashboardSetupActive, user]);

  const userMenuItems = useMemo(() => [
    {
      key: 'profile-info',
      icon: <UserOutlined />,
      label: (
        <div style={{ lineHeight: 1.4, padding: '2px 0' }}>
          <div style={{ fontWeight: 600 }}>{user?.name || 'Operator'}</div>
          <div style={{ fontSize: 12, opacity: 0.65 }}>{user?.email}</div>
        </div>
      ),
      disabled: true
    },
    { type: 'divider' },
    !isGuestUser && {
      key: 'view-profile',
      icon: <UserOutlined />,
      label: 'View Profile',
      onClick: () => setProfileOpen(true)
    },
    canViewSettings && {
      key: 'settings',
      icon: <SettingOutlined />,
      label: 'Settings',
      onClick: () => navigate('/settings')
    },
    { type: 'divider' },
    {
      key: 'logout',
      icon: <LogoutOutlined />,
      label: 'Sign out',
      danger: true,
      onClick: logout
    }
  ].filter(Boolean), [canViewSettings, isGuestUser, user, navigate, logout]);

  return (
    <Layout className="dashboard-shell">
      <Sider
        breakpoint="lg"
        collapsedWidth={isMobile ? 0 : 72}
        collapsed={collapsed}
        onCollapse={setCollapsed}
        width={240}
        className="dashboard-sider"
        // `isolation` keeps the holiday snow layer behind the logo and menu.
        style={{ isolation: 'isolate' }}
        collapsible={!isMobile}
        trigger={
          !isMobile ? (
            <div className="sider-collapse-trigger">
              {collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
            </div>
          ) : null
        }
      >
        {holidayOn && <HolidaySiderLayer />}
        <div className="sider-brand">
          <BrandLogo compact={collapsed && !isMobile} holiday={holidayOn} />
        </div>
        {holidayOn && <HolidayGarland />}
        {isIisSourceMode && (
          <div className="sider-source-card">
            <CloudServerOutlined className="sider-source-card-icon" />
            {(!collapsed || isMobile) && (
              <div className="sider-source-card-copy">
                <span>IIS Source Active</span>
                <small>Latest data is fetched from IIS.</small>
              </div>
            )}
          </div>
        )}
        <Menu
          theme="dark"
          mode="inline"
          selectedKeys={selectedMenuKeys}
          openKeys={openMenuKeys}
          onOpenChange={setOpenMenuKeys}
          items={menuItems}
          className="dashboard-menu"
        />
      </Sider>

      <Layout>
        <Header className="dashboard-header">
          {/* Mobile-only: menu toggle in header since sider is fully hidden on mobile */}
          {isMobile && (
            <Button
              type="text"
              icon={collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
              onClick={() => setCollapsed((v) => !v)}
              className="header-toggle-btn"
              aria-label="Toggle navigation"
            />
          )}

          {!isGuestUser && (
            <AutoComplete
              className="header-employee-search"
              disabled={dashboardSetupActive}
              placeholder="Search employees..."
              prefix={<SearchOutlined />}
              options={employeeSearchOptions}
              value={employeeSearch}
              onFocus={loadEmployeeSearchData}
              onSearch={(value) => {
                setEmployeeSearch(value);
                if (value.trim().length >= 2 && !employeeRows.length) loadEmployeeSearchData();
              }}
              onChange={setEmployeeSearch}
              onSelect={(_, option) => openEmployeeProfile(option.employee)}
              notFoundContent={employeeSearchLoading ? 'Loading employees...' : employeeSearch.trim().length < 2 ? 'Type at least 2 characters' : 'No employees found'}
            /> 
          )}

          {holidayOn && <HeaderLanterns height={64} />}

          {/* Right: actions pushed to far right */}
          <div className="header-actions">
            {dashboardSetupActive && (
              <Tag color="processing" icon={<FieldTimeOutlined />} className="dashboard-setup-lock-tag">
                Dashboard setup running
              </Tag>
            )}
            <div className="header-datetime">
              <span className="header-datetime-date">
                {currentTime.toLocaleDateString('en-PH', { weekday: 'short', month: 'short', day: '2-digit', year: 'numeric' })}
              </span>
              <span className="header-datetime-time">
                {currentTime.toLocaleTimeString('en-PH', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
              </span>
            </div>
            <Tooltip title={isDark ? 'Switch to Light' : 'Switch to Dark'}>
              <Button
                shape="circle"
                icon={isDark ? <SunOutlined /> : <MoonOutlined />}
                onClick={toggleMode}
                aria-label="Toggle theme"
              />
            </Tooltip>
            {!isGuestUser && <Badge count={unreadCount} size="small">
              <Dropdown
                trigger={['click']}
                placement="bottomRight"
                onOpenChange={(open) => { if (open && unreadCount) markNotificationsRead(); }}
                menu={{
                  items: notificationMenuItems
                }}
              >
                <Button shape="circle" icon={<BellOutlined />} aria-label="Notifications" />
              </Dropdown>
            </Badge>}
            <Dropdown menu={{ items: userMenuItems }} trigger={['click']} placement="bottomRight">
              <motion.div whileHover={{ scale: 1.08 }} whileTap={{ scale: 0.95 }} style={{ cursor: 'pointer' }}>
                <Avatar
                  style={{ background: 'var(--ant-color-primary, #1677ff)', fontWeight: 700 }}
                >
                  {user?.name?.charAt(0)?.toUpperCase() || 'E'}
                </Avatar>
              </motion.div>
            </Dropdown>
          </div>
        </Header>

        <Content className="page-content">
          <Outlet />
        </Content>

        <Footer className="dashboard-footer">
          <div className="dashboard-footer-inner">
            <span className="dashboard-footer-brand">EMBR3 &mdash; IIS Transaction Monitoring System</span>
            <span className="dashboard-footer-copy">&copy; {new Date().getFullYear()} Environmental Management Bureau. All rights reserved. &middot; v{__APP_VERSION__}</span>
          </div>
        </Footer>
      </Layout>

      <ProfileModal open={profileOpen} onClose={() => setProfileOpen(false)} />
      <TransactionUploadModal open={uploadOpen} onClose={() => setUploadOpen(false)} />
      {/* Hidden while the dashboard setup job holds the UI — the assistant would
          be reading a page that is mid-rebuild. */}
      {!dashboardSetupActive && <VeraChat variant="app" />}
      <Modal
        title={null}
        open={employeeProfileOpen}
        onCancel={() => setEmployeeProfileOpen(false)}
        footer={<Button onClick={() => setEmployeeProfileOpen(false)}>Close</Button>}
        width={1300}
        className="employee-iis-profile-modal modal-content-scrolls"
        destroyOnHidden
      >
        {employeeProfile ? (
          <div className="employee-iis-profile">
            <div className="employee-iis-profile-hero">
              <Avatar size={54} className="employee-iis-profile-avatar">
                {employeeProfile.employee.name?.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join('') || 'EP'}
              </Avatar>
              <div>
                <Text className="dashboard-title-eyebrow">Employee IIS Transaction Profile</Text>
                <h2>{employeeProfile.employee.name}</h2>
                <Space size={6} wrap>
                  <Tag icon={<UserOutlined />}>{employeeProfile.employee.embId || 'No EMB ID'}</Tag>
                  <Tag icon={<ApartmentOutlined />}>{employeeProfile.employee.division || 'Unassigned'}</Tag>
                  <Tag icon={<TeamOutlined />}>{employeeProfile.employee.section || 'Unassigned'}</Tag>
                  <Tag color={employeeProfile.employee.status === 'Active' ? 'success' : 'error'}>{employeeProfile.employee.status || 'No status'}</Tag>
                </Space>
              </div>
            </div>
            <Tabs
              className="employee-profile-tabs"
              items={[
                {
                  key: 'overview',
                  label: 'Overview',
                  children: employeeProfileLoading ? (
                    <Skeleton active paragraph={{ rows: 8 }} />
                  ) : (
                    <>
                      <Row gutter={[8, 8]} className="employee-profile-metric-grid">
                        <Col xs={24} sm={8}>
                          <Card size="small" className="employee-profile-metric">
                            <Statistic title="Pending IIS" value={employeeProfile.group?.rowCount || employeeProfile.group?.latestPendingCount || employeeTransactions.length || 0} prefix={<FileTextOutlined />} />
                          </Card>
                        </Col>
                        <Col xs={24} sm={8}>
                          <Card size="small" className="employee-profile-metric">
                            <Statistic
                              title="Avg. Days"
                              value={employeeAvgDays.toFixed(1)}
                              suffix={<Tag color={employeeAvgMeta.color}>{employeeAvgMeta.label}</Tag>}
                              prefix={<FieldTimeOutlined />}
                              valueStyle={{ color: employeeAvgMeta.hex }}
                            />
                          </Card>
                        </Col>
                        <Col xs={24} sm={8}>
                          {/* Work this employee cleared through IIS Glitches.
                              Resolved transactions are no longer pending, so they
                              are reported separately rather than folded into the
                              pending count — previously they vanished entirely. */}
                          <Card size="small" className="employee-profile-metric">
                            <Statistic
                              title="Resolved"
                              value={employeeProfile.group?.resolvedCount || 0}
                              suffix={
                                employeeProfile.group?.totalHandledCount
                                  ? <Tag>{employeeProfile.group.totalHandledCount} handled</Tag>
                                  : null
                              }
                              prefix={<CheckCircleOutlined />}
                              valueStyle={{ color: employeeProfile.group?.resolvedCount ? '#16a34a' : undefined }}
                            />
                          </Card>
                        </Col>
                      </Row>
                      {employeeProfile.group ? (
                        <Collapse
                          className="employee-profile-collapse"
                          defaultActiveKey={['charts', 'recent']}
                          items={[
                            {
                              key: 'charts',
                              label: 'Analytics and Visualizations',
                              children: (
                                <Row gutter={[12, 12]}>
                                  <Col xs={24} lg={8}>
                                    <Card size="small" title="Document Type Mix" className="employee-profile-panel">
                                      <div className="employee-profile-document-type-list">
                                        {employeeTypeRows.length ? employeeTypeRows.map((row) => (
                                          <div className="employee-profile-bar-row" key={row.key}>
                                            <span>{row.type}</span>
                                            <i><b style={{ width: `${Math.max(4, (row.count / employeeMaxTypeCount) * 100)}%` }} /></i>
                                            <strong>{row.count}</strong>
                                          </div>
                                        )) : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No document type data" />}
                                      </div>
                                    </Card>
                                  </Col>
                                  <Col xs={24} lg={8}>
                                    <Card size="small" title="Status Mix" className="employee-profile-panel">
                                      {employeeStatusRows.length ? employeeStatusRows.map((row) => (
                                        <div className="employee-profile-bar-row employee-profile-status-row" key={row.key}>
                                          <span>{row.status}</span>
                                          <i><b style={{ width: `${Math.max(4, (row.count / employeeMaxStatusCount) * 100)}%` }} /></i>
                                          <strong>{row.count}</strong>
                                        </div>
                                      )) : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No status data" />}
                                    </Card>
                                  </Col>
                                  <Col xs={24} lg={8}>
                                    <Card size="small" title="Monthly Activity" className="employee-profile-panel">
                                      {employeeTrendChart ? (
                                        <>
                                          <div className="employee-profile-line-chart" aria-label="Monthly IIS activity trend">
                                            <svg viewBox={employeeTrendChart.viewBox} role="img">
                                              <polygon points={employeeTrendChart.area} />
                                              <polyline points={employeeTrendChart.line} />
                                              {employeeTrendChart.points.map((point) => (
                                                <circle key={point.key} cx={point.x} cy={point.y} r="3.5" />
                                              ))}
                                            </svg>
                                          </div>
                                          {employeeTrendRows.slice(-5).map((row) => (
                                            <div className="employee-profile-bar-row employee-profile-trend-row" key={row.key}>
                                              <span>{row.label}</span>
                                              <i><b style={{ width: `${Math.max(4, (row.count / employeeMaxTrendCount) * 100)}%` }} /></i>
                                              <strong>{row.count}</strong>
                                            </div>
                                          ))}
                                        </>
                                      ) : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No trend data" />}
                                    </Card>
                                  </Col>
                                </Row>
                              ),
                            },
                            {
                              key: 'recent',
                              label: 'Recent Transactions',
                              children: (
                                <Table
                                  className="employee-profile-table"
                                  size="small"
                                  rowKey={(row) => row._id || row.id || row.transactionKey}
                                  dataSource={employeeTransactions}
                                  pagination={{
                                    pageSize: 8,
                                    showSizeChanger: true,
                                    size: 'small',
                                    pageSizeOptions: ['8', '15', '30', '50', '100'],
                                    showTotal: (total, range) => `${range[0]}-${range[1]} of ${total}`,
                                  }}
                                  scroll={{ x: 820 }}
                                  columns={[
                                    { title: 'IIS No.', dataIndex: 'transactionNo', key: 'transactionNo', width: 150 },
                                    { title: 'Company', dataIndex: 'companyName', key: 'companyName', ellipsis: true },
                                    { title: 'Type', dataIndex: 'type', key: 'type', width: 120, render: (value) => <Tag>{value || 'Unspecified'}</Tag> },
                                    { title: 'Status', dataIndex: 'status', key: 'status', width: 130, render: (value) => <Tag color="processing">{value || 'Unspecified'}</Tag> },
                                    { title: 'Last Acted', key: 'lastActed', width: 130, render: (_, row) => compactDate(row.dateLastActed || row.dateStarted) },
                                    {
                                      title: 'Days',
                                      dataIndex: 'daysFromLastActed',
                                      key: 'daysFromLastActed',
                                      align: 'right',
                                      width: 128,
                                      render: (value) => {
                                        const meta = avgSpeedMeta(value);
                                        return <Space size={4}><span>{toNumber(value).toFixed(1)}</span><Tag color={meta.color}>{meta.label}</Tag></Space>;
                                      },
                                    },
                                  ]}
                                />
                              ),
                            },
                          ]}
                        />
                      ) : (
                        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No IIS transaction profile found for this employee" />
                      )}
                    </>
                  ),
                },
                {
                  key: 'transactions',
                  label: `Transactions (${employeeTransactions.length})`,
                  children: employeeProfileLoading ? (
                    <Skeleton active paragraph={{ rows: 10 }} />
                  ) : (
                    <Table
                      className="employee-profile-table"
                      size="small"
                      rowKey={(row) => row._id || row.id || row.transactionKey}
                      dataSource={employeeTransactions}
                      pagination={{
                        pageSize: 8,
                        showSizeChanger: true,
                        size: 'small',
                        pageSizeOptions: ['8', '15', '30', '50', '100'],
                        showTotal: (total, range) => `${range[0]}-${range[1]} of ${total}`,
                      }}
                      scroll={{ x: 1050 }}
                      columns={[
                        { title: 'IIS No.', dataIndex: 'transactionNo', key: 'transactionNo', width: 150 },
                        { title: 'Company', dataIndex: 'companyName', key: 'companyName', ellipsis: true },
                        { title: 'Subject', dataIndex: 'subject', key: 'subject', ellipsis: true },
                        { title: 'Type', dataIndex: 'type', key: 'type', width: 120, render: (value) => <Tag>{value || 'Unspecified'}</Tag> },
                        { title: 'Status', dataIndex: 'status', key: 'status', width: 130, render: (value) => <Tag color="processing">{value || 'Unspecified'}</Tag> },
                        { title: 'Sender', dataIndex: 'senderName', key: 'senderName', ellipsis: true },
                        { title: 'Last Acted', key: 'lastActed', width: 130, render: (_, row) => compactDate(row.dateLastActed || row.dateStarted) },
                        {
                          title: 'Days',
                          dataIndex: 'daysFromLastActed',
                          key: 'daysFromLastActed',
                          align: 'right',
                          width: 128,
                          render: (value) => {
                            const meta = avgSpeedMeta(value);
                            return <Space size={4}><span>{toNumber(value).toFixed(1)}</span><Tag color={meta.color}>{meta.label}</Tag></Space>;
                          },
                        },
                      ]}
                    />
                  ),
                },
              ]}
            />
          </div>
        ) : null}
      </Modal>
    </Layout>
  );
}
