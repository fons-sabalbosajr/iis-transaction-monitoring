import {
  CloudServerOutlined,
  DeleteOutlined,
  EditOutlined,
  PlusOutlined,
  ReloadOutlined,
  SearchOutlined
} from '@ant-design/icons';
import { Button, Card, Input, Space, Table, Tag, Typography } from 'antd';
import { useMemo, useState } from 'react';
import { useAuth } from '../context/useAuth.js';
import { canDelete, canEdit } from '../utils/accessPolicy.js';

const { Title, Text } = Typography;

const MOCK_TABLES = [
  { key: 1, name: 'IIS_Transactions_2024', size: '4.2 GB', records: 1840293, status: 'Active', lastSync: '2 min ago' },
  { key: 2, name: 'IIS_ErrorLog_Archive', size: '980 MB', records: 248192, status: 'Active', lastSync: '5 min ago' },
  { key: 3, name: 'AppPool_Metrics', size: '620 MB', records: 92410, status: 'Active', lastSync: '1 min ago' },
  { key: 4, name: 'Auth_Audit_Log', size: '210 MB', records: 31245, status: 'Archived', lastSync: '2 days ago' },
  { key: 5, name: 'Performance_Snapshots', size: '1.1 GB', records: 512000, status: 'Active', lastSync: '8 min ago' }
];

export default function TableManagerPage() {
  const [search, setSearch] = useState('');
  const { user } = useAuth();
  const canEditTables = canEdit(user, 'page_table_manager');
  const canDeleteTables = canDelete(user, 'page_table_manager');

  const filtered = useMemo(
    () => MOCK_TABLES.filter((t) => t.name.toLowerCase().includes(search.toLowerCase())),
    [search]
  );

  const columns = [
    {
      title: 'Table Name',
      dataIndex: 'name',
      key: 'name',
      render: (v) => <Text code>{v}</Text>
    },
    { title: 'Size', dataIndex: 'size', key: 'size' },
    {
      title: 'Records',
      dataIndex: 'records',
      key: 'records',
      render: (v) => v.toLocaleString()
    },
    {
      title: 'Status',
      dataIndex: 'status',
      key: 'status',
      render: (v) => <Tag color={v === 'Active' ? 'green' : 'default'}>{v}</Tag>
    },
    { title: 'Last Sync', dataIndex: 'lastSync', key: 'lastSync', responsive: ['md'] },
    canEditTables && {
      title: 'Actions',
      key: 'actions',
      render: () => (
        <Space>
          <Button size="small" icon={<EditOutlined />}>Edit</Button>
          {canDeleteTables && <Button size="small" icon={<DeleteOutlined />} danger>Drop</Button>}
        </Space>
      )
    }
  ].filter(Boolean);

  return (
    <div className="page-container">
      <div className="page-header">
        <div>
          <Title level={3} style={{ margin: 0 }}>Table Manager</Title>
          <Text type="secondary">Manage IIS transaction datasets and table configurations</Text>
        </div>
        {canEditTables && <Button type="primary" icon={<PlusOutlined />}>New Table</Button>}
      </div>

      <Card>
        <div style={{ display: 'flex', gap: 8, marginBottom: 16, flexWrap: 'wrap' }}>
          <Input
            prefix={<SearchOutlined />}
            placeholder="Search tables..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ width: 260 }}
            allowClear
          />
          <Button icon={<ReloadOutlined />}>Refresh</Button>
        </div>

        <Table
          dataSource={filtered}
          columns={columns}
          pagination={{ pageSize: 10 }}
          scroll={{ x: 640 }}
          size="middle"
        />
      </Card>

      <Card style={{ marginTop: 16 }} title="Summary">
        <Space size="large" wrap>
          <Statistic label="Total Tables" value={MOCK_TABLES.length} />
          <Statistic label="Active" value={MOCK_TABLES.filter((t) => t.status === 'Active').length} />
          <Statistic label="Archived" value={MOCK_TABLES.filter((t) => t.status === 'Archived').length} />
        </Space>
      </Card>
    </div>
  );
}

function Statistic({ label, value }) {
  return (
    <div style={{ textAlign: 'center' }}>
      <div style={{ fontSize: 28, fontWeight: 700 }}>{value}</div>
      <div style={{ opacity: 0.6 }}>{label}</div>
    </div>
  );
}
