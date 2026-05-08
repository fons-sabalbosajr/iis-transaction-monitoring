import {
  AlertOutlined,
  ApiOutlined,
  CloudServerOutlined,
  SafetyCertificateOutlined
} from '@ant-design/icons';
import { Card, Col, Progress, Row, Statistic, Table, Tag, Typography } from 'antd';
import { motion } from 'framer-motion';
import { useMemo } from 'react';
import { useAuth } from '../context/useAuth.js';

const { Text } = Typography;

const incidents = [
  { key: 1, service: 'Billing Gateway', server: 'IIS-WEB-03', status: 'Watching', latency: '206 ms', priority: 'Medium' },
  { key: 2, service: 'Client Portal', server: 'IIS-WEB-01', status: 'Healthy', latency: '96 ms', priority: 'Normal' },
  { key: 3, service: 'API Proxy', server: 'IIS-API-02', status: 'Degraded', latency: '418 ms', priority: 'High' },
  { key: 4, service: 'Reporting Hub', server: 'IIS-RPT-01', status: 'Healthy', latency: '132 ms', priority: 'Normal' }
];

const columns = [
  { title: 'Service', dataIndex: 'service', key: 'service' },
  { title: 'Node', dataIndex: 'server', key: 'server', responsive: ['md'] },
  {
    title: 'Status',
    dataIndex: 'status',
    key: 'status',
    render: (status) => <Tag color={status === 'Healthy' ? 'green' : status === 'Degraded' ? 'red' : 'gold'}>{status}</Tag>
  },
  { title: 'Latency', dataIndex: 'latency', key: 'latency' },
  { title: 'Priority', dataIndex: 'priority', key: 'priority', responsive: ['lg'] }
];

export default function DashboardPage() {
  const { user } = useAuth();

  const statCards = useMemo(
    () => [
      { title: 'Monitored IIS Nodes', value: 42, suffix: '', icon: <CloudServerOutlined />, trend: '+4 this week' },
      { title: 'Transactions Today', value: 184293, suffix: '', icon: <ApiOutlined />, trend: 'Across 12 apps' },
      { title: 'SLA Compliance', value: 99.98, suffix: '%', icon: <SafetyCertificateOutlined />, trend: '30 day window' },
      { title: 'Open Alerts', value: 7, suffix: '', icon: <AlertOutlined />, trend: '2 high priority' }
    ],
    []
  );

  return (
    <>
      <motion.section className="dashboard-hero" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.45 }}>
        <div>
          <Text className="eyebrow">EMBR3 IIS Monitoring System</Text>
          <h1>Operational command center</h1>
          <p>Good day, {user?.name || 'Operator'}. Your IIS estate is synchronized, monitored, and ready for action.</p>
        </div>
        <div className="hero-status">
          <span>System posture</span>
          <strong>Stable</strong>
          <Progress percent={92} showInfo={false} strokeColor="#22c55e" trailColor="rgba(255,255,255,.22)" />
        </div>
      </motion.section>

      <Row gutter={[16, 16]} className="stats-row">
        {statCards.map((card, index) => (
          <Col xs={24} sm={12} xl={6} key={card.title}>
            <motion.div initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: index * 0.06 }}>
              <Card className="metric-card">
                <div className="metric-card-header">
                  <span className="metric-icon">{card.icon}</span>
                  <Text type="secondary">{card.trend}</Text>
                </div>
                <Statistic title={card.title} value={card.value} suffix={card.suffix} />
              </Card>
            </motion.div>
          </Col>
        ))}
      </Row>

      <Row gutter={[16, 16]}>
        <Col xs={24} xl={15}>
          <Card title="Transaction Watchlist" className="dashboard-card">
            <Table columns={columns} dataSource={incidents} pagination={false} scroll={{ x: 620 }} />
          </Card>
        </Col>
        <Col xs={24} xl={9}>
          <Card title="Capacity Pulse" className="dashboard-card capacity-card">
            <div className="capacity-line">
              <span>CPU load</span>
              <Progress percent={64} strokeColor="#1677ff" />
            </div>
            <div className="capacity-line">
              <span>Memory pool</span>
              <Progress percent={72} strokeColor="#13c2c2" />
            </div>
            <div className="capacity-line">
              <span>Request queue</span>
              <Progress percent={38} strokeColor="#f59e0b" />
            </div>
            <div className="capacity-summary">
              <strong>12</strong>
              <span>application pools actively supervised</span>
            </div>
          </Card>
        </Col>
      </Row>
    </>
  );
}

