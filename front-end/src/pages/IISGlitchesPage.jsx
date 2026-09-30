import {
  AlertOutlined,
  CheckCircleOutlined,
  ClearOutlined,
  DownloadOutlined,
  DownOutlined,
  FieldTimeOutlined,
  FilterOutlined,
  ReloadOutlined,
  SearchOutlined,
  TeamOutlined,
  ToolOutlined,
  UpOutlined,
  UserDeleteOutlined,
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
  Skeleton,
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
import './glitches.css';

const { Text, Title, Paragraph } = Typography;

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
  resignedCos: false,
  date: null,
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
  const [exporting, setExporting] = useState(false);

  // Draft (form) filters vs applied filters used in the query.
  const [draft, setDraft] = useState(INITIAL_FILTERS);
  const [filters, setFilters] = useState(INITIAL_FILTERS);

  // Lazy-loaded transactions per expanded employee row.
  const [expandedKeys, setExpandedKeys] = useState([]);
  const [detailByKey, setDetailByKey] = useState({});
  // Open by default: the flagged list is the page's only content, and starting
  // collapsed left the page looking empty with nothing to "expand a row" on.
  const [flaggedOpen, setFlaggedOpen] = useState(true);

  const [resolveTarget, setResolveTarget] = useState(null);
  const [resolving, setResolving] = useState(false);
  const [resolveForm] = Form.useForm();

  // Bulk resolution — select several affected transactions for one employee and
  // resolve them together. Selection is tracked per expanded employee row.
  const [selectedByKey, setSelectedByKey] = useState({});
  const [bulkTarget, setBulkTarget] = useState(null); // { employeeKey, ids }
  const [bulkResolving, setBulkResolving] = useState(false);
  const [bulkForm] = Form.useForm();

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
    if (filters.resignedCos) params.resignedCos = true;
    // Single-date filter — bound the day on both ends server-side.
    if (filters.date) {
      params.dateFrom = filters.date;
      params.dateTo = filters.date;
    }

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

  // Export every affected transaction for the flagged employees matching the
  // CURRENT filters (server-side, not just the visible page). Each row carries
  // the IIS Transaction Ref No so exports trace back to the source records.
  const handleExportGlitches = async () => {
    try {
      setExporting(true);
      const params = { minAverageDays: filters.minAverageDays };
      if (filters.search) params.search = filters.search;
      if (filters.glitchType) params.glitchType = filters.glitchType;
      if (filters.status) params.status = filters.status;
      if (filters.resignedCos) params.resignedCos = true;
      if (filters.date) {
        params.dateFrom = filters.date;
        params.dateTo = filters.date;
      }

      const response = await transactionApi.exportGlitches(params);
      const url = window.URL.createObjectURL(new Blob([response.data]));
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', `iis-glitches-export-${dayjs().format('YYYY-MM-DD')}.xlsx`);
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
      messageApi.success('IIS glitches exported.');
    } catch (err) {
      messageApi.error(getApiMessage(err, 'Failed to export IIS glitches.'));
    } finally {
      setExporting(false);
    }
  };

  // Server-side paginated fetch of one employee's affected transactions. Only
  // the requested page is loaded (never the full list), and a page is not
  // re-fetched unless the page/size changed or a resolve forced a refresh.
  const loadEmployeeDetail = useCallback(async (key, { page = 1, pageSize = 8, force = false } = {}) => {
    const existing = detailByKey[key];
    if (!force && existing && !existing.error && existing.page === page && existing.pageSize === pageSize) return;
    setDetailByKey((prev) => ({
      ...prev,
      [key]: { loading: true, data: prev[key]?.data || [], total: prev[key]?.total || 0, error: null, page, pageSize },
    }));
    try {
      const { data } = await transactionApi.getGlitchEmployeeTransactions({ employeeKey: key, page, pageSize });
      setDetailByKey((prev) => ({
        ...prev,
        [key]: { loading: false, data: data.data || [], total: data.total || 0, error: null, page: data.page || page, pageSize: data.pageSize || pageSize },
      }));
    } catch (err) {
      setDetailByKey((prev) => ({
        ...prev,
        [key]: { loading: false, data: [], total: 0, error: getApiMessage(err, 'Failed to load transactions.'), page, pageSize },
      }));
    }
  }, [detailByKey]);

  const onExpand = (expanded, record) => {
    setExpandedKeys(expanded ? [...expandedKeys, record.key] : expandedKeys.filter((k) => k !== record.key));
    if (expanded) loadEmployeeDetail(record.key, { page: 1, pageSize: detailByKey[record.key]?.pageSize || 8 });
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
      // Resolved rows drop out — reload this employee's subtable at page 1.
      if (employeeKey) await loadEmployeeDetail(employeeKey, { page: 1, pageSize: detailByKey[employeeKey]?.pageSize || 8, force: true });
      await loadGlitches({ force: true });
    } catch (err) {
      if (err?.errorFields) return;
      messageApi.error(getApiMessage(err, 'Failed to resolve the glitch.'));
    } finally {
      setResolving(false);
    }
  };

  const setEmployeeSelection = useCallback((employeeKey, keys) => {
    setSelectedByKey((prev) => ({ ...prev, [employeeKey]: keys }));
  }, []);

  const openBulkResolve = useCallback((employeeKey) => {
    const ids = selectedByKey[employeeKey] || [];
    if (!ids.length) return;
    setBulkTarget({ employeeKey, ids });
    bulkForm.setFieldsValue({ resolutionAction: 'close', resolvedStatus: 'Closed', justification: '' });
  }, [selectedByKey, bulkForm]);

  const submitBulkResolve = async () => {
    try {
      const values = await bulkForm.validateFields();
      if (!bulkTarget) return;
      setBulkResolving(true);
      const { data } = await transactionApi.resolveGlitchesBulk({
        ids: bulkTarget.ids,
        justification: values.justification,
        resolutionAction: values.resolutionAction,
        resolvedStatus: values.resolvedStatus,
      });
      const resolved = data?.resolved ?? 0;
      const skipped = data?.skipped ?? 0;
      messageApi.success(`Resolved ${resolved} transaction${resolved === 1 ? '' : 's'}${skipped ? ` (${skipped} already resolved or not found)` : ''}.`);
      const { employeeKey } = bulkTarget;
      setBulkTarget(null);
      setSelectedByKey((prev) => ({ ...prev, [employeeKey]: [] }));
      window.dispatchEvent(new CustomEvent('embr3:iis-transactions-changed', { detail: { rows: null } }));
      // Refresh this employee's affected transactions (page 1) and the flagged
      // list so the now-resolved rows drop out of the glitch/aging calculations.
      if (employeeKey) await loadEmployeeDetail(employeeKey, { page: 1, pageSize: detailByKey[employeeKey]?.pageSize || 8, force: true });
      await loadGlitches({ force: true });
    } catch (err) {
      if (err?.errorFields) return;
      messageApi.error(getApiMessage(err, 'Failed to resolve the selected glitches.'));
    } finally {
      setBulkResolving(false);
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
            {record.matchedAccount
              && String(record.matchedAccount.status || '').toLowerCase() === 'resigned'
              && String(record.matchedAccount.employeeType || '').toUpperCase() === 'COS' && (
              <Tag icon={<UserDeleteOutlined />} color="red" style={{ fontSize: 9, margin: '0 0 0 4px' }}>Resigned COS</Tag>
            )}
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
    const detail = detailByKey[record.key] || { loading: true, data: [], total: 0, page: 1, pageSize: 8 };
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
    const selectedIds = selectedByKey[record.key] || [];
    return (
      <div className="glitch-expanded-wrap">
        {/* Bulk selection toolbar — resolve several transactions for this
            employee at once. Single-row Resolve (Action column) still works. */}
        <div className="glitch-bulk-toolbar">
          <Text type="secondary" style={{ fontSize: 11 }}>
            {selectedIds.length > 0
              ? `${selectedIds.length} transaction${selectedIds.length === 1 ? '' : 's'} selected`
              : 'Tick transactions to resolve several at once'}
          </Text>
          <Space size={6}>
            <Button size="small" disabled={!selectedIds.length} icon={<ClearOutlined />} onClick={() => setEmployeeSelection(record.key, [])}>
              Clear
            </Button>
            <Button
              size="small"
              type="primary"
              icon={<ToolOutlined />}
              disabled={!selectedIds.length}
              onClick={() => openBulkResolve(record.key)}
            >
              Resolve selected{selectedIds.length ? ` (${selectedIds.length})` : ''}
            </Button>
          </Space>
        </div>
        <Table
          className="glitch-tx-table"
          size="small"
          rowKey="id"
          loading={detail.loading}
          dataSource={detail.data}
          columns={txColumns}
          rowSelection={{
            selectedRowKeys: selectedIds,
            onChange: (keys) => setEmployeeSelection(record.key, keys),
            columnWidth: 36,
            fixed: true,
            // Keep selections across server-paginated pages for bulk resolve.
            preserveSelectedRowKeys: true,
          }}
          pagination={{
            current: detail.page || 1,
            pageSize: detail.pageSize || 8,
            total: detail.total || 0,
            size: 'small',
            showSizeChanger: true,
            pageSizeOptions: ['8', '10', '20', '50', '100'],
            showTotal: (t, range) => `${range[0]}-${range[1]} of ${t}`,
            // Server-side pagination — each page change fetches only that page.
            onChange: (current, pageSize) => loadEmployeeDetail(record.key, { page: current, pageSize }),
            onShowSizeChange: (_current, pageSize) => loadEmployeeDetail(record.key, { page: 1, pageSize }),
          }}
          scroll={{ x: 900 }}
          locale={{ emptyText: detail.loading ? 'Loading…' : 'No affected transactions.' }}
          style={{ margin: '4px 0' }}
        />
      </div>
    );
  }, [detailByKey, openResolve, selectedByKey, setEmployeeSelection, loadEmployeeDetail, openBulkResolve]);

  return (
    <motion.div className="page-container" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.3 }}>
      {contextHolder}
      {/* Header row: title/description on the left, summary cards (flagged
          count, resolved, top glitch type) pinned to the top-right. */}
      <Row gutter={[16, 16]} align="top" className="glitches-header-row">
        <Col xs={24} lg={13}>
          <div className="glitch-header">
            <span className="glitch-header-icon"><AlertOutlined /></span>
            <div className="glitch-header-copy">
              <Title level={4} className="glitch-header-title">IIS Glitches</Title>
              <Text className="glitch-header-sub">
                Employees whose average processing time is {defaultThreshold}+ days because old, stale, or mismatched transactions are still
                attached to their account. Expand a row to review and resolve the affected transactions.
              </Text>
            </div>
          </div>
        </Col>
        <Col xs={24} lg={11}>
          <Row gutter={[10, 10]} justify="end" className="glitch-summary-row">
            <Col xs={12} sm={8} lg={8}>
              <Card size="small" className="glitch-summary-card flagged-card">
                <Statistic title="Flagged Employees" value={total} valueStyle={{ color: '#e11d48', fontSize: 22 }} prefix={<WarningOutlined />} />
              </Card>
            </Col>
            <Col xs={12} sm={8} lg={8}>
              <Card size="small" className="glitch-summary-card">
                <Statistic title="Resolved" value={resolvedCount} valueStyle={{ color: '#16a34a', fontSize: 22 }} prefix={<CheckCircleOutlined />} />
              </Card>
            </Col>
            {typeCounts.slice(0, 1).map((item) => (
              <Col xs={12} sm={8} lg={8} key={item.type}>
                <Card size="small" className="glitch-summary-card">
                  <Statistic title={item.label} value={item.count} valueStyle={{ color: '#b45309', fontSize: 22 }} />
                </Card>
              </Col>
            ))}
          </Row>
        </Col>
      </Row>

      {/* Compact filter bar — every field shares the same width/height via a
          responsive auto-fit grid; action buttons sit on their own aligned row. */}
      <Card size="small" className="glitches-filter-card compact-filter-row" style={{ marginBottom: 12 }}>
        <div className="glitches-filter-grid">
          <Input
            allowClear
            size="small"
            prefix={<SearchOutlined />}
            placeholder="Search employee / EMB ID"
            value={draft.search}
            onChange={(e) => setDraft((prev) => ({ ...prev, search: e.target.value }))}
          />
          <InputNumber
            min={0}
            max={3650}
            size="small"
            placeholder="Min avg days"
            prefix={<FieldTimeOutlined />}
            value={draft.minAverageDays}
            onChange={(value) => setDraft((prev) => ({ ...prev, minAverageDays: value ?? 0 }))}
          />
          <Select
            allowClear
            size="small"
            placeholder="Glitch type"
            value={draft.glitchType || undefined}
            onChange={(value) => setDraft((prev) => ({ ...prev, glitchType: value || '' }))}
            options={Object.entries(GLITCH_TYPE_META).map(([value, meta]) => ({ value, label: meta.label }))}
          />
          <Select
            size="small"
            suffixIcon={<UserDeleteOutlined />}
            placeholder="Employee status"
            value={draft.resignedCos ? 'resignedCos' : 'all'}
            onChange={(value) => setDraft((prev) => ({ ...prev, resignedCos: value === 'resignedCos' }))}
            options={[
              { value: 'all', label: 'All employees' },
              { value: 'resignedCos', label: 'Resigned COS only' },
            ]}
          />
          <Select
            size="small"
            placeholder="Sort by"
            value={draft.sortBy}
            onChange={(value) => setDraft((prev) => ({ ...prev, sortBy: value }))}
            options={SORT_OPTIONS}
          />
          <Select
            size="small"
            value={draft.sortOrder}
            onChange={(value) => setDraft((prev) => ({ ...prev, sortOrder: value }))}
            options={[{ value: 'desc', label: 'High → low' }, { value: 'asc', label: 'Low → high' }]}
          />
          <DatePicker
            size="small"
            allowClear
            placeholder="Transaction date"
            format="MM/DD/YYYY"
            value={draft.date ? dayjs(draft.date) : null}
            onChange={(value) => setDraft((prev) => ({ ...prev, date: value ? value.format('YYYY-MM-DD') : null }))}
          />
        </div>
        <div className="glitches-filter-actions">
          <Tooltip title="Apply the selected filters">
            <Button size="small" type="primary" icon={<FilterOutlined />} onClick={applyFilters}>Filters</Button>
          </Tooltip>
          <Tooltip title="Reset all filters">
            <Button size="small" icon={<ClearOutlined />} onClick={resetFilters}>Clear</Button>
          </Tooltip>
          <Tooltip title="Reload the flagged employees">
            <Button size="small" icon={<ReloadOutlined />} onClick={() => loadGlitches({ force: true })} loading={loading}>Refresh</Button>
          </Tooltip>
          <Tooltip title="Export the filtered glitches to Excel (includes IIS Transaction Ref No)">
            <Button size="small" type="primary" icon={<DownloadOutlined />} loading={exporting} onClick={handleExportGlitches}>Export</Button>
          </Tooltip>
        </div>
      </Card>

      {error && (
        <Alert type="error" showIcon closable message="Could not load glitches" description={error} style={{ marginBottom: 12 }} />
      )}

      <Card
        size="small"
        className="glitch-flagged-card glitch-compact"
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
        {/* Skeleton on the very first load avoids an empty-table flash; once
            rows exist, the Table's own `loading` overlay handles refreshes. */}
        {loading && rows.length === 0 ? (
          <div style={{ padding: 16 }}>
            <Skeleton active paragraph={{ rows: 6 }} title={false} />
          </div>
        ) : (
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
        )}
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
        width="min(640px, 95vw)"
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

      {/* Bulk resolve — confirm + resolve every selected transaction for one employee. */}
      <Modal
        open={Boolean(bulkTarget)}
        title={<Space><ToolOutlined /> Resolve {bulkTarget?.ids?.length || 0} IIS Glitch{(bulkTarget?.ids?.length || 0) === 1 ? '' : 'es'}</Space>}
        onCancel={() => setBulkTarget(null)}
        onOk={submitBulkResolve}
        okText={`Resolve ${bulkTarget?.ids?.length || 0} transaction${(bulkTarget?.ids?.length || 0) === 1 ? '' : 's'}`}
        okButtonProps={{ icon: <CheckCircleOutlined />, loading: bulkResolving }}
        confirmLoading={bulkResolving}
        destroyOnHidden
        width="min(600px, 95vw)"
      >
        <Flex vertical gap={14}>
          <Alert
            type="warning"
            showIcon
            message={`This will resolve ${bulkTarget?.ids?.length || 0} selected transaction${(bulkTarget?.ids?.length || 0) === 1 ? '' : 's'}`}
            description="Each transaction is marked resolved/closed with an audit trail, removed from the employee's average, and excluded from IIS Glitches, flagged employees and aging totals. Already-resolved transactions are skipped."
          />
          <Form form={bulkForm} layout="vertical" requiredMark="optional">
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
              <Input.TextArea rows={3} placeholder="Explain why these transactions are being resolved (kept in the audit trail)." maxLength={1000} showCount />
            </Form.Item>
          </Form>
        </Flex>
      </Modal>

      <Paragraph type="secondary" style={{ fontSize: 11, marginTop: 8 }}>
        Employees are flagged when their average processing time is at or above the configured threshold ({defaultThreshold} days) and stale/old
        transactions remain attached. Resolving a transaction records an audit trail and removes it from the average and the active glitch list.
      </Paragraph>
    </motion.div>
  );
}
