import {
  DownloadOutlined,
  EyeOutlined,
  FileExcelOutlined,
  FilterOutlined,
  MessageOutlined,
  ReloadOutlined,
  SearchOutlined,
  TeamOutlined,
  UserOutlined,
  UserSwitchOutlined
} from '@ant-design/icons';
import {
  Avatar,
  Badge,
  Button,
  Card,
  Col,
  Collapse,
  Descriptions,
  Empty,
  Flex,
  Input,
  Modal,
  Pagination,
  Row,
  Segmented,
  Select,
  Skeleton,
  Space,
  Statistic,
  Table,
  Tabs,
  Tag,
  Tooltip,
  Typography,
  message
} from 'antd';
import { AnimatePresence, motion } from 'framer-motion';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '../context/useAuth.js';
import ResignedEmployeesTable from '../components/ResignedEmployeesTable.jsx';
import { getApiMessage, personnelApi, transactionApi } from '../services/api.js';
import { hasAccess } from '../utils/accessPolicy.js';
import {
  attachTransactionsEmployeeMatches,
  buildReceiverGroups,
  formatDateTime,
  initials,
  normalizeName,
  parseDateTime,
  sortTransactions,
  statusColor,
  typeColor
} from '../utils/iisTransactions.js';
import {
  AVG_DAYS_FORMULA_CHANGED_EVENT,
  computeAvgDaysActedUpon,
  loadAvgDaysFormulaSettings
} from '../utils/iisSummarySettings.js';

const { Text, Title } = Typography;

// ── Module-level data cache (survives component re-mounts) ────────────────
let _txCache = null;
let _txPersonnelCache = null;
let _txRequest = null;

const AVATAR_COLORS = ['#1677ff', '#0891b2', '#10b981', '#f59e0b', '#e11d48', '#7c3aed', '#0f766e', '#db2777'];

const colorFromName = (name = '') => {
  const score = [...name].reduce((total, char) => total + char.charCodeAt(0), 0);
  return AVATAR_COLORS[score % AVATAR_COLORS.length];
};

const escapeCsv = (value) => `"${String(value ?? '').replace(/"/g, '""')}"`;

const downloadCsv = (rows, filename) => {
  const headers = Object.keys(rows[0] || {});
  const csv = [headers.join(','), ...rows.map((row) => headers.map((header) => escapeCsv(row[header])).join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
};

function ThreadChatFeed({ threads, resetKey }) {
  const [pagination, setPagination] = useState({ current: 1, pageSize: 6 });

  useEffect(() => {
    setPagination((prev) => ({ ...prev, current: 1 }));
  }, [resetKey]);

  useEffect(() => {
    setPagination((prev) => {
      const maxPage = Math.max(1, Math.ceil(threads.length / prev.pageSize));
      return prev.current > maxPage ? { ...prev, current: maxPage } : prev;
    });
  }, [threads.length]);

  if (threads.length === 0) {
    return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No threads match the filter" style={{ margin: '28px 0' }} />;
  }

  const start = (pagination.current - 1) * pagination.pageSize;
  const pagedThreads = threads.slice(start, start + pagination.pageSize);
  const collapseItems = pagedThreads.map((thread) => {
    const senderName = thread.latest?.senderEmployee?.name || thread.latest?.senderName || 'Unknown Sender';
    const color = colorFromName(senderName);

    return {
      key: thread.key,
      label: (
        <div className="thread-collapse-label">
          <div className="thread-collapse-left">
            <Avatar size={30} style={{ background: color, fontSize: 11, flexShrink: 0 }}>
              {initials(senderName)}
            </Avatar>
            <div className="thread-collapse-info">
              <Space size={5} wrap>
                <Text code style={{ fontSize: 10 }}>{thread.latest?.transactionNo || '—'}</Text>
                <Text strong style={{ fontSize: 12 }}>{senderName}</Text>
                {thread.latest?.senderEmployee && (
                  <Tag color="green" style={{ fontSize: 10, margin: 0, lineHeight: '16px' }}>Matched</Tag>
                )}
              </Space>
              <Text style={{ fontSize: 11, display: 'block', marginTop: 2 }}>{thread.latest?.subject || '—'}</Text>
              <Space size={4} wrap style={{ marginTop: 4 }}>
                {thread.latest?.type && (
                  <Tag color={typeColor(thread.latest.type)} style={{ fontSize: 10, margin: 0 }}>{thread.latest.type}</Tag>
                )}
                {thread.latest?.status && (
                  <Tag color={statusColor(thread.latest.status)} style={{ fontSize: 10, margin: 0 }}>{thread.latest.status}</Tag>
                )}
                {thread.latest?.companyName && (
                  <Tag style={{ fontSize: 10, margin: 0 }}>{thread.latest.companyName}</Tag>
                )}
              </Space>
            </div>
          </div>
          <div className="thread-collapse-meta">
            <Text type="secondary" style={{ fontSize: 10 }}>
              {formatDateTime(thread.latest?.dateLastActed || thread.latest?.dateStarted)}
            </Text>
            <Tooltip title={`${thread.records.length} record${thread.records.length === 1 ? '' : 's'}`}>
              <Badge count={thread.records.length} style={{ background: color }} />
            </Tooltip>
          </div>
        </div>
      ),
      children: (
        <div className="thread-records-list">
          {thread.records.map((record) => (
            <div key={record.id || record.transactionKey} className="thread-record-item">
              <div className="thread-record-dot" />
              <div className="thread-record-body">
                <div className="thread-record-header">
                  <Text code style={{ fontSize: 10 }}>{record.transactionNo || '—'}</Text>
                  {record.type && (
                    <Tag color={typeColor(record.type)} style={{ fontSize: 10, margin: 0 }}>{record.type}</Tag>
                  )}
                  {record.status && (
                    <Tag color={statusColor(record.status)} style={{ fontSize: 10, margin: 0 }}>{record.status}</Tag>
                  )}
                  <Text type="secondary" style={{ fontSize: 10, marginLeft: 'auto' }}>
                    {formatDateTime(record.dateLastActed || record.dateStarted)}
                  </Text>
                </div>
                {record.actionTaken && (
                  <Text style={{ fontSize: 11 }}>{record.actionTaken}</Text>
                )}
                {record.remarks && (
                  <Text type="secondary" style={{ fontSize: 11, fontStyle: 'italic' }}>Remarks: {record.remarks}</Text>
                )}
                {!record.actionTaken && !record.remarks && record.subject && (
                  <Text style={{ fontSize: 11 }}>{record.subject}</Text>
                )}
              </div>
            </div>
          ))}
        </div>
      )
    };
  });

  return (
    <Flex vertical gap={8} className="thread-chat-feed">
      <Collapse
        className="thread-chat-collapse"
        items={collapseItems}
        ghost
      />
      <Pagination
        className="thread-pane-pagination"
        size="small"
        current={pagination.current}
        pageSize={pagination.pageSize}
        total={threads.length}
        showSizeChanger
        pageSizeOptions={['6', '10', '20']}
        showTotal={(total) => `${total} thread${total === 1 ? '' : 's'}`}
        onChange={(current, pageSize) => setPagination({ current, pageSize })}
      />
    </Flex>
  );
}

function ReceiverThreadModal({ group, open, onClose }) {
  const [modalSearch, setModalSearch] = useState('');
  const [modalType, setModalType] = useState([]);
  const [modalStatus, setModalStatus] = useState([]);

  if (!group) return null;
  const latest = group.latest;
  const matchedSenderCount = group.transactions.filter((transaction) => transaction.senderEmployee).length;
  const modalTypes = [...new Set(group.transactions.map((transaction) => transaction.type).filter(Boolean))].sort();
  const modalStatuses = [...new Set(group.transactions.map((transaction) => transaction.status).filter(Boolean))].sort();
  const filterRecord = (record) => {
    const query = normalizeName(modalSearch);
    if (query) {
      const haystack = normalizeName([
        record.transactionNo,
        record.senderEmployee?.name || record.senderName,
        record.subject,
        record.companyName,
        record.actionTaken,
        record.remarks,
        record.sourceFile
      ].filter(Boolean).join(' '));
      if (!haystack.includes(query)) return false;
    }
    if (modalType.length && !modalType.includes(record.type)) return false;
    if (modalStatus.length && !modalStatus.includes(record.status)) return false;
    return true;
  };
  const filteredRecords = group.transactions.filter(filterRecord);
  const filteredThreadRows = group.threads
    .map((thread) => ({ ...thread, records: thread.records.filter(filterRecord) }))
    .filter((thread) => thread.records.length > 0)
    .map((thread) => ({ ...thread, latest: sortTransactions(thread.records)[0] }));
  const threadFilterKey = `${group.key}|${modalSearch}|${modalType.join(',')}|${modalStatus.join(',')}`;

  const senderCell = (record) => {
    const senderName = record.senderEmployee?.name || record.senderName || 'Unknown Sender';
    return (
    <Space size={6}>
      <Tooltip title={senderName}>
        <Avatar size="small" style={{ background: colorFromName(senderName) }} icon={!record.senderName ? <UserOutlined /> : undefined}>{record.senderName ? initials(senderName) : null}</Avatar>
      </Tooltip>
      <div className="transaction-name-cell">
        <Tooltip title={senderName}>
          <Text strong ellipsis>{senderName}</Text>
        </Tooltip>
        <Text type="secondary">{record.senderEmployee?.embId || (record.senderEmployee ? 'Matched' : 'Unmatched')}</Text>
      </div>
    </Space>
    );
  };


  const recordColumns = [
    { title: 'IIS No.', dataIndex: 'transactionNo', width: 130, render: (value) => <Text code>{value || '-'}</Text> },
    { title: 'Sender', dataIndex: 'senderName', width: 230, render: (_, record) => senderCell(record) },
    { title: 'Action / Remarks', dataIndex: 'actionTaken', render: (_, record) => (
      <div className="transaction-modal-note">
        <Text>{record.actionTaken || '-'}</Text>
        {record.remarks && <Text type="secondary">{record.remarks}</Text>}
      </div>
    ) },
    { title: 'Status', dataIndex: 'status', width: 110, render: (value) => value ? <Tag color={statusColor(value)}>{value}</Tag> : '-' },
    { title: 'Last Acted', dataIndex: 'dateLastActed', width: 140, render: (value, record) => <Text style={{ fontSize: 10 }}>{formatDateTime(value || record.dateStarted)}</Text> }
  ];

  const tabItems = [
    {
      key: 'threads',
      label: 'Thread Panes',
      children: <ThreadChatFeed threads={filteredThreadRows} resetKey={threadFilterKey} />
    },
    {
      key: 'records',
      label: 'All Messages',
      children: (
        <Table
          size="small"
          rowKey={(record) => record.id || record.transactionKey}
          dataSource={filteredRecords}
          columns={recordColumns}
          scroll={{ x: 860, y: 360 }}
          pagination={{ pageSize: 8, showSizeChanger: true }}
        />
      )
    }
  ];

  return (
    <Modal
      title="Receiver Transactions"
      open={open}
      onCancel={onClose}
      footer={<Button onClick={onClose}>Close</Button>}
      width={1500}
      destroyOnClose
      className="transaction-thread-modal"
      styles={{ body: { display: 'flex', flexDirection: 'column', height: '80vh', overflow: 'hidden', padding: '12px 24px' } }}
    >
      <Flex vertical gap={10} style={{ width: '100%', flex: 1, minHeight: 0 }}>
        <Row gutter={[10, 10]} align="stretch" style={{ flexShrink: 0 }}>
          {/* Receiver identity */}
          <Col xs={24} sm={12}>
            <Card size="small" className="receiver-info-card" style={{ height: '100%' }}>
              <Space size={14}>
                <Avatar size={52} style={{ background: colorFromName(group.receiverName), fontSize: 18, flexShrink: 0 }}>
                  {initials(group.receiverName)}
                </Avatar>
                <div style={{ minWidth: 0 }}>
                  <Text strong style={{ fontSize: 15, display: 'block', lineHeight: 1.3 }}>{group.receiverName}</Text>
                  {group.receiverEmployee?.division && (
                    <Text type="secondary" style={{ fontSize: 11, display: 'block', marginTop: 2 }}>{group.receiverEmployee.division}</Text>
                  )}
                  <Tag color={group.receiverEmployee ? 'green' : 'orange'} style={{ fontSize: 10, marginTop: 5 }}>
                    {group.receiverEmployee ? 'Matched Employee' : 'Unmatched'}
                  </Tag>
                </div>
              </Space>
            </Card>
          </Col>

          {/* Merged stats */}
          <Col xs={24} sm={12}>
            <Card size="small" className="receiver-stat-card" style={{ height: '100%' }}>
              <div className="receiver-stat-grid">
                {[
                  { label: 'Threads', value: group.threads.length, color: '#1677ff' },
                  { label: 'Total Rows', value: group.transactions.length, color: '#0891b2' },
                  { label: 'Matched Senders', value: `${matchedSenderCount} / ${group.transactions.length}`, color: '#10b981' },
                  { label: 'Latest Acted', value: formatDateTime(latest?.dateLastActed || latest?.dateStarted), color: '#64748b', small: true },
                ].map((item) => (
                  <div key={item.label} className="receiver-stat-item">
                    <div style={{ color: item.color, fontSize: item.small ? 12 : 22, fontWeight: item.small ? 500 : 700, lineHeight: 1.2 }}>{item.value}</div>
                    <Text type="secondary" style={{ fontSize: 10 }}>{item.label}</Text>
                  </div>
                ))}
              </div>
            </Card>
          </Col>
        </Row>

        <Card size="small" className="transaction-modal-filter-card" style={{ flexShrink: 0 }}>
          <Space wrap>
            <Input
              size="small"
              prefix={<SearchOutlined />}
              placeholder="Search sender, IIS no., action, remarks"
              value={modalSearch}
              onChange={(event) => setModalSearch(event.target.value)}
              allowClear
              style={{ width: 300 }}
            />
            <Select
              size="small"
              mode="multiple"
              allowClear
              placeholder="Type"
              value={modalType}
              onChange={setModalType}
              style={{ minWidth: 160 }}
              options={modalTypes.map((type) => ({ value: type, label: type }))}
            />
            <Select
              size="small"
              mode="multiple"
              allowClear
              placeholder="Status"
              value={modalStatus}
              onChange={setModalStatus}
              style={{ minWidth: 150 }}
              options={modalStatuses.map((status) => ({ value: status, label: status }))}
            />
            <Button size="small" icon={<ReloadOutlined />} onClick={() => { setModalSearch(''); setModalType([]); setModalStatus([]); }}>Reset</Button>
          </Space>
        </Card>

        <div style={{ flex: 1, minHeight: 0, overflow: 'auto' }}>
          <Tabs size="small" items={tabItems} />
        </div>
      </Flex>
    </Modal>
  );
}

export default function IISTransactionsPage() {
  const { user } = useAuth();
  const [messageApi, contextHolder] = message.useMessage();
  const [transactions, setTransactions] = useState(() => _txCache || []);
  const [personnelRows, setPersonnelRows] = useState(() => _txPersonnelCache || []);
  const [loading, setLoading] = useState(!_txCache);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState([]);
  const [statusFilter, setStatusFilter] = useState([]);
  const [fileFilter, setFileFilter] = useState([]);
  const [matchFilter, setMatchFilter] = useState('all');
  const [selectedGroup, setSelectedGroup] = useState(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportOptions, setExportOptions] = useState({
    mode: 'summary',
    search: '',
    typeFilter: [],
    statusFilter: [],
    fileFilter: [],
    matchFilter: 'all'
  });
  const [activeTab, setActiveTab] = useState('transactions');
  const [summarySearch, setSummarySearch] = useState('');
  const [summaryEmpTypeFilter, setSummaryEmpTypeFilter] = useState([]);
  const [summaryDivFilter, setSummaryDivFilter] = useState([]);
  const [summaryPagination, setSummaryPagination] = useState({ current: 1, pageSize: 15 });
  const [txPagination, setTxPagination] = useState({ current: 1, pageSize: 10 });
  const [avgDaysFormula, setAvgDaysFormula] = useState(() => loadAvgDaysFormulaSettings());
  const [summaryNow, setSummaryNow] = useState(null);

  const canViewThreads = hasAccess(user, 'iis_transactions_details');

  const loadData = useCallback(async (event) => {
    const isUploadEvent = event?.type === 'embr3:iis-transactions-changed';
    const eventRows = isUploadEvent && Array.isArray(event?.detail?.rows) ? event.detail.rows : null;

    if (isUploadEvent) {
      _txCache = null;
      _txRequest = null;
    }

    if (!event && _txCache) {
      setTransactions(_txCache);
      setPersonnelRows(_txPersonnelCache || []);
      setLoading(false);
      return;
    }

    setLoading(true);
    try {
      if (!_txRequest) {
        const transactionPromise = eventRows ? Promise.resolve({ data: { data: eventRows } }) : transactionApi.getAll();
        _txRequest = Promise.all([
          personnelApi.getAll(),
          transactionPromise
        ]).finally(() => {
          _txRequest = null;
        });
      }
      const [personnelRes, transactionRes] = await _txRequest;
      const employees = personnelRes.data.data || [];
      const storedRows = transactionRes.data.data || [];
      const rows = Array.isArray(storedRows) ? attachTransactionsEmployeeMatches(storedRows, employees) : [];
      const sorted = sortTransactions(rows);
      setTransactions(sorted);
      setPersonnelRows(employees);
      _txCache = sorted;
      _txPersonnelCache = employees;
    } catch (error) {
      if (_txCache) {
        setTransactions(_txCache);
        messageApi.warning('Showing cached IIS transaction data while the server refresh is unavailable.');
      } else {
        messageApi.error(getApiMessage(error, 'Failed to load IIS transaction data.'));
      }
    } finally {
      setLoading(false);
    }
  }, [messageApi]);

  useEffect(() => { loadData(); }, [loadData]);

  useEffect(() => {
    window.addEventListener('embr3:iis-transactions-changed', loadData);
    window.addEventListener('embr3:iis-personnel-changed', loadData);
    return () => {
      window.removeEventListener('embr3:iis-transactions-changed', loadData);
      window.removeEventListener('embr3:iis-personnel-changed', loadData);
    };
  }, [loadData]);

  useEffect(() => {
    const refreshFormula = () => setAvgDaysFormula(loadAvgDaysFormulaSettings());
    window.addEventListener(AVG_DAYS_FORMULA_CHANGED_EVENT, refreshFormula);
    return () => window.removeEventListener(AVG_DAYS_FORMULA_CHANGED_EVENT, refreshFormula);
  }, []);

  useEffect(() => {
    setSummaryNow(Date.now());
    const timer = window.setInterval(() => setSummaryNow(Date.now()), 60 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    setSummaryPagination((prev) => ({ ...prev, current: 1 }));
  }, [summarySearch, summaryEmpTypeFilter, summaryDivFilter]);

  const receiverGroups = useMemo(() => buildReceiverGroups(transactions), [transactions]);
  const availableTypes = useMemo(() => [...new Set(transactions.map((transaction) => transaction.type).filter(Boolean))].sort(), [transactions]);
  const availableStatuses = useMemo(() => [...new Set(transactions.map((transaction) => transaction.status).filter(Boolean))].sort(), [transactions]);
  const availableFiles = useMemo(() => [...new Set(transactions.map((transaction) => transaction.sourceFile).filter(Boolean))].sort(), [transactions]);

  const filteredGroups = useMemo(() => receiverGroups.filter((group) => {
    const query = normalizeName(search);
    if (query) {
      const haystack = normalizeName([
        group.receiverName,
        group.receiverEmployee?.embId,
        ...group.senders,
        ...group.transactions.flatMap((transaction) => [transaction.transactionNo, transaction.subject, transaction.companyName])
      ].filter(Boolean).join(' '));
      if (!haystack.includes(query)) return false;
    }
    if (typeFilter.length && !group.transactions.some((transaction) => typeFilter.includes(transaction.type))) return false;
    if (statusFilter.length && !group.transactions.some((transaction) => statusFilter.includes(transaction.status))) return false;
    if (fileFilter.length && !group.transactions.some((transaction) => fileFilter.includes(transaction.sourceFile))) return false;
    if (matchFilter === 'matched' && !group.receiverEmployee) return false;
    if (matchFilter === 'unmatched' && group.receiverEmployee) return false;
    return true;
  }), [fileFilter, matchFilter, receiverGroups, search, statusFilter, typeFilter]);

  const stats = useMemo(() => ({
    receivers: receiverGroups.length,
    threads: receiverGroups.reduce((total, group) => total + group.threads.length, 0),
    rows: transactions.length,
    matchedReceivers: receiverGroups.filter((group) => group.receiverEmployee).length
  }), [receiverGroups, transactions.length]);

  const summaryData = useMemo(() => {
    // Build sets for resigned lookup from live personnel data (most up-to-date)
    const resignedEmbIds = new Set(
      personnelRows.filter((p) => normalizeName(p.status) === 'resigned' && p.embId).map((p) => p.embId)
    );
    const resignedNames = new Set(
      personnelRows.filter((p) => normalizeName(p.status) === 'resigned').map((p) => normalizeName(p.name))
    );
    const isResignedGroup = (group) => {
      const embId = group.receiverEmployee?.embId;
      const name = normalizeName(group.receiverEmployee?.name || group.receiverName);
      return (embId && resignedEmbIds.has(embId)) || resignedNames.has(name);
    };

    return receiverGroups
      .filter((group) => !isResignedGroup(group))
      .map((group) => {
        const pendingCount = group.transactions.length;
        const avgDays = summaryNow ? computeAvgDaysActedUpon(group, avgDaysFormula, summaryNow) : null;
        return {
          key: group.key,
          name: group.receiverEmployee?.name || group.receiverName,
          employeeType: group.receiverEmployee?.employeeType || null,
          division: group.receiverEmployee?.division || null,
          section: group.receiverEmployee?.section || null,
          pendingCount,
          avgDays,
          matched: Boolean(group.receiverEmployee),
        };
      });
  }, [avgDaysFormula, personnelRows, receiverGroups, summaryNow]);

  const summaryEmpTypes = useMemo(() => [...new Set(summaryData.map((r) => r.employeeType).filter(Boolean))].sort(), [summaryData]);
  const summaryDivisions = useMemo(() => [...new Set(summaryData.map((r) => r.division).filter(Boolean))].sort(), [summaryData]);

  const filteredSummaryData = useMemo(() => {
    const q = normalizeName(summarySearch);
    return summaryData.filter((row) => {
      if (q && !normalizeName(row.name).includes(q)) return false;
      if (summaryEmpTypeFilter.length && !summaryEmpTypeFilter.includes(row.employeeType)) return false;
      if (summaryDivFilter.length && !summaryDivFilter.includes(row.division)) return false;
      return true;
    }).sort((left, right) => (right.avgDays ?? -1) - (left.avgDays ?? -1));
  }, [summaryData, summarySearch, summaryEmpTypeFilter, summaryDivFilter]);

  // Resigned employees enriched with their transaction summary data + receiver group
  const resignedWithSummary = useMemo(() => {
    const byName = {};
    summaryData.forEach((row) => { byName[normalizeName(row.name)] = row; });
    const groupByEmbId = {};
    const groupByName = {};
    receiverGroups.forEach((group) => {
      if (group.receiverEmployee?.embId) groupByEmbId[group.receiverEmployee.embId] = group;
      groupByName[normalizeName(group.receiverName)] = group;
    });
    return personnelRows
      .filter((p) => normalizeName(p.status) === 'resigned')
      .map((p) => {
        const sumRow = byName[normalizeName(p.name)] || null;
        const group = groupByEmbId[p.embId] || groupByName[normalizeName(p.name)] || null;
        return { ...p, _summary: sumRow, _group: group };
      });
  }, [summaryData, personnelRows, receiverGroups]);

  const txExtraColumns = useMemo(() => [
    {
      title: 'Pending IIS',
      key: '_tx_pending',
      width: 110,
      align: 'center',
      sorter: (a, b) => ((a._summary?.pendingCount ?? -1) - (b._summary?.pendingCount ?? -1)),
      render: (_, rec) => {
        if (!rec._summary) return <Text type="secondary" style={{ fontSize: 11 }}>No data</Text>;
        const count = rec._summary.pendingCount;
        return (
          <Badge
            count={count}
            showZero
            style={{ backgroundColor: count === 0 ? '#8c8c8c' : count <= 3 ? '#52c41a' : count <= 10 ? '#fa8c16' : '#ff4d4f' }}
          />
        );
      },
    },
    {
      title: 'Avg. Days (Last Acted)',
      key: '_tx_avgDays',
      width: 160,
      sorter: (a, b) => ((a._summary?.avgDays ?? -1) - (b._summary?.avgDays ?? -1)),
      render: (_, rec) => {
        const days = rec._summary?.avgDays ?? null;
        if (days === null) return <Text type="secondary" style={{ fontSize: 11 }}>—</Text>;
        const color = days <= 7 ? 'success' : days <= 30 ? 'warning' : 'error';
        return <Tag color={color} style={{ fontSize: 11, fontWeight: 600 }}>{days}d</Tag>;
      },
    },
    canViewThreads && {
      title: 'Transactions',
      key: '_tx_view',
      width: 110,
      align: 'center',
      fixed: 'right',
      render: (_, rec) => {
        if (!rec._group) return <Text type="secondary" style={{ fontSize: 11 }}>No records</Text>;
        return (
          <Tooltip title={`View ${rec._group.transactions.length} transaction${rec._group.transactions.length === 1 ? '' : 's'}`}>
            <Button
              size="small"
              icon={<EyeOutlined />}
              onClick={() => setSelectedGroup(rec._group)}
            >
              {rec._group.transactions.length}
            </Button>
          </Tooltip>
        );
      },
    },
  ].filter(Boolean), [canViewThreads, setSelectedGroup]);

  const resetFilters = () => {
    setStatusFilter([]);
    setFileFilter([]);
    setMatchFilter('all');
  };

  const openExportModal = () => {
    setExportOptions({
      mode: 'summary',
      search,
      typeFilter,
      statusFilter,
      fileFilter,
      matchFilter
    });
    setExportOpen(true);
  };

  const getExportRecords = (group, options) => {
    if (options.matchFilter === 'matched' && !group.receiverEmployee) return [];
    if (options.matchFilter === 'unmatched' && group.receiverEmployee) return [];

    const query = normalizeName(options.search);
    return group.transactions.filter((record) => {
      if (query) {
        const haystack = normalizeName([
          group.receiverName,
          group.receiverEmployee?.embId,
          record.transactionNo,
          record.senderEmployee?.name || record.senderName,
          record.subject,
          record.companyName,
          record.actionTaken,
          record.remarks,
          record.sourceFile
        ].filter(Boolean).join(' '));
        if (!haystack.includes(query)) return false;
      }
      if (options.typeFilter.length && !options.typeFilter.includes(record.type)) return false;
      if (options.statusFilter.length && !options.statusFilter.includes(record.status)) return false;
      if (options.fileFilter.length && !options.fileFilter.includes(record.sourceFile)) return false;
      return true;
    });
  };

  const handleExportCsv = () => {
    const groups = receiverGroups
      .map((group) => ({ group, records: getExportRecords(group, exportOptions) }))
      .filter(({ records }) => records.length > 0);

    const rows = exportOptions.mode === 'rows'
      ? groups.flatMap(({ group, records }) => records.map((record) => ({
        receiver: group.receiverName,
        receiverEmbId: group.receiverEmployee?.embId || '',
        receiverDivision: group.receiverEmployee?.division || '',
        transactionNo: record.transactionNo || '',
        sender: record.senderEmployee?.name || record.senderName || '',
        senderEmbId: record.senderEmployee?.embId || '',
        type: record.type || '',
        status: record.status || '',
        subject: record.subject || '',
        companyName: record.companyName || '',
        actionTaken: record.actionTaken || '',
        remarks: record.remarks || '',
        dateStarted: formatDateTime(record.dateStarted),
        dateLastActed: formatDateTime(record.dateLastActed),
        sourceFile: record.sourceFile || ''
      })))
      : groups.map(({ group, records }) => {
        const latest = sortTransactions(records)[0];
        const senders = [...new Set(records.map((record) => record.senderEmployee?.name || record.senderName).filter(Boolean))];
        const statuses = [...new Set(records.map((record) => record.status).filter(Boolean))];
        const sourceFiles = [...new Set(records.map((record) => record.sourceFile).filter(Boolean))];
        const threadCount = new Set(records.map((record) => record.transactionKey || record.transactionNo || record.id).filter(Boolean)).size || records.length;
        return {
          receiver: group.receiverName,
          receiverEmbId: group.receiverEmployee?.embId || '',
          receiverDivision: group.receiverEmployee?.division || '',
          receiverMatch: group.receiverEmployee ? 'Matched' : 'Unmatched',
          threads: threadCount,
          transactionRows: records.length,
          senders: senders.join('; '),
          statuses: statuses.join('; '),
          latestActed: formatDateTime(latest?.dateLastActed || latest?.dateStarted),
          sourceFiles: sourceFiles.join('; ')
        };
      });

    if (rows.length === 0) {
      messageApi.warning('No transactions match the selected export filters.');
      return;
    }

    downloadCsv(rows, `iis-transactions-${new Date().toISOString().replace(/[:.]/g, '-')}.csv`);
    messageApi.success(`Exported ${rows.length} CSV row${rows.length === 1 ? '' : 's'}.`);
    setExportOpen(false);
  };

  const senderAvatars = (senders) => (
    <Avatar.Group max={{ count: 3 }} size="small">
      {senders.map((sender) => (
        <Tooltip title={sender} key={sender}>
          <Avatar style={{ background: colorFromName(sender) }}>{initials(sender)}</Avatar>
        </Tooltip>
      ))}
    </Avatar.Group>
  );

  const columns = [
    {
      title: 'Receiver',
      dataIndex: 'receiverName',
      key: 'receiverName',
      sorter: (left, right) => left.receiverName.localeCompare(right.receiverName),
      render: (_, group) => (
        <Space>
          <Avatar icon={!group.receiverName ? <UserOutlined /> : undefined}>{group.receiverName ? initials(group.receiverName) : null}</Avatar>
          <div>
            <Text strong>{group.receiverName}</Text>
            <div>
              {group.receiverEmployee ? (
                <Text type="secondary" style={{ fontSize: 11 }}>{group.receiverEmployee.embId || 'Matched employee'} - {group.receiverEmployee.division || 'No division'}</Text>
              ) : (
                <Text type="secondary" style={{ fontSize: 11 }}>No employee match yet</Text>
              )}
            </div>
          </div>
        </Space>
      )
    },
    {
      title: 'Threads',
      dataIndex: 'threads',
      key: 'threads',
      width: 110,
      sorter: (left, right) => left.threads.length - right.threads.length,
      render: (threads) => <Badge color="#1677ff" text={`${threads.length} thread${threads.length === 1 ? '' : 's'}`} />
    },
    {
      title: 'Rows',
      dataIndex: 'transactions',
      key: 'transactions',
      width: 100,
      sorter: (left, right) => left.transactions.length - right.transactions.length,
      render: (rows) => <Text strong>{rows.length}</Text>
    },
    {
      title: 'Sender',
      dataIndex: 'senders',
      key: 'senders',
      responsive: ['md'],
      render: (senders) => (
        <Space size={8} className="transaction-senders-cell">
          {senderAvatars(senders)}
          <Text type="secondary" className="transaction-sender-count">{senders.length} sender{senders.length === 1 ? '' : 's'}</Text>
        </Space>
      )
    },
    {
      title: 'Status',
      dataIndex: 'statuses',
      key: 'statuses',
      width: 150,
      render: (statuses) => <Space size={4} wrap>{statuses.slice(0, 2).map((status) => <Tag key={status} color={statusColor(status)}>{status}</Tag>)}</Space>
    },
    {
      title: 'Latest Acted',
      dataIndex: 'latest',
      key: 'latest',
      width: 170,
      sorter: (left, right) => (parseDateTime(left.latest?.dateLastActed) || 0) - (parseDateTime(right.latest?.dateLastActed) || 0),
      render: (latest) => <Text style={{ fontSize: 10 }}>{formatDateTime(latest?.dateLastActed || latest?.dateStarted)}</Text>
    },
    {
      title: 'Action',
      key: 'action',
      fixed: 'right',
      width: 72,
      render: (_, group) => (
        <Tooltip title="View conversation threads">
          <Button size="small" shape="circle" icon={<EyeOutlined />} disabled={!canViewThreads} onClick={() => setSelectedGroup(group)} aria-label="View conversation threads" />
        </Tooltip>
      )
    }
  ];

  const avgDaysTag = (days) => {
    if (days === null) return <Text type="secondary" style={{ fontSize: 11 }}>—</Text>;
    const color = days <= 7 ? 'success' : days <= 30 ? 'warning' : 'error';
    return <Tag color={color} style={{ fontSize: 11, fontWeight: 600 }}>{days}d</Tag>;
  };

  const summaryColumns = [
    {
      title: 'Personnel',
      dataIndex: 'name',
      key: 'name',
      sorter: (a, b) => a.name.localeCompare(b.name),
      render: (name, row) => (
        <Space size={8}>
          <Avatar size="small" style={{ background: colorFromName(name), fontSize: 10, flexShrink: 0 }}>{initials(name)}</Avatar>
          <div style={{ minWidth: 0 }}>
            <Text strong style={{ fontSize: 12, display: 'block', lineHeight: 1.3 }}>{name}</Text>
            {!row.matched && <Tag color="orange" style={{ fontSize: 10, margin: 0 }}>Unmatched</Tag>}
          </div>
        </Space>
      )
    },
    {
      title: 'Emp. Type',
      dataIndex: 'employeeType',
      key: 'employeeType',
      width: 100,
      filters: summaryEmpTypes.map((t) => ({ text: t, value: t })),
      onFilter: (val, row) => row.employeeType === val,
      render: (v) => v ? <Tag color={v === 'COS' ? 'orange' : 'blue'} style={{ fontSize: 10 }}>{v}</Tag> : <Text type="secondary" style={{ fontSize: 11 }}>—</Text>
    },
    {
      title: 'Division',
      dataIndex: 'division',
      key: 'division',
      filters: summaryDivisions.map((d) => ({ text: d, value: d })),
      onFilter: (val, row) => row.division === val,
      render: (v) => <Text style={{ fontSize: 11 }}>{v || '—'}</Text>
    },
    {
      title: 'Section',
      dataIndex: 'section',
      key: 'section',
      responsive: ['lg'],
      render: (v) => <Text style={{ fontSize: 11 }}>{v || '—'}</Text>
    },
    {
      title: 'Pending IIS',
      dataIndex: 'pendingCount',
      key: 'pendingCount',
      width: 100,
      sorter: (a, b) => a.pendingCount - b.pendingCount,
      render: (v) => {
        return <Badge count={v} color={v === 0 ? '#8c8c8c' : undefined} showZero style={{ backgroundColor: v <= 3 ? '#52c41a' : v <= 10 ? '#fa8c16' : '#ff4d4f' }} />;
      }
    },
    {
      title: 'Avg. Days (Last Acted)',
      dataIndex: 'avgDays',
      key: 'avgDays',
      width: 155,
      sorter: (a, b) => (a.avgDays ?? -1) - (b.avgDays ?? -1),
      defaultSortOrder: 'descend',
      render: (v) => avgDaysTag(v)
    }
  ];

  const transactionsTabContent = (
    <>
      <Card size="small" className="transaction-filter-card" style={{ marginBottom: 12 }}>
        <Space wrap align="center">
          <Input
            prefix={<SearchOutlined />}
            placeholder="Search receiver, sender, IIS no., company, subject"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            allowClear
            style={{ width: 340 }}
          />
          <Select
            mode="multiple"
            allowClear
            placeholder="Type"
            prefix={<FilterOutlined />}
            value={typeFilter}
            onChange={setTypeFilter}
            style={{ minWidth: 180 }}
            options={availableTypes.map((type) => ({ value: type, label: type }))}
          />
          <Select
            mode="multiple"
            allowClear
            placeholder="Status"
            value={statusFilter}
            onChange={setStatusFilter}
            style={{ minWidth: 160 }}
            options={availableStatuses.map((status) => ({ value: status, label: status }))}
          />
          <Select
            mode="multiple"
            allowClear
            placeholder="Source File"
            value={fileFilter}
            onChange={setFileFilter}
            style={{ minWidth: 190 }}
            options={availableFiles.map((fileName) => ({ value: fileName, label: fileName }))}
          />
          <Segmented
            value={matchFilter}
            onChange={setMatchFilter}
            options={[
              { label: 'All', value: 'all' },
              { label: 'Matched', value: 'matched', icon: <UserSwitchOutlined /> },
              { label: 'Unmatched', value: 'unmatched', icon: <UserOutlined /> }
            ]}
          />
          <Button icon={<ReloadOutlined />} onClick={resetFilters}>Reset Filters</Button>
        </Space>
      </Card>

      <Card className="transaction-table-card">
        {loading ? (
          <Skeleton active paragraph={{ rows: 8 }} />
        ) : transactions.length === 0 ? (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No IIS transactions uploaded yet" />
        ) : (
          <Table
            className="iis-transactions-table"
            dataSource={filteredGroups}
            columns={columns}
            rowKey="key"
            size="small"
            scroll={{ x: 820 }}
            pagination={{
              current: txPagination.current,
              pageSize: txPagination.pageSize,
              showSizeChanger: true,
              pageSizeOptions: [10, 20, 50],
              showTotal: (total) => `${total} receiver${total === 1 ? '' : 's'}`,
              onChange: (current, pageSize) => setTxPagination({ current, pageSize })
            }}
            components={{
              body: {
                row: ({ children, ...props }) => (
                  <motion.tr {...props} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.18 }}>
                    {children}
                  </motion.tr>
                )
              }
            }}
          />
        )}
      </Card>
    </>
  );

  const summaryTabContent = (
    <Card className="transaction-table-card">
      <div className="summary-filter-bar">
        <Input
          prefix={<SearchOutlined />}
          placeholder="Search personnel name"
          value={summarySearch}
          onChange={(e) => setSummarySearch(e.target.value)}
          allowClear
          style={{ width: 280 }}
          size="small"
        />
        <Select
          mode="multiple"
          allowClear
          placeholder="Employee Type"
          value={summaryEmpTypeFilter}
          onChange={setSummaryEmpTypeFilter}
          style={{ minWidth: 160 }}
          size="small"
          options={summaryEmpTypes.map((t) => ({ value: t, label: t }))}
        />
        <Select
          mode="multiple"
          allowClear
          placeholder="Division"
          value={summaryDivFilter}
          onChange={setSummaryDivFilter}
          style={{ minWidth: 200 }}
          size="small"
          options={summaryDivisions.map((d) => ({ value: d, label: d }))}
        />
        <Button
          size="small"
          icon={<ReloadOutlined />}
          onClick={() => { setSummarySearch(''); setSummaryEmpTypeFilter([]); setSummaryDivFilter([]); }}
        >
          Reset
        </Button>
        <Button
          size="small"
          icon={<DownloadOutlined />}
          disabled={filteredSummaryData.length === 0}
          onClick={() => downloadCsv(
            filteredSummaryData.map((row) => ({
              Name: row.name,
              'Emp. Type': row.employeeType || '',
              Division: row.division || '',
              Section: row.section || '',
              'Pending IIS': row.pendingCount,
              'Avg. Days (Last Acted)': row.avgDays ?? '',
            })),
            'personnel-summary.csv'
          )}
        >
          Export CSV
        </Button>
      </div>
      <Table
        className="iis-transactions-table summary-table"
        dataSource={filteredSummaryData}
        columns={summaryColumns}
        rowKey="key"
        size="small"
        scroll={{ x: 860 }}
        loading={loading}
        pagination={{
          current: summaryPagination.current,
          pageSize: summaryPagination.pageSize,
          showSizeChanger: true,
          size: 'small',
          pageSizeOptions: ['15', '30', '50', '100'],
          showTotal: (total) => `${total} personnel`,
          onChange: (current, pageSize) => setSummaryPagination({ current, pageSize })
        }}
        locale={{ emptyText: 'No personnel data available yet.' }}
      />
    </Card>
  );

  const pageTabItems = [
    { key: 'transactions', label: 'Receiver Transactions', children: transactionsTabContent },
    { key: 'summary', label: 'Personnel Summary', children: summaryTabContent },
    {
      key: 'resigned-employees',
      label: 'Resigned Employees',
      children: <ResignedEmployeesTable rows={resignedWithSummary} loading={loading && !personnelRows.length} extraColumns={txExtraColumns} />
    }
  ];

  return (
    <motion.div className="page-container iis-transactions-page" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }}>
      {contextHolder}
      <div className="page-header">
        <div>
          <Title level={4} style={{ margin: 0, fontSize: 16 }}>IIS Pending Transactions</Title>
          <Text type="secondary" style={{ fontSize: 12 }}>Receiver-focused transaction threads from uploaded IIS Excel extracts</Text>
        </div>
        <Space wrap>
          <Button icon={<ReloadOutlined />} onClick={() => { _txCache = null; loadData(); }} loading={loading}>Reload</Button>
          {activeTab === 'transactions' && (
            <Button icon={<DownloadOutlined />} disabled={transactions.length === 0} onClick={openExportModal}>Export CSV</Button>
          )}
        </Space>
      </div>

      <Row gutter={[12, 12]} style={{ marginBottom: 12 }}>
        {[
          { title: 'Receivers', value: stats.receivers, icon: <TeamOutlined />, color: '#1677ff' },
          { title: 'Conversation Threads', value: stats.threads, icon: <MessageOutlined />, color: '#0891b2' },
          { title: 'Transaction Rows', value: stats.rows, icon: <FileExcelOutlined />, color: '#10b981' },
          { title: 'Matched Receivers', value: stats.matchedReceivers, icon: <UserSwitchOutlined />, color: '#7c3aed' }
        ].map((stat, index) => (
          <Col xs={12} lg={6} key={stat.title}>
            <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: index * 0.05 }}>
              <Card size="small" className="transaction-stat-card">
                {loading && !transactions.length
                  ? <Skeleton active paragraph={false} />
                  : <Statistic title={stat.title} value={stat.value} prefix={<span style={{ color: stat.color }}>{stat.icon}</span>} />}
              </Card>
            </motion.div>
          </Col>
        ))}
      </Row>

      <Tabs
        activeKey={activeTab}
        onChange={setActiveTab}
        items={pageTabItems}
        className="iis-transactions-tabs"
      />
      <Modal
        title="Export IIS Transactions"
        open={exportOpen}
        onCancel={() => setExportOpen(false)}
        onOk={handleExportCsv}
        okText="Export CSV"
        okButtonProps={{ icon: <DownloadOutlined /> }}
        width={800}
        destroyOnClose
      >
        <Flex vertical gap={12} className="transaction-export-modal">
          <Input
            prefix={<SearchOutlined />}
            placeholder="Search receiver, sender, IIS no., company, subject"
            value={exportOptions.search}
            onChange={(event) => setExportOptions((prev) => ({ ...prev, search: event.target.value }))}
            allowClear
          />
          <Row gutter={[10, 10]}>
            <Col xs={24} md={12}>
              <Select
                mode="multiple"
                allowClear
                placeholder="Type"
                value={exportOptions.typeFilter}
                onChange={(value) => setExportOptions((prev) => ({ ...prev, typeFilter: value }))}
                style={{ width: '100%' }}
                options={availableTypes.map((type) => ({ value: type, label: type }))}
              />
            </Col>
            <Col xs={24} md={12}>
              <Select
                mode="multiple"
                allowClear
                placeholder="Status"
                value={exportOptions.statusFilter}
                onChange={(value) => setExportOptions((prev) => ({ ...prev, statusFilter: value }))}
                style={{ width: '100%' }}
                options={availableStatuses.map((status) => ({ value: status, label: status }))}
              />
            </Col>
            <Col xs={24} md={12}>
              <Select
                mode="multiple"
                allowClear
                placeholder="Source File"
                value={exportOptions.fileFilter}
                onChange={(value) => setExportOptions((prev) => ({ ...prev, fileFilter: value }))}
                style={{ width: '100%' }}
                options={availableFiles.map((fileName) => ({ value: fileName, label: fileName }))}
              />
            </Col>
            <Col xs={24} md={12}>
              <Segmented
                block
                value={exportOptions.matchFilter}
                onChange={(value) => setExportOptions((prev) => ({ ...prev, matchFilter: value }))}
                options={[
                  { label: 'All', value: 'all' },
                  { label: 'Matched', value: 'matched' },
                  { label: 'Unmatched', value: 'unmatched' }
                ]}
              />
            </Col>
          </Row>
          <Segmented
            value={exportOptions.mode}
            onChange={(value) => setExportOptions((prev) => ({ ...prev, mode: value }))}
            options={[
              { label: 'Receiver Summary', value: 'summary' },
              { label: 'Transaction Rows', value: 'rows' }
            ]}
          />
        </Flex>
      </Modal>

      <AnimatePresence>
        {selectedGroup && (
          <ReceiverThreadModal group={selectedGroup} open={Boolean(selectedGroup)} onClose={() => setSelectedGroup(null)} />
        )}
      </AnimatePresence>
    </motion.div>
  );
}