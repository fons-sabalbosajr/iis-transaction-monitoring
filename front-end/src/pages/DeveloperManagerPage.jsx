import {
  CheckCircleOutlined,
  CloseCircleOutlined,
  DatabaseOutlined,
  DeleteOutlined,
  DownloadOutlined,
  EditOutlined,
  FileTextOutlined,
  HddOutlined,
  InfoCircleOutlined,
  LockOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  PlusOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
  SyncOutlined,
  UserOutlined
} from '@ant-design/icons';
import {
  Alert,
  Avatar,
  Badge,
  Button,
  Card,
  Checkbox,
  Col,
  Descriptions,
  Divider,
  Flex,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Select,
  Skeleton,
  Space,
  Table,
  Tag,
  Tooltip,
  Row,
  Typography
} from 'antd';
import { useCallback, useEffect, useMemo, useState } from 'react';
import Swal from 'sweetalert2';
import { adminApi, getApiMessage, personnelApi } from '../services/api.js';
import { ACCESS_FEATURES, ACCESS_LEVELS, getEffectiveAccessPolicy, normalizeAccessLevel } from '../utils/accessPolicy.js';

const { Title, Text } = Typography;

const initials = (name = '') => name.split(' ').filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase() || 'U';

// ── App Status ───────────────────────────────────────────────────
function AppStatusTab() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data: d } = await adminApi.getAppStatus();
      setData(d);
    } catch (e) {
      Swal.fire('Error', getApiMessage(e), 'error');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const formatUptime = (s) => {
    const d = Math.floor(s / 86400);
    const h = Math.floor((s % 86400) / 3600);
    const m = Math.floor((s % 3600) / 60);
    return `${d}d ${h}h ${m}m`;
  };

  return (
    <Card size="small" extra={<Button size="small" icon={<ReloadOutlined />} loading={loading} onClick={load}>Refresh</Button>}>
      {data && (
        <Descriptions bordered size="small" column={{ xs: 1, sm: 2 }}>
          <Descriptions.Item label="Uptime">{formatUptime(data.uptimeSeconds)}</Descriptions.Item>
          <Descriptions.Item label="Node Version">{data.nodeVersion}</Descriptions.Item>
          <Descriptions.Item label="Platform">{data.platform}</Descriptions.Item>
          <Descriptions.Item label="Environment">{data.environment}</Descriptions.Item>
          <Descriptions.Item label="Heap Used">{Math.round(data.memoryMB?.heapUsed || 0)} MB</Descriptions.Item>
          <Descriptions.Item label="Heap Total">{Math.round(data.memoryMB?.heapTotal || 0)} MB</Descriptions.Item>
          <Descriptions.Item label="RSS">{Math.round(data.memoryMB?.rss || 0)} MB</Descriptions.Item>
          <Descriptions.Item label="PID">{data.pid}</Descriptions.Item>
        </Descriptions>
      )}
    </Card>
  );
}

// ── Database Manager ─────────────────────────────────────────────
function DatabaseTab() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data: d } = await adminApi.getDbStatus();
      setData(d);
    } catch (e) {
      Swal.fire('Error', getApiMessage(e), 'error');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const stateLabel = (s) =>
    s === 1 ? <Tag color="green"><CheckCircleOutlined /> Connected</Tag>
      : <Tag color="red"><CloseCircleOutlined /> Disconnected</Tag>;

  return (
    <Card size="small" extra={<Button size="small" icon={<ReloadOutlined />} loading={loading} onClick={load}>Refresh</Button>}>
      {data && (
        <Descriptions bordered size="small" column={{ xs: 1, sm: 2 }}>
          <Descriptions.Item label="State">{stateLabel(data.state)}</Descriptions.Item>
          <Descriptions.Item label="Database">{data.dbName}</Descriptions.Item>
          <Descriptions.Item label="Collections">{data.stats?.collections}</Descriptions.Item>
          <Descriptions.Item label="Documents">{data.stats?.objects?.toLocaleString()}</Descriptions.Item>
          <Descriptions.Item label="Data Size">{Math.round((data.stats?.dataSize || 0) / 1024 / 1024)} MB</Descriptions.Item>
          <Descriptions.Item label="Storage Size">{Math.round((data.stats?.storageSize || 0) / 1024 / 1024)} MB</Descriptions.Item>
          <Descriptions.Item label="Users">{data.counts?.users}</Descriptions.Item>
          <Descriptions.Item label="Logs">{data.counts?.logs?.toLocaleString()}</Descriptions.Item>
        </Descriptions>
      )}
    </Card>
  );
}

function SystemStatusTab() {
  const [app, setApp] = useState(null);
  const [db, setDb] = useState(null);
  const [loading, setLoading] = useState(false);
  const [backupLoading, setBackupLoading] = useState(null);
  const [backupOptions, setBackupOptions] = useState({
    collections: ['users', 'logs', 'iisPersonnel', 'iisTransactions', 'systemConfigs'],
    logLimit: 5000
  });
  const backupCollections = [
    { label: 'Users', value: 'users' },
    { label: 'App Logs', value: 'logs' },
    { label: 'IIS Personnel', value: 'iisPersonnel' },
    { label: 'IIS Transactions', value: 'iisTransactions' },
    { label: 'System Configs', value: 'systemConfigs' }
  ];
  const allBackupCollectionKeys = backupCollections.map((collection) => collection.value);
  const selectedBackupCount = backupOptions.collections.length;
  const allBackupCollectionsSelected = selectedBackupCount === backupCollections.length;
  const someBackupCollectionsSelected = selectedBackupCount > 0 && !allBackupCollectionsSelected;

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [appRes, dbRes] = await Promise.all([adminApi.getAppStatus(), adminApi.getDbStatus()]);
      setApp(appRes.data);
      setDb(dbRes.data);
    } catch (e) {
      Swal.fire('Error', getApiMessage(e), 'error');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const formatUptime = (s = 0) => {
    const d = Math.floor(s / 86400);
    const h = Math.floor((s % 86400) / 3600);
    const m = Math.floor((s % 3600) / 60);
    return `${d}d ${h}h ${m}m`;
  };
  const stateLabel = (s) => s === 1
    ? <Tag color="green"><CheckCircleOutlined /> Connected</Tag>
    : <Tag color="red"><CloseCircleOutlined /> Disconnected</Tag>;

  const metricCards = app && db ? [
    { label: 'Database State', value: stateLabel(db.state), accent: '#52c41a' },
    { label: 'Database', value: db.dbName || '—' },
    { label: 'Collections', value: db.stats?.collections ?? '—' },
    { label: 'Documents', value: db.stats?.objects?.toLocaleString() ?? '—' },
    { label: 'Data Size', value: `${Math.round((db.stats?.dataSize || 0) / 1024 / 1024)} MB` },
    { label: 'Storage Size', value: `${Math.round((db.stats?.storageSize || 0) / 1024 / 1024)} MB` },
    { label: 'Uptime', value: formatUptime(app.uptimeSeconds), accent: '#1677ff' },
    { label: 'Node Version', value: app.nodeVersion || '—' },
    { label: 'Environment', value: app.environment || '—' },
    { label: 'Heap Used', value: `${Math.round(app.memoryMB?.heapUsed || 0)} MB` },
    { label: 'Users', value: db.counts?.users ?? '—' },
    { label: 'Logs', value: db.counts?.logs?.toLocaleString() ?? '—' }
  ] : [];

  const downloadBackup = async (format) => {
    setBackupLoading(format);
    try {
      const res = await adminApi.backup(format, backupOptions);
      const url = URL.createObjectURL(res.data);
      const link = document.createElement('a');
      link.href = url;
      link.download = `embr3-backup-${new Date().toISOString().replace(/[:.]/g, '-')}.${format}`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      Swal.fire('Error', getApiMessage(e), 'error');
    } finally {
      setBackupLoading(null);
    }
  };

  return (
    <Flex vertical gap={12} style={{ width: '100%' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <Text strong style={{ fontSize: 13 }}>System &amp; Database Overview</Text>
        <Button size="small" icon={<ReloadOutlined />} loading={loading} onClick={load}>Refresh</Button>
      </div>
      {!app || !db ? (
        <Card size="small"><Skeleton active paragraph={{ rows: 4 }} /></Card>
      ) : (
        <Row gutter={[10, 10]}>
          {metricCards.map((item) => (
            <Col xs={24} sm={12} lg={8} xl={6} key={item.label}>
              <Card size="small" className="developer-metric-card">
                <Text type="secondary" style={{ fontSize: 11 }}>{item.label}</Text>
                <div style={{ color: item.accent, fontSize: 18, fontWeight: 700, lineHeight: 1.4, marginTop: 4 }}>
                  {item.value}
                </div>
              </Card>
            </Col>
          ))}
        </Row>
      )}
      <Card size="small" title={<Text style={{ fontSize: 12 }}>Backup Configuration</Text>} className="developer-backup-card">
        <Flex vertical gap={12} style={{ width: '100%' }}>
          <div>
            <div className="developer-backup-collection-head">
              <Checkbox
                indeterminate={someBackupCollectionsSelected}
                checked={allBackupCollectionsSelected}
                onChange={(event) => setBackupOptions((prev) => ({ ...prev, collections: event.target.checked ? allBackupCollectionKeys : [] }))}
              >
                Collections
              </Checkbox>
              <Text type="secondary" style={{ fontSize: 11 }}>{selectedBackupCount} selected</Text>
            </div>
            <Checkbox.Group
              className="developer-backup-collections"
              options={backupCollections}
              value={backupOptions.collections}
              onChange={(collections) => setBackupOptions((prev) => ({ ...prev, collections }))}
            />
          </div>
          <Space wrap>
            <Text type="secondary" style={{ fontSize: 11 }}>Max app logs</Text>
            <InputNumber
              size="small"
              min={100}
              max={20000}
              step={100}
              value={backupOptions.logLimit}
              onChange={(logLimit) => setBackupOptions((prev) => ({ ...prev, logLimit: logLimit || 5000 }))}
              disabled={!backupOptions.collections.includes('logs')}
            />
            <Button size="small" icon={<DownloadOutlined />} loading={backupLoading === 'json'} disabled={backupOptions.collections.length === 0} onClick={() => downloadBackup('json')}>Download JSON</Button>
            <Button size="small" icon={<DownloadOutlined />} loading={backupLoading === 'csv'} disabled={backupOptions.collections.length === 0} onClick={() => downloadBackup('csv')}>Download CSV</Button>
          </Space>
        </Flex>
      </Card>
    </Flex>
  );
}

// ── App Logs ─────────────────────────────────────────────────────
function LogsTab() {
  const [logs, setLogs] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [params, setParams] = useState({ page: 1, limit: 20, level: '', action: '' });
  const [editingLog, setEditingLog] = useState(null);
  const [logModalOpen, setLogModalOpen] = useState(false);
  const [logForm] = Form.useForm();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await adminApi.getLogs(params);
      setLogs(data.logs);
      setTotal(data.total);
    } catch (e) {
      Swal.fire('Error', getApiMessage(e), 'error');
    } finally {
      setLoading(false);
    }
  }, [params]);

  useEffect(() => { load(); }, [load]);

  const openLogModal = (record = null) => {
    setEditingLog(record);
    setLogModalOpen(true);
    logForm.setFieldsValue(record || { level: 'info', action: '', actor: '', details: '' });
  };

  const saveLog = async () => {
    try {
      const values = await logForm.validateFields();
      if (editingLog) await adminApi.updateLog(editingLog._id, values);
      else await adminApi.createLog(values);
      setLogModalOpen(false);
      setEditingLog(null);
      load();
      Swal.fire('Saved', 'App log entry saved.', 'success');
    } catch (e) {
      if (e.errorFields) return;
      Swal.fire('Error', getApiMessage(e), 'error');
    }
  };

  const removeLog = async (id) => {
    try {
      await adminApi.deleteLog(id);
      load();
      Swal.fire('Deleted', 'App log entry removed.', 'success');
    } catch (e) {
      Swal.fire('Error', getApiMessage(e), 'error');
    }
  };

  const columns = [
    {
      title: 'Level',
      dataIndex: 'level',
      width: 90,
      render: (v) => <Tag color={v === 'error' ? 'red' : v === 'warn' ? 'gold' : 'blue'}>{v.toUpperCase()}</Tag>
    },
    { title: 'Action', dataIndex: 'action', key: 'action' },
    { title: 'Actor', dataIndex: 'actor', key: 'actor', responsive: ['md'] },
    { title: 'Details', dataIndex: 'details', key: 'details', ellipsis: true },
    {
      title: 'Time',
      dataIndex: 'createdAt',
      key: 'createdAt',
      responsive: ['lg'],
      render: (v) => new Date(v).toLocaleString()
    },
    {
      title: 'Actions',
      key: 'actions',
      width: 96,
      render: (_, record) => (
        <Space size={6}>
          <Tooltip title="Edit Log">
            <Button size="small" shape="circle" icon={<EditOutlined />} onClick={() => openLogModal(record)} />
          </Tooltip>
          <Popconfirm title="Delete this log?" onConfirm={() => removeLog(record._id)} okText="Delete" okType="danger">
            <Tooltip title="Delete Log">
              <Button size="small" shape="circle" icon={<DeleteOutlined />} danger />
            </Tooltip>
          </Popconfirm>
        </Space>
      )
    }
  ];

  return (
    <Card size="small">
      <Space wrap style={{ marginBottom: 12 }}>
        <Select
          size="small"
          placeholder="Level"
          allowClear
          style={{ width: 110 }}
          onChange={(v) => setParams((p) => ({ ...p, level: v || '', page: 1 }))}
          options={[{ value: 'info' }, { value: 'warn' }, { value: 'error' }]}
        />
        <Input
          size="small"
          placeholder="Action filter"
          allowClear
          style={{ width: 180 }}
          onPressEnter={(e) => setParams((p) => ({ ...p, action: e.target.value, page: 1 }))}
        />
        <Button size="small" icon={<ReloadOutlined />} loading={loading} onClick={load}>Refresh</Button>
        <Button size="small" type="primary" icon={<PlusOutlined />} onClick={() => openLogModal()}>Add Log</Button>
      </Space>
      <Table
        dataSource={logs}
        columns={columns}
        rowKey="_id"
        size="small"
        scroll={{ x: 640 }}
        pagination={{
          total,
          current: params.page,
          pageSize: params.limit,
          onChange: (page) => setParams((p) => ({ ...p, page }))
        }}
        loading={loading}
        className="developer-logs-table"
        style={{ fontSize: 11 }}
      />
      <Modal
        title={editingLog ? 'Edit App Log' : 'Add App Log'}
        open={logModalOpen}
        onOk={saveLog}
        onCancel={() => { setLogModalOpen(false); setEditingLog(null); }}
        okText="Save"
        destroyOnClose
      >
        <Form form={logForm} layout="vertical">
          <Form.Item name="level" label="Level" rules={[{ required: true }]}>
            <Select options={[{ value: 'info', label: 'Info' }, { value: 'warn', label: 'Warning' }, { value: 'error', label: 'Error' }]} />
          </Form.Item>
          <Form.Item name="action" label="Action" rules={[{ required: true, message: 'Action is required.' }]}>
            <Input placeholder="admin.user.update" />
          </Form.Item>
          <Form.Item name="actor" label="Actor">
            <Input placeholder="system or email" />
          </Form.Item>
          <Form.Item name="details" label="Details">
            <Input.TextArea rows={4} placeholder="Log details" />
          </Form.Item>
        </Form>
      </Modal>
    </Card>
  );
}

// ── User Account Manager ─────────────────────────────────────────
function UsersTab() {
  return <AccountsListTab />;
}

function AccountsListTab() {
  const [users, setUsers] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [params, setParams] = useState({ page: 1, limit: 15, search: '' });
  const [editTarget, setEditTarget] = useState(null);
  const [accessTarget, setAccessTarget] = useState(null);
  const [editForm] = Form.useForm();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await adminApi.getUsers(params);
      setUsers(data.users);
      setTotal(data.total);
    } catch (e) {
      Swal.fire('Error', getApiMessage(e), 'error');
    } finally {
      setLoading(false);
    }
  }, [params]);

  useEffect(() => { load(); }, [load]);

  const handleEdit = (user) => {
    setEditTarget(user);
    editForm.setFieldsValue({ name: user.name, role: user.role, emailVerified: user.emailVerified });
  };

  const handleSave = async () => {
    try {
      const values = await editForm.validateFields();
      await adminApi.updateUser(editTarget._id, values);
      Swal.fire('Updated', 'User updated successfully.', 'success');
      setEditTarget(null);
      load();
    } catch (e) {
      if (e.errorFields) return;
      Swal.fire('Error', getApiMessage(e), 'error');
    }
  };

  const handleDelete = async (id) => {
    try {
      await adminApi.deleteUser(id);
      Swal.fire('Deleted', 'User account removed.', 'success');
      load();
    } catch (e) {
      Swal.fire('Error', getApiMessage(e), 'error');
    }
  };

  const handleApprove = async (record) => {
    try {
      const { data } = await adminApi.approveUser(record._id);
      setUsers((prev) => prev.map((item) => item._id === record._id ? data.user : item));
      Swal.fire('Approved', data.message || 'User approved and notified.', 'success');
    } catch (e) {
      Swal.fire('Error', getApiMessage(e), 'error');
    }
  };

  const handleAccessSave = async (user, accessPolicy) => {
    try {
      const { data } = await adminApi.updateUser(user._id, { accessPolicy });
      setUsers((prev) => prev.map((item) => item._id === user._id ? data.user : item));
      setAccessTarget(null);
      Swal.fire('Saved', 'Access settings updated for this account.', 'success');
    } catch (e) {
      Swal.fire('Error', getApiMessage(e), 'error');
    }
  };

  const columns = [
    {
      title: 'Name',
      dataIndex: 'name',
      key: 'name',
      render: (_, record) => (
        <Space>
          <Avatar size="small" icon={!record.name ? <UserOutlined /> : undefined}>{record.name ? initials(record.name) : null}</Avatar>
          <Text style={{ fontSize: 12 }}>{record.name}</Text>
        </Space>
      )
    },
    { title: 'Email', dataIndex: 'email', key: 'email', responsive: ['md'] },
    {
      title: 'Role',
      dataIndex: 'role',
      key: 'role',
      render: (v) => {
        const colors = { admin: 'gold', developer: 'purple', operator: 'blue', viewer: 'default' };
        return <Tag color={colors[v] || 'default'}>{v}</Tag>;
      }
    },
    {
      title: 'Verified',
      dataIndex: 'emailVerified',
      key: 'emailVerified',
      render: (v, record) => record.approvalStatus === 'pending'
        ? <Tag color="orange">Approval Pending</Tag>
        : v ? <Tag color="green">Verified</Tag> : <Tag color="orange">Pending</Tag>
    },
    {
      title: 'Actions',
      key: 'actions',
      render: (_, record) => (
        <Space>
          {record.approvalStatus === 'pending' && (
            <Tooltip title="Approve User">
              <Button size="small" shape="circle" icon={<CheckCircleOutlined />} onClick={() => handleApprove(record)} />
            </Tooltip>
          )}
          <Tooltip title="Manage Access">
            <Button size="small" shape="circle" icon={<LockOutlined />} onClick={() => setAccessTarget(record)} />
          </Tooltip>
          <Tooltip title="Edit User">
            <Button size="small" shape="circle" icon={<EditOutlined />} onClick={() => handleEdit(record)} />
          </Tooltip>
          <Popconfirm title="Delete this user?" onConfirm={() => handleDelete(record._id)} okText="Delete" okType="danger">
            <Tooltip title="Delete User">
              <Button size="small" shape="circle" icon={<DeleteOutlined />} danger />
            </Tooltip>
          </Popconfirm>
        </Space>
      )
    }
  ];

  return (
    <Card size="small">
      <Space wrap style={{ marginBottom: 12 }}>
        <Input
          size="small"
          placeholder="Search by name or email"
          allowClear
          style={{ width: 240 }}
          onPressEnter={(e) => setParams((p) => ({ ...p, search: e.target.value, page: 1 }))}
        />
        <Button size="small" icon={<ReloadOutlined />} loading={loading} onClick={load}>Refresh</Button>
      </Space>
      <Table
        dataSource={users}
        columns={columns}
        rowKey="_id"
        size="small"
        scroll={{ x: 640 }}
        pagination={{ total, current: params.page, pageSize: params.limit, onChange: (page) => setParams((p) => ({ ...p, page })) }}
        loading={loading}
      />

      <Modal
        title="Edit User"
        open={Boolean(editTarget)}
        onOk={handleSave}
        onCancel={() => setEditTarget(null)}
        okText="Save"
      >
        <Form form={editForm} layout="vertical">
          <Form.Item name="name" label="Name" rules={[{ required: true, min: 2 }]}>
            <Input />
          </Form.Item>
          <Form.Item name="role" label="Role" rules={[{ required: true }]}>
            <Select options={[
              { value: 'admin',     label: 'Administrator' },
              { value: 'developer', label: 'Developer' },
              { value: 'operator',  label: 'Operator' },
              { value: 'viewer',    label: 'Viewer' }
            ]} />
          </Form.Item>
          <Form.Item name="emailVerified" label="Email Verified">
            <Select options={[{ value: true, label: 'Verified' }, { value: false, label: 'Pending' }]} />
          </Form.Item>
        </Form>
      </Modal>
      <UserAccessModal
        user={accessTarget}
        open={Boolean(accessTarget)}
        onClose={() => setAccessTarget(null)}
        onSave={handleAccessSave}
      />
    </Card>
  );
}

// ── Security Status ──────────────────────────────────────────────
function SecurityTab() {
  const isHTTPS  = window.location.protocol === 'https:';
  const isSubtle = typeof crypto !== 'undefined' && !!crypto?.subtle;

  const rows = [
    { label: 'Protocol',           value: window.location.protocol, ok: isHTTPS },
    { label: 'Secure Context',     value: window.isSecureContext ? 'Yes' : 'No (HTTP)', ok: window.isSecureContext },
    { label: 'Session Cookie',     value: 'httpOnly, SameSite=Lax', ok: true },
    { label: 'Secure Cookie Flag', value: isHTTPS ? 'Enabled' : 'Disabled (HTTP dev)', ok: isHTTPS },
    { label: 'Storage Encryption', value: isSubtle ? 'AES-256-GCM (crypto.subtle)' : 'XOR-IV/32 (per-session key)', ok: true },
    { label: 'Crypto Engine',      value: isSubtle ? 'SubtleCrypto (HTTPS)' : 'crypto.getRandomValues (HTTP)', ok: true },
    { label: 'Rate Limiting',      value: 'Enabled (express-rate-limit)', ok: true },
    { label: 'Helmet Headers',     value: 'Enabled', ok: true },
    { label: 'HPP Protection',     value: 'Enabled', ok: true },
    { label: 'XSS Sanitization',   value: 'Enabled (xss)', ok: true }
  ];

  return (
    <Card size="small">
      <Descriptions bordered column={1} size="small">
        {rows.map((r) => (
          <Descriptions.Item key={r.label} label={r.label}>
            <Space>
              {r.ok ? <CheckCircleOutlined style={{ color: '#52c41a' }} /> : <CloseCircleOutlined style={{ color: '#ff4d4f' }} />}
              {r.value}
            </Space>
          </Descriptions.Item>
        ))}
      </Descriptions>
    </Card>
  );
}

// ── HRPMS DB Config ──────────────────────────────────────────────
function HrpmsConfigTab() {
  const [form]              = Form.useForm();
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState(null);
  const [collections, setCollections] = useState([]);
  const [status, setStatus] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.all([
      personnelApi.getDbConfig().catch(() => null),
      personnelApi.getHrpmsStatus().catch(() => null)
    ]).then(([cfgRes, statusRes]) => {
      if (cfgRes) {
        form.setFieldsValue({
          collection:        cfgRes.data.collection || 'employees',
          fieldName:         cfgRes.data.fieldMap?.name         || '',
          fieldEmployeeType: cfgRes.data.fieldMap?.employeeType || '',
          fieldDivision:     cfgRes.data.fieldMap?.division     || '',
          fieldSection:      cfgRes.data.fieldMap?.section      || '',
          fieldStatus:       cfgRes.data.fieldMap?.status       || ''
        });
      }
      if (statusRes) setStatus(statusRes.data);
    }).finally(() => setLoading(false));
  }, [form]);

  const handleTestEnv = async () => {
    setTesting(true); setTestResult(null);
    try {
      const res = await personnelApi.testEnvHrpms();
      const cols = res.data.collections || [];
      setCollections(cols);
      setTestResult({ ok: true, message: `Connected to ${res.data.dbName} — ${cols.length} collections` });
      if (cols.length > 0 && !form.getFieldValue('collection')) form.setFieldValue('collection', cols[0]);
    } catch (err) {
      setTestResult({ ok: false, message: err?.response?.data?.message || 'Connection failed' });
    } finally { setTesting(false); }
  };

  const handleSave = async (values) => {
    setSaving(true);
    try {
      await personnelApi.saveDbConfig({
        collection: values.collection || 'employees',
        fieldMap: {
          name:         values.fieldName         || '',
          employeeType: values.fieldEmployeeType || '',
          division:     values.fieldDivision     || '',
          section:      values.fieldSection      || '',
          status:       values.fieldStatus       || ''
        }
      });
      Swal.fire('Saved', 'HRPMS collection & field mappings saved.', 'success');
    } catch (err) {
      Swal.fire('Error', getApiMessage(err) || 'Failed to save', 'error');
    } finally { setSaving(false); }
  };

  if (loading) return <Card size="small"><Skeleton active paragraph={{ rows: 4 }} /></Card>;

  return (
    <Card size="small">
      {status && (
        <Alert
          type={status.ok === null ? 'info' : status.ok ? 'success' : 'warning'}
          showIcon style={{ marginBottom: 16, fontSize: 12 }}
          title={status.ok === null ? 'Connection not checked yet' : status.ok ? 'HRPMS Connected' : 'HRPMS Connection Issue'}
          description={
            <span style={{ fontSize: 11 }}>
              {status.message}
              {status.testedAt && <> &mdash; {new Date(status.testedAt).toLocaleString()}</>}
            </span>
          }
        />
      )}
      <Alert type="info" showIcon style={{ marginBottom: 16, fontSize: 12 }}
        title="Using .env MONGO_URI_HRPMS"
        description="Connection URI is read from the server environment variable. No manual input needed."
      />
      <Space style={{ marginBottom: 16 }}>
        <Button size="small" icon={<SyncOutlined spin={testing} />} onClick={handleTestEnv} loading={testing}>
          Test Connection
        </Button>
        {testResult && <Tag color={testResult.ok ? 'success' : 'error'} style={{ fontSize: 11 }}>{testResult.message}</Tag>}
      </Space>
      <Form form={form} layout="vertical" onFinish={handleSave}>
        <Form.Item name="collection" label="Source Collection" rules={[{ required: true }]}>
          {collections.length > 0
            ? <Select size="small" showSearch options={collections.map((c) => ({ value: c, label: c }))} />
            : <Input size="small" placeholder="employees" />
          }
        </Form.Item>
        <Divider orientation="left" plain>
          <Text type="secondary" style={{ fontSize: 11 }}>Optional Field Mappings</Text>
        </Divider>
        <Typography.Paragraph type="secondary" style={{ fontSize: 11, marginBottom: 12 }}>
          Leave blank to use auto-detection.
        </Typography.Paragraph>
        {[
          { name: 'fieldName',         label: 'Name field',          placeholder: 'name / fullName' },
          { name: 'fieldEmployeeType', label: 'Employee Type field',  placeholder: 'employeeType / empType' },
          { name: 'fieldDivision',     label: 'Division field',       placeholder: 'division / department' },
          { name: 'fieldSection',      label: 'Section field',        placeholder: 'section / unit' },
          { name: 'fieldStatus',       label: 'Status field',         placeholder: 'status / empStatus' }
        ].map((f) => (
          <Form.Item key={f.name} name={f.name} label={f.label}>
            <Input size="small" placeholder={f.placeholder} />
          </Form.Item>
        ))}
        <Form.Item>
          <Button type="primary" size="small" htmlType="submit" loading={saving}>Save Mapping</Button>
        </Form.Item>
      </Form>
    </Card>
  );
}


function UserAccessModal({ user, open, onClose, onSave }) {
  const [policy, setPolicy] = useState({});
  const [savingAccess, setSavingAccess] = useState(false);

  const LEVEL_RANK = { hidden: 0, view: 1, edit: 2, delete: 3 };
  const RANK_LEVEL = ['hidden', 'view', 'edit', 'delete'];

  useEffect(() => {
    if (user) setPolicy(getEffectiveAccessPolicy(user));
  }, [user]);

  const handleSave = async () => {
    setSavingAccess(true);
    try {
      await onSave(user, policy);
    } finally { setSavingAccess(false); }
  };

  const handleLevelClick = (featureKey, level) => {
    if (user?.role === 'admin') return;
    const current = normalizeAccessLevel(policy[featureKey]);
    if (level === 'hidden') {
      setPolicy((prev) => ({ ...prev, [featureKey]: 'hidden' }));
      return;
    }
    // Non-hidden: cumulative — clicking current exact level downgrades, otherwise sets
    if (current !== 'hidden' && LEVEL_RANK[current] === LEVEL_RANK[level]) {
      setPolicy((prev) => ({ ...prev, [featureKey]: RANK_LEVEL[LEVEL_RANK[level] - 1] }));
    } else {
      setPolicy((prev) => ({ ...prev, [featureKey]: level }));
    }
  };

  const featureGroups = useMemo(() => {
    const groups = {};
    ACCESS_FEATURES.forEach((f) => {
      if (!groups[f.group]) groups[f.group] = [];
      groups[f.group].push(f);
    });
    return Object.entries(groups);
  }, []);

  const isChecked = (featureKey, level) => {
    const current = normalizeAccessLevel(policy[featureKey]);
    if (level === 'hidden') return current === 'hidden';
    return current !== 'hidden' && LEVEL_RANK[current] >= LEVEL_RANK[level];
  };

  return (
    <Modal
      title={user ? `Manage Access — ${user.name}` : 'Manage Access'}
      open={open}
      onCancel={onClose}
      onOk={handleSave}
      okText="Save Access"
      confirmLoading={savingAccess}
      width={920}
      destroyOnClose
    >
      <Alert
        type="info" showIcon
        style={{ marginBottom: 14, fontSize: 12 }}
        title={user?.role === 'admin' ? 'Administrator accounts always keep full access.' : 'Select access levels per feature. Hidden hides the feature entirely; other levels are cumulative.'}
      />
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {featureGroups.map(([group, features]) => (
          <Card
            key={group}
            size="small"
            title={<Text style={{ fontSize: 12, fontWeight: 600, letterSpacing: 0.3 }}>{group}</Text>}
            styles={{ body: { padding: '8px 12px' } }}
          >
            {/* Header row */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr repeat(4, 96px)', alignItems: 'center', marginBottom: 4, paddingBottom: 4, borderBottom: '1px solid rgba(0,0,0,0.06)' }}>
              <Text type="secondary" style={{ fontSize: 11 }}>Feature</Text>
              {ACCESS_LEVELS.map((lv) => (
                <Text key={lv.value} type="secondary" style={{ fontSize: 11, textAlign: 'center' }}>{lv.label}</Text>
              ))}
            </div>
            {features.map((feature) => (
              <div key={feature.key} style={{ display: 'grid', gridTemplateColumns: '1fr repeat(4, 96px)', alignItems: 'center', padding: '5px 0' }}>
                <Text style={{ fontSize: 12 }}>{feature.label}</Text>
                {ACCESS_LEVELS.map((lv) => (
                  <div key={lv.value} style={{ display: 'flex', justifyContent: 'center' }}>
                    <Checkbox
                      checked={isChecked(feature.key, lv.value)}
                      disabled={user?.role === 'admin'}
                      onChange={() => handleLevelClick(feature.key, lv.value)}
                    />
                  </div>
                ))}
              </div>
            ))}
          </Card>
        ))}
      </div>
    </Modal>
  );
}
// ── Local Storage ────────────────────────────────────────────────
function LocalStorageTab() {
  const [rows, setRows] = useState([]);

  const refresh = useCallback(() => {
    const items = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      const value = localStorage.getItem(key) || '';
      items.push({ scope: 'localStorage', key, value: `Protected (${value.length} chars)` });
    }
    for (let i = 0; i < sessionStorage.length; i++) {
      const key = sessionStorage.key(i);
      const value = sessionStorage.getItem(key) || '';
      items.push({ scope: 'sessionStorage', key, value: key.includes('cryptoKey') ? 'Session encryption key' : `Protected (${value.length} chars)` });
    }
    setRows(items);
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  const columns = [
    { title: 'Scope', dataIndex: 'scope', key: 'scope', width: 130, render: (v) => <Tag style={{ fontSize: 11 }}>{v}</Tag> },
    { title: 'Key', dataIndex: 'key', key: 'key', width: '42%', render: (v) => <Text code style={{ fontSize: 11 }}>{v}</Text> },
    { title: 'Value', dataIndex: 'value', key: 'value', render: (v) => <Text type="secondary" style={{ fontSize: 11 }}>{v}</Text> }
  ];

  return (
    <Card size="small" extra={<Button size="small" icon={<ReloadOutlined />} onClick={refresh}>Refresh</Button>}>
      {rows.length === 0 ? (
        <Text type="secondary">No localStorage entries found.</Text>
      ) : (
        <Table dataSource={rows} columns={columns} pagination={false} size="small" rowKey={(r) => `${r.scope}:${r.key}`} />
      )}
    </Card>
  );
}

function AboutTab() {
  return (
    <Card size="small">
      <Flex vertical gap={8}>
        <Title level={5} style={{ margin: 0, fontSize: 14 }}>EMBR3 IIS Monitoring System</Title>
        <Text type="secondary" style={{ fontSize: 12 }}>Version 1.0.0</Text>
        <Divider style={{ margin: '8px 0' }} />
        <Text style={{ fontSize: 12 }}>Real-time IIS transaction monitoring and performance analytics platform.</Text>
        <Text type="secondary" style={{ fontSize: 11 }}>Built with React, Ant Design, Express and MongoDB.</Text>
      </Flex>
    </Card>
  );
}

// ── Main page ────────────────────────────────────────────────────
const mkLabel = (icon, text, collapsed) =>
  collapsed ? (
    <Tooltip title={text} placement="right">
      <span style={{ fontSize: 15, display: 'flex', alignItems: 'center', justifyContent: 'center', width: 24, height: 24 }}>
        {icon}
      </span>
    </Tooltip>
  ) : (
    <span style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 7 }}>
      {icon && <span style={{ opacity: 0.75 }}>{icon}</span>}{text}
    </span>
  );

const TAB_DEFS = [
  { key: 'system',   icon: <DatabaseOutlined />,          text: 'System & Database',   children: <SystemStatusTab /> },
  { key: 'hrpms',    icon: <SyncOutlined />,              text: 'HRPMS DB Config',      children: <HrpmsConfigTab /> },
  { key: 'logs',     icon: <FileTextOutlined />,          text: 'App Logs',             children: <LogsTab /> },
  { key: 'users',    icon: <LockOutlined />,              text: 'User Account Manager', children: <UsersTab /> },
  { key: 'security', icon: <SafetyCertificateOutlined />, text: 'Security Status',      children: <SecurityTab /> },
  { key: 'storage',  icon: <HddOutlined />,               text: 'Secure Storage',       children: <LocalStorageTab /> },
  { key: 'about',    icon: <InfoCircleOutlined />,        text: 'About',                children: <AboutTab /> }
];

export default function DeveloperManagerPage() {
  const [tabsCollapsed, setTabsCollapsed] = useState(false);
  const [activeTab, setActiveTab] = useState('system');

  const tabs = useMemo(
    () => TAB_DEFS.map((t) => ({ key: t.key, label: mkLabel(t.icon, t.text, tabsCollapsed), children: t.children })),
    [tabsCollapsed]
  );
  const activePane = tabs.find((tab) => tab.key === activeTab) || tabs[0];

  return (
    <div className="page-container">
      <div className="page-header">
        <div>
          <Title level={4} style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>Developer Manager</Title>
          <Text type="secondary" style={{ fontSize: 12 }}>
            System diagnostics, database operations &amp; user management
          </Text>
        </div>
      </div>
      <div className={`developer-tabs-shell ${tabsCollapsed ? 'is-collapsed' : ''}`}>
        <aside className="developer-tabs-sidebar">
          <div className="developer-tabs-list">
            {tabs.map((tab) => {
              const active = tab.key === activePane.key;
              const raw = TAB_DEFS.find((def) => def.key === tab.key);
              return (
                <Tooltip key={tab.key} title={tabsCollapsed ? raw?.text : ''} placement="right">
                  <Button
                    type={active ? 'primary' : 'text'}
                    size="small"
                    icon={tabsCollapsed ? raw?.icon : null}
                    className="developer-tab-button"
                    onClick={() => setActiveTab(tab.key)}
                    aria-label={raw?.text}
                  >
                    {!tabsCollapsed && tab.label}
                  </Button>
                </Tooltip>
              );
            })}
          </div>
          <div className="developer-tabs-footer">
            <Tooltip title={tabsCollapsed ? 'Expand panel' : 'Collapse panel'} placement="right">
              <Button
                type="text"
                size="small"
                icon={tabsCollapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
                onClick={() => setTabsCollapsed((v) => !v)}
                className="developer-tabs-collapse"
                aria-label={tabsCollapsed ? 'Expand tab panel' : 'Collapse tab panel'}
              />
            </Tooltip>
          </div>
        </aside>
        <section className="developer-tabs-content">
          {activePane.children}
        </section>
      </div>
    </div>
  );
}
