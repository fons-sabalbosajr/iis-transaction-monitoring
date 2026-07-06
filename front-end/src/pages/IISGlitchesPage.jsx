import {
  AlertOutlined,
  CheckCircleOutlined,
  DownOutlined,
  FilterOutlined,
  ReloadOutlined,
  SearchOutlined,
  TeamOutlined,
  ToolOutlined,
  UpOutlined,
  WarningOutlined
} from '@ant-design/icons';
import {
  Alert,
  Badge,
  Button,
  Card,
  Col,
  DatePicker,
  Descriptions,
  Empty,
  Flex,
  Form,
  Input,
  InputNumber,
  Modal,
  Row,
  Select,
  Space,
  Statistic,
  Table,
  Tag,
  Tooltip,
  Typography,
  message
} from 'antd';
import dayjs from 'dayjs';
import { motion } from 'framer-motion';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getApiMessage, transactionApi } from '../services/api.js';
import { formatDurationFromDays, formatDateTime } from '../utils/iisTransactions.js';

const { Text, Title, Paragraph } = Typography;
const { RangePicker } = DatePicker;

const GLITCH_TYPE_META = {
  invalid_date: { label: 'Invalid / missing date', color: 'volcano' },
  extreme_aging: { label: 'Extreme aging', color: 'red' },
  stale_open: { label: 'Stale open', color: 'orange' },
  employee_mismatch: { label: 'Employee mismatch', color: 'gold' },
  no_status: { label: 'Missing status', color: 'default' },
};

const RESOLUTION_ACTIONS = [
  { value: 'close', label: 'Close transaction' },
  { value: 'complete', label: 'Mark as completed' },
  { value: 'archive', label: 'Archive as invalid record' },
];

const SORT_OPTIONS = [
  { value: 'avgProcessingDays', label: 'Average processing days' },
  { value: 'affectedCount', label: 'Affected transactions' },
  { value: 'employeeName', label: 'Employee name' },
  { value: 'oldestStaleDate', label: 'Oldest stale date' },
  { value: 'latestValidDate', label: 'Latest valid date' },
];

const INITIAL_FILTERS = {
  search: '',
  minAverageDays: 60,
  glitchType: '',
  status: '',
  dateFrom: null,
  dateTo: null,
  sortBy: 'avgProcessingDays',
  sortOrder: 'desc',
};

const agingColor = (days) => {
  if (days == null) return 'default';
  if (days > 365) return 'red';
  if (days > 180) return 'volcano';
  if (days > 90) return 'orange';
  return 'blue';
};

const avgColor = (days) => {
  const value = Number(days) || 0;
  if (value >= 180) return 'red';
  if (value >= 90) return 'volcano';
  if (value >= 60) return 'orange';
  return 'blue';
};

const mdy = (value) => {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return `${String(d.getUTCMonth() + 1).padStart(2, '0')}/${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCFullYear()).slice(-2)}`;
};

export default function IISGlitchesPage() {
  const [messageApi, contextHolder] = message.useMessage();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [typeCounts, setTypeCounts] = useState([]);
  const [defaultThreshold, setDefaultThreshold] = useState(60);
  const [resolvedCount, setResolvedCount] = useState(0);

  // Draft (form) filters vs applied filters used in the query.
  const [draft, setDraft] = useState(INITIAL_FILTERS);
  const [filters, setFilters] = useState(INITIAL_FILTERS);

  // Lazy-loaded transactions per expanded employee row.
  const [expandedKeys, setExpandedKeys] = useState([]);
  const [detailByKey, setDetailByKey] = useState({});
  const [flaggedOpen, setFlaggedOpen] = useState(true);

  const [resolveTarget, setResolveTarget] = useState(null);
  const [resolving, setResolving] = useState(false);
  const [resolveForm] = Form.useForm();

  const lastRequestKey = useRef('');

  // Debounce the free-text search into applied filters (resets pagination).
  useEffect(() => {
    const handle = setTimeout(() => {
      setFilters((prev) => (prev.search === draft.search ? prev : { ...prev, search: draft.search }));
      setPage(1);
    }, 400);
    return () => clearTimeout(handle);
  }, [draft.search]);

  const loadGlitches = useCallback(async ({ force = false } = {}) => {
    const params = {
      page,
      limit: pageSize,
      minAverageDays: filters.minAverageDays,
      sortBy: filters.sortBy,
      sortOrder: filters.sortOrder,
    };
    if (filters.search) params.search = filters.search;
    if (filters.glitchType) params.glitchType = filters.glitchType;
    if (filters.status) params.status = filters.status;
    if (filters.dateFrom) params.dateFrom = filters.dateFrom;
    if (filters.dateTo) params.dateTo = filters.dateTo;

    // Skip duplicate requests when nothing changed (basic client cache guard).
    const requestKey = JSON.stringify(params);
    if (!force && requestKey === lastRequestKey.current) return;
    lastRequestKey.current = requestKey;

    setLoading(true);
    setError(null);
    try {
      const { data } = await transactionApi.getGlitches(params);
      setRows(data.data || []);
      setTotal(data.total || 0);
      setTypeCounts(data.typeCounts || []);
      setResolvedCount(data.resolvedCount || 0);
      if (data.defaultThreshold) setDefaultThreshold(data.defaultThreshold);
    } catch (err) {
      setError(getApiMessage(err, 'Failed to load IIS glitches.'));
      setRows([]);
      setTotal(0);
    } finally {
      setLoading(false);
    }
  }, [page, pageSize, filters]);

  useEffect(() => {
    loadGlitches();
  }, [loadGlitches]);

  const applyFilters = () => {
    setPage(1);
    setFilters(draft);
  };

  const resetFilters = () => {
    setDraft(INITIAL_FILTERS);
    setPage(1);
    setFilters(INITIAL_FILTERS);
  };

  const loadEmployeeDetail = useCallback(async (key, { force = false } = {}) => {
    if (!force && detailByKey[key] && !detailByKey[key].error) return;
    setDetailByKey((prev) => ({ ...prev, [key]: { loading: true, data: prev[key]?.data || [], error: null } }));
    try {
      const { data } = await transactionApi.getGlitchEmployeeTransactions({ employeeKey: key });
      setDetailByKey((prev) => ({ ...prev, [key]: { loading: false, data: data.data || [], error: null } }));
    } catch (err) {
      setDetailByKey((prev) => ({ ...prev, [key]: { loading: false, data: [], error: getApiMessage(err, 'Failed to load transactions.') } }));
    }
  }, [detailByKey]);

  const onExpand = (expanded, record) => {
    setExpandedKeys(expanded ? [...expandedKeys, record.key] : expandedKeys.filter((k) => k !== record.key));
    if (expanded) loadEmployeeDetail(record.key);
  };

  const openResolve = useCallback((record, employeeKey) => {
    setResolveTarget({ ...record, _employeeKey: employeeKey });
    resolveForm.setFieldsValue({ resolutionAction: 'close', resolvedStatus: 'Closed', justification: '' });
  }, [resolveForm]);

  const submitResolve = async () => {
    try {
      const values = await resolveForm.validateFields();
      if (!resolveTarget) return;
      setResolving(true);
      await transactionApi.resolveGlitch(resolveTarget.id, {
        justification: values.justification,
        resolutionAction: values.resolutionAction,
        resolvedStatus: values.resolvedStatus,
      });
      messageApi.success('Glitch resolved and transaction updated.');
      const employeeKey = resolveTarget._employeeKey;
      setResolveTarget(null);
      window.dispatchEvent(new CustomEvent('embr3:iis-transactions-changed', { detail: { rows: null } }));
      // Refresh this employee's transactions and the main flagged list.
      if (employeeKey) await loadEmployeeDetail(employeeKey, { force: true });
      await loadGlitches({ force: true });
    } catch (err) {
      if (err?.errorFields) return;
      messageApi.error(getApiMessage(err, 'Failed to resolve the glitch.'));
    } finally {
      setResolving(false);
    }
  };

  const columns = useMemo(() => [
    {
      title: 'Employee',
      dataIndex: 'employeeName',
      key: 'employeeName',
      fixed: 'left',
      width: 220,
      render: (value, record) => (
        <div>
          <Text strong style={{ fontSize: 12 }}>{value}</Text>
          <div>
            {record.matchedAccount ? (
              <Text type="secondary" style={{ fontSize: 10 }}>
                {[record.matchedAccount.embId, record.matchedAccount.division].filter(Boolean).join(' · ') || 'HR-PMS matched'}
              </Text>
            ) : (
              <Tag color="orange" style={{ fontSize: 9, margin: 0 }}>Unmatched account</Tag>
            )}
            {record.matchStatus === 'review' && <Tag color="gold" style={{ fontSize: 9, margin: '0 0 0 4px' }}>Needs review</Tag>}
          </div>
        </div>
      ),
    },
    {
      title: 'Avg. time',
      dataIndex: 'avgProcessingDays',
      key: 'avgProcessingDays',
      width: 130,
      align: 'center',
      render: (value) => (
        <Tooltip title={`${value} days average`}>
          <Tag color={avgColor(value)} style={{ fontSize: 11, fontWeight: 600 }}>{formatDurationFromDays(value)}</Tag>
        </Tooltip>
      ),
    },
    {
      title: 'Affected',
      dataIndex: 'affectedCount',
      key: 'affectedCount',
      width: 88,
      align: 'center',
      render: (value) => <Tag color={value > 5 ? 'red' : 'blue'} style={{ fontSize: 11 }}>{value}</Tag>,
    },
    {
      title: 'Oldest stale',
      dataIndex: 'oldestStaleDate',
      key: 'oldestStaleDate',
      width: 105,
      render: (value) => <Text style={{ fontSize: 11 }}>{mdy(value)}</Text>,
    },
    {
      title: 'Latest valid',
      dataIndex: 'latestValidDate',
      key: 'latestValidDate',
      width: 105,
      render: (value) => <Text style={{ fontSize: 11 }}>{mdy(value)}</Text>,
    },
    {
      title: 'Glitch type',
      dataIndex: 'glitchTypes',
      key: 'glitchTypes',
      width: 190,
      render: (types, record) => (
        <Tooltip title={record.glitchReason}>
          <Space size={2} wrap>
            {(types || []).map((entry) => (
              <Tag key={entry.type} color={(GLITCH_TYPE_META[entry.type] || {}).color} style={{ fontSize: 9, margin: 0 }}>{entry.label}</Tag>
            ))}
          </Space>
        </Tooltip>
      ),
    },
    {
      title: 'Reason',
      dataIndex: 'glitchReason',
      key: 'glitchReason',
      render: (value) => <Text type="secondary" style={{ fontSize: 11 }}>{value}</Text>,
    },
  ], []);

  const expandedRowRender = useCallback((record) => {
    const detail = detailByKey[record.key] || { loading: true, data: [] };
    const txColumns = [
      { title: 'IIS No.', dataIndex: 'transactionNo', width: 120, render: (v) => <Text code style={{ fontSize: 10 }}>{v || '—'}</Text> },
      { title: 'Client / Company', dataIndex: 'companyName', width: 170, ellipsis: true, render: (v, r) => <Text style={{ fontSize: 11 }}>{v || r.subject || '—'}</Text> },
      { title: 'Trans. date', dataIndex: 'transactionDate', width: 105, render: (v, r) => <Text style={{ fontSize: 11 }}>{v ? mdy(v) : formatDateTime(r.dateLastActed || r.dateStarted)}</Text> },
      { title: 'Status', dataIndex: 'status', width: 100, render: (v) => v ? <Tag style={{ fontSize: 9 }}>{v}</Tag> : <Tag color="default" style={{ fontSize: 9 }}>none</Tag> },
      { title: 'Aging', dataIndex: 'agingDays', width: 80, align: 'center', render: (v) => v == null ? '—' : <Tag color={agingColor(v)} style={{ fontSize: 9 }}>{v}d</Tag> },
      {
        title: 'Issue', dataIndex: 'glitchType', width: 180,
        render: (v, r) => (
          <Tooltip title={r.glitchReason}>
            <Tag color={(GLITCH_TYPE_META[v] || {}).color} style={{ fontSize: 9 }}>{(GLITCH_TYPE_META[v] || {}).label || v}</Tag>
          </Tooltip>
        ),
      },
      {
        title: 'Action', key: 'action', width: 96, fixed: 'right',
        render: (_, r) => <Button size="small" type="primary" ghost icon={<ToolOutlined />} onClick={() => openResolve(r, record.key)}>Resolve</Button>,
      },
    ];
    if (detail.error) {
      return <Alert type="error" showIcon message="Could not load transactions" description={detail.error} style={{ margin: 8 }} />;
    }
    return (
      <Table
        size="small"
        rowKey="id"
        loading={detail.loading}
        dataSource={detail.data}
        columns={txColumns}
        pagination={detail.data.length > 8 ? { pageSize: 8, size: 'small' } : false}
        scroll={{ x: 860 }}
        locale={{ emptyText: detail.loading ? 'Loading…' : 'No affected transactions.' }}
        style={{ margin: '4px 0' }}
      />
    );
  }, [detailByKey, openResolve]);

  return (
    <motion.div className="page-container" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.3 }}>
      {contextHolder}
      <div className="settings-hero" style={{ background: 'linear-gradient(135deg, #3f1d38 0%, #7c2d12 55%, #b45309 100%)' }}>
        <div className="settings-hero-icon"><AlertOutlined /></div>
        <div className="settings-hero-copy">
          <Text className="settings-hero-eyebrow">IIS Data Management</Text>
          <Title level={3} className="settings-hero-title">IIS Glitches</Title>
          <Text className="settings-hero-subtitle">
            Employees whose average processing time is {defaultThreshold}+ days because old, stale, or mismatched transactions are still
            attached to their account. Expand a row to review and resolve the affected transactions.
          </Text>
        </div>
      </div>

      <Row gutter={[10, 10]} style={{ marginBottom: 12 }}>
        <Col xs={12} sm={8} md={6} lg={5}>
          <Card size="small">
            <Statistic title="Flagged employees" value={total} valueStyle={{ color: '#e11d48' }} prefix={<WarningOutlined />} />
          </Card>
        </Col>
        {typeCounts.slice(0, 4).map((item) => (
          <Col xs={12} sm={8} md={6} lg={4} key={item.type}>
            <Card size="small">
              <Statistic title={item.label} value={item.count} valueStyle={{ fontSize: 20, color: '#b45309' }} />
            </Card>
          </Col>
        ))}
      </Row>

      <Card size="small" className="glitch-filter-card" style={{ marginBottom: 12 }}>
        <Row gutter={[10, 10]} align="bottom">
          <Col xs={24} sm={12} md={8} lg={6}>
            <Text type="secondary" style={{ fontSize: 11 }}>Search employee / EMB ID</Text>
            <Input
              allowClear
              prefix={<SearchOutlined />}
              placeholder="Type to search…"
              value={draft.search}
              onChange={(e) => setDraft((prev) => ({ ...prev, search: e.target.value }))}
            />
          </Col>
          <Col xs={12} sm={8} md={6} lg={4}>
            <Text type="secondary" style={{ fontSize: 11 }}>Min. avg days</Text>
            <InputNumber
              min={0}
              max={3650}
              style={{ width: '100%' }}
              value={draft.minAverageDays}
              onChange={(value) => setDraft((prev) => ({ ...prev, minAverageDays: value ?? 0 }))}
            />
          </Col>
          <Col xs={12} sm={8} md={6} lg={4}>
            <Text type="secondary" style={{ fontSize: 11 }}>Glitch type</Text>
            <Select
              allowClear
              style={{ width: '100%' }}
              placeholder="All types"
              value={draft.glitchType || undefined}
              onChange={(value) => setDraft((prev) => ({ ...prev, glitchType: value || '' }))}
              options={Object.entries(GLITCH_TYPE_META).map(([value, meta]) => ({ value, label: meta.label }))}
            />
          </Col>
          <Col xs={12} sm={8} md={6} lg={4}>
            <Text type="secondary" style={{ fontSize: 11 }}>Sort by</Text>
            <Select
              style={{ width: '100%' }}
              value={draft.sortBy}
              onChange={(value) => setDraft((prev) => ({ ...prev, sortBy: value }))}
              options={SORT_OPTIONS}
            />
          </Col>
          <Col xs={12} sm={8} md={6} lg={3}>
            <Text type="secondary" style={{ fontSize: 11 }}>Order</Text>
            <Select
              style={{ width: '100%' }}
              value={draft.sortOrder}
              onChange={(value) => setDraft((prev) => ({ ...prev, sortOrder: value }))}
              options={[{ value: 'desc', label: 'High → low' }, { value: 'asc', label: 'Low → high' }]}
            />
          </Col>
          <Col xs={24} sm={16} md={12} lg={7}>
            <Text type="secondary" style={{ fontSize: 11 }}>Transaction date range</Text>
            <RangePicker
              style={{ width: '100%' }}
              value={[draft.dateFrom ? dayjs(draft.dateFrom) : null, draft.dateTo ? dayjs(draft.dateTo) : null]}
              onChange={(range) => setDraft((prev) => ({
                ...prev,
                dateFrom: range?.[0] ? range[0].format('YYYY-MM-DD') : null,
                dateTo: range?.[1] ? range[1].format('YYYY-MM-DD') : null,
              }))}
            />
          </Col>
          <Col xs={24}>
            <Space wrap>
              <Button type="primary" icon={<FilterOutlined />} onClick={applyFilters}>Apply filters</Button>
              <Button icon={<ReloadOutlined />} onClick={resetFilters}>Reset</Button>
              <Button icon={<ReloadOutlined />} onClick={() => loadGlitches({ force: true })} loading={loading}>Refresh</Button>
            </Space>
          </Col>
        </Row>
      </Card>

      {error && (
        <Alert type="error" showIcon closable message="Could not load glitches" description={error} style={{ marginBottom: 12 }} />
      )}

      <Card
        size="small"
        className="glitch-flagged-card"
        title={(
          <Space size={10} wrap>
            <Space size={6}><TeamOutlined /><Text strong>Flagged Employees</Text></Space>
            <Text type="secondary" style={{ fontSize: 11, fontWeight: 400 }}>
              Employees with stale or inactive transactions affecting average processing time
            </Text>
          </Space>
        )}
        extra={(
          <Space size={8} wrap>
            <Tooltip title="Unresolved flagged employees"><Tag color="error" style={{ margin: 0 }}>{total} unresolved</Tag></Tooltip>
            <Tooltip title="Transactions already resolved"><Tag color="success" style={{ margin: 0 }}>{resolvedCount} resolved</Tag></Tooltip>
            <Badge count={total} overflowCount={9999} showZero color="#e11d48" title="Total flagged employees" />
            <Tooltip title={flaggedOpen ? 'Collapse' : 'Expand'}>
              <Button
                size="small"
                type="text"
                icon={flaggedOpen ? <UpOutlined /> : <DownOutlined />}
                onClick={() => setFlaggedOpen((open) => !open)}
              >
                {flaggedOpen ? 'Collapse' : 'Expand'}
              </Button>
            </Tooltip>
          </Space>
        )}
        styles={{ body: { padding: 0, display: flaggedOpen ? 'block' : 'none' } }}
      >
        <Table
          size="small"
          rowKey="key"
          loading={loading}
          dataSource={rows}
          columns={columns}
          scroll={{ x: 1080 }}
          expandable={{ expandedRowRender, onExpand, expandedRowKeys: expandedKeys }}
          locale={{
            emptyText: (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={loading ? 'Loading…' : `No employees at or above ${filters.minAverageDays} average days for the current filters.`}
              />
            ),
          }}
          pagination={{
            current: page,
            pageSize,
            total,
            showSizeChanger: true,
            pageSizeOptions: ['10', '20', '50', '100'],
            size: 'small',
            showTotal: (t, range) => `${range[0]}-${range[1]} of ${t} employee${t === 1 ? '' : 's'}`,
            onChange: (nextPage, nextSize) => {
              setPage(nextPage);
              setPageSize(nextSize);
            },
          }}
        />
      </Card>

      <Modal
        open={Boolean(resolveTarget)}
        title={<Space><ToolOutlined /> Resolve IIS Glitch</Space>}
        onCancel={() => setResolveTarget(null)}
        onOk={submitResolve}
        okText="Resolve glitch"
        okButtonProps={{ icon: <CheckCircleOutlined />, loading: resolving }}
        confirmLoading={resolving}
        destroyOnHidden
        width={640}
      >
        {resolveTarget && (
          <Flex vertical gap={14}>
            <Alert
              type="warning"
              showIcon
              message="This will update the live transaction record"
              description="The transaction status changes and audit fields (resolved by, date, justification, previous status) are stored. It will no longer inflate the employee's average."
            />
            <Descriptions size="small" column={1} bordered
              items={[
                { key: 'no', label: 'IIS No.', children: resolveTarget.transactionNo || '—' },
                { key: 'client', label: 'Client / Company', children: resolveTarget.companyName || resolveTarget.subject || '—' },
                { key: 'date', label: 'Transaction date', children: resolveTarget.transactionDate ? mdy(resolveTarget.transactionDate) : formatDateTime(resolveTarget.dateLastActed || resolveTarget.dateStarted) },
                { key: 'status', label: 'Current status', children: resolveTarget.status || 'none' },
                { key: 'aging', label: 'Aging', children: resolveTarget.agingDays == null ? '—' : `${resolveTarget.agingDays} days` },
                {
                  key: 'issue',
                  label: 'Detected issue',
                  children: (
                    <Space direction="vertical" size={2}>
                      <Tag color={(GLITCH_TYPE_META[resolveTarget.glitchType] || {}).color}>{(GLITCH_TYPE_META[resolveTarget.glitchType] || {}).label || resolveTarget.glitchType}</Tag>
                      <Text type="secondary" style={{ fontSize: 12 }}>{resolveTarget.glitchReason}</Text>
                    </Space>
                  ),
                },
              ]}
            />
            <Form form={resolveForm} layout="vertical" requiredMark="optional">
              <Row gutter={12}>
                <Col xs={24} sm={12}>
                  <Form.Item name="resolutionAction" label="Resolution action" rules={[{ required: true }]}>
                    <Select options={RESOLUTION_ACTIONS} />
                  </Form.Item>
                </Col>
                <Col xs={24} sm={12}>
                  <Form.Item name="resolvedStatus" label="Set status to" rules={[{ required: true }]}>
                    <Select
                      options={[
                        { value: 'Closed', label: 'Closed' },
                        { value: 'Completed', label: 'Completed' },
                        { value: 'Resolved', label: 'Resolved' },
                        { value: 'Archived', label: 'Archived' },
                      ]}
                    />
                  </Form.Item>
                </Col>
              </Row>
              <Form.Item
                name="justification"
                label="Justification"
                rules={[{ required: true, min: 5, message: 'Please provide a justification (at least 5 characters).' }]}
              >
                <Input.TextArea rows={3} placeholder="Explain why this transaction is being resolved (kept in the audit trail)." maxLength={1000} showCount />
              </Form.Item>
            </Form>
          </Flex>
        )}
      </Modal>

      <Paragraph type="secondary" style={{ fontSize: 11, marginTop: 8 }}>
        Employees are flagged when their average processing time is at or above the configured threshold ({defaultThreshold} days) and stale/old
        transactions remain attached. Resolving a transaction records an audit trail and removes it from the average and the active glitch list.
      </Paragraph>
    </motion.div>
  );
}
