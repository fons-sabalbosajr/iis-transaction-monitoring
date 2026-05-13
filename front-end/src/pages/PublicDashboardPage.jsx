import { LoginOutlined } from '@ant-design/icons';
import { Button, Layout, Space, Tag } from 'antd';
import { useNavigate } from 'react-router-dom';
import BrandLogo from '../components/BrandLogo.jsx';
import DashboardPage from './DashboardPage.jsx';

const { Header, Content, Footer } = Layout;

export default function PublicDashboardPage() {
  const navigate = useNavigate();

  return (
    <Layout className="public-dashboard-shell">
      <Header className="public-dashboard-header">
        <BrandLogo />
        <Space wrap size={8} className="public-dashboard-header-actions">
          <Tag color="blue" style={{ margin: 0 }}>Public Dashboard</Tag>
          <Button icon={<LoginOutlined />} onClick={() => navigate('/login')}>Sign In</Button>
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
