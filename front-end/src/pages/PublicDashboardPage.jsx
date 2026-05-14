import { LoginOutlined, MoonOutlined, SunOutlined } from '@ant-design/icons';
import { Button, Layout, Space, Tooltip } from 'antd';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import BrandLogo from '../components/BrandLogo.jsx';
import { useTheme } from '../context/ThemeContext.jsx';
import DashboardPage from './DashboardPage.jsx';

const { Header, Content, Footer } = Layout;

export default function PublicDashboardPage() {
  const navigate = useNavigate();
  const { isDark, toggleMode } = useTheme();
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const intervalId = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(intervalId);
  }, []);

  const currentDateTime = now.toLocaleString(undefined, {
    month: 'short',
    day: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  return (
    <Layout className="public-dashboard-shell">
      <Header className="public-dashboard-header">
        <BrandLogo />
        <Space size={6} className="public-dashboard-header-actions">
          <span className="public-dashboard-clock">{currentDateTime}</span>
          <Tooltip title={isDark ? 'Switch to light theme' : 'Switch to dark theme'}>
            <Button
              aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
              className="public-dashboard-theme-button"
              icon={isDark ? <SunOutlined /> : <MoonOutlined />}
              onClick={toggleMode}
              size="small"
            />
          </Tooltip>
          <Button icon={<LoginOutlined />} onClick={() => navigate('/login')} size="small">
            Login
          </Button>
        </Space>
      </Header>
      <Content className="public-dashboard-content">
        <DashboardPage publicMode />
      </Content>
      <Footer className="public-dashboard-footer">
        EMBR3 IIS Transaction Monitoring System
      </Footer>
    </Layout>
  );
}
