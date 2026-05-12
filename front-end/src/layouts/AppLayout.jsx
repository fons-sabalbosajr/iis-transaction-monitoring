import {
  BarChartOutlined,
  BellOutlined,
  CloudServerOutlined,
  CodeOutlined,
  DashboardOutlined,
  FileTextOutlined,
  LogoutOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  MoonOutlined,
  SettingOutlined,
  SunOutlined,
  UploadOutlined,
  UserOutlined,
  UserSwitchOutlined,
  WarningOutlined
} from '@ant-design/icons';
import { Avatar, Badge, Button, Dropdown, Grid, Layout, Menu, Tooltip, Typography } from 'antd';
import { motion } from 'framer-motion';
import { useEffect, useMemo, useState } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import BrandLogo from '../components/BrandLogo.jsx';
import ProfileModal from '../components/ProfileModal.jsx';
import TransactionUploadModal from '../components/TransactionUploadModal.jsx';
import { useAuth } from '../context/useAuth.js';
import { useTheme } from '../context/ThemeContext.jsx';
import { personnelApi, transactionApi } from '../services/api.js';
import { addAppNotification, listAppNotifications, markAllNotificationsRead } from '../utils/appNotifications.js';
import { canEdit, hasAccess } from '../utils/accessPolicy.js';

const { Header, Sider, Content, Footer } = Layout;
const { useBreakpoint } = Grid;
const { Text } = Typography;

export default function AppLayout() {
  const [collapsed, setCollapsed] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [sysNotifs, setSysNotifs] = useState([]);
  const [currentTime, setCurrentTime] = useState(() => new Date());
  const [sourceConfig, setSourceConfig] = useState({ mode: 'excel', label: 'Excel Uploading' });
  const { user, logout } = useAuth();
  const { isDark, toggleMode } = useTheme();
  const screens = useBreakpoint();
  const isMobile = !screens.md;
  const location = useLocation();
  const navigate = useNavigate();
  const canUploadTransactions = canEdit(user, 'iis_transactions_upload');
  const isIisSourceMode = sourceConfig.mode === 'iis';
  const canViewSettings = hasAccess(user, 'page_settings');
  const canCheckHrpms = canEdit(user, 'iis_personnel_sync');
  const isGuestUser = user?.role === 'guest';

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

  const [openMenuKeys, setOpenMenuKeys] = useState([]);

  const notificationMenuItems = useMemo(() => {
    if (sysNotifs.length === 0) {
      return [{ key: 'empty', label: <Text type="secondary" style={{ fontSize: 12 }}>No notifications</Text>, disabled: true }];
    }
    return sysNotifs.slice(0, 8).map((item) => ({
      key: item.id,
      icon: item.type === 'warning' ? <WarningOutlined style={{ color: '#faad14' }} /> : <BellOutlined />,
      label: (
        <div style={{ maxWidth: 280 }}>
          <div style={{ fontWeight: item.read ? 500 : 700, fontSize: 12 }}>{item.title}</div>
          <div style={{ fontSize: 11, opacity: 0.78 }}>{item.message}</div>
          <div style={{ fontSize: 10, opacity: 0.5 }}>{new Date(item.createdAt).toLocaleString()}</div>
        </div>
      )
    }));
  }, [sysNotifs]);

  const unreadCount = sysNotifs.filter((item) => !item.read).length;

  const selectedKey = useMemo(() => {
    const path = location.pathname;
    if (path === '/' || path === '/dashboard') return '/';
    return path;
  }, [location.pathname]);

  useEffect(() => {
    if (collapsed) {
      setOpenMenuKeys([]);
      return;
    }
    if (selectedKey.startsWith('/iis-')) setOpenMenuKeys(['iis']);
  }, [collapsed, selectedKey]);

  const menuItems = useMemo(() => {
    const iisChildren = [
      {
        key: '/iis-monitoring',
        accessKey: 'page_table_manager',
        icon: <BarChartOutlined />,
        label: <Link to="/iis-monitoring">Monitoring</Link>
      },
      {
        key: '/iis-transactions',
        accessKey: 'page_iis_transactions',
        icon: <FileTextOutlined />,
        label: <Link to="/iis-transactions">Transactions</Link>
      },
      {
        key: '/iis-accounts',
        accessKey: 'page_iis_accounts',
        icon: <UserSwitchOutlined />,
        label: <Link to="/iis-accounts">Accounts</Link>
      }
    ].filter((item) => hasAccess(user, item.accessKey));

    const items = [
      {
        key: '/',
        accessKey: 'page_dashboard',
        icon: <DashboardOutlined />,
        label: <Link to="/">Dashboard</Link>
      },
      iisChildren.length > 0 && {
        key: 'iis',
        icon: <CloudServerOutlined />,
        label: 'IIS Data Management',
        children: iisChildren
      },
      {
        key: '/settings',
        accessKey: 'page_settings',
        icon: <SettingOutlined />,
        label: <Link to="/settings">Settings</Link>
      },
      {
        key: '/developer',
        accessKey: 'page_developer',
        icon: <CodeOutlined />,
        label: <Link to="/developer">Developer Manager</Link>
      }
    ];

    return items.filter((item) => item && (!item.accessKey || hasAccess(user, item.accessKey)));
  }, [user]);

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
        collapsible={!isMobile}
        trigger={
          !isMobile ? (
            <div className="sider-collapse-trigger">
              {collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
            </div>
          ) : null
        }
      >
        <div className="sider-brand">
          <BrandLogo compact={collapsed && !isMobile} />
        </div>
        {canUploadTransactions && !isIisSourceMode && (
          <div className="sider-upload-slot">
            <Tooltip title={collapsed && !isMobile ? 'Upload Extracted Data' : ''} placement="right">
              <Button
                type="primary"
                icon={<UploadOutlined />}
                block={!collapsed || isMobile}
                className="sider-upload-button"
                onClick={() => setUploadOpen(true)}
              >
                {(!collapsed || isMobile) && 'Upload Extracted Data'}
              </Button>
            </Tooltip>
          </div>
        )}
        {canUploadTransactions && isIisSourceMode && (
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
          selectedKeys={[selectedKey]}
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

          {/* Right: actions pushed to far right */}
          <div className="header-actions">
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
                onOpenChange={(open) => { if (open && unreadCount) markAllNotificationsRead().catch(() => {}); }}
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
            <span className="dashboard-footer-copy">&copy; {new Date().getFullYear()} Environmental Management Bureau. All rights reserved.</span>
          </div>
        </Footer>
      </Layout>

      <ProfileModal open={profileOpen} onClose={() => setProfileOpen(false)} />
      <TransactionUploadModal open={uploadOpen} onClose={() => setUploadOpen(false)} />
    </Layout>
  );
}

