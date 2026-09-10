import {
  ApartmentOutlined,
  CheckCircleFilled,
  ClockCircleOutlined,
  DownloadOutlined,
  EyeOutlined,
  FileExcelOutlined,
  FilterOutlined,
  UploadOutlined,
  MessageOutlined,
  ReloadOutlined,
  SearchOutlined,
  TeamOutlined,
  UserOutlined,
  UserSwitchOutlined
} from '@ant-design/icons';
import {
  Alert,
  Avatar,
  Badge,
  Button,
  Card,
  Col,
  Collapse,
  DatePicker,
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
import dayjs from 'dayjs';
import { AnimatePresence, motion } from 'framer-motion';
import { useCallback, useEffect, useMemo, useState } from 'react';
import TransactionUploadModal from '../components/TransactionUploadModal.jsx';
import { useAuth } from '../context/useAuth.js';
import ResignedEmployeesTable from '../components/ResignedEmployeesTable.jsx';
import { getApiMessage, personnelApi, transactionApi } from '../services/api.js';
import { hasAccess } from '../utils/accessPolicy.js';
import {
  attachTransactionsEmployeeMatches,
  buildReceiverGroups,
  formatDateTime,
  formatDurationFromDays,
  initials,
  normalizeName,
  parseDateTime,
  sortTransactions,
  statusColor,
  typeColor
} from '../utils/iisTransactions.js';
import { secureSessionStorage } from '../utils/secureStorage.js';

const { Text, Title } = Typography;

// ── Module-level data cache (survives component re-mounts) ────────────────
let _txCache = null;
let _txGroupCache = null;
let _txPersonnelCache = null;
let _txRequest = null;
const TX_GROUP_CACHE_KEY = 'embr3.iisTransactions.receiverGroups.v5';

const loadSessionTxGroupCache = () => {
  if (_txGroupCache) return _txGroupCache;
  try {
    const stored = secureSessionStorage.getItemSync(TX_GROUP_CACHE_KEY);
    if (!stored) return null;
    _txGroupCache = stored;
    return _txGroupCache;
  } catch {
    return null;
  }
};

const saveSessionTxGroupCache = (groups) => {
  _txGroupCache = groups;
  try {
    secureSessionStorage.setItemSync(TX_GROUP_CACHE_KEY, groups);
  } catch {
    // Summary cache persistence is best-effort only.
  }
};

const AVATAR_COLORS = ['#1677ff', '#0891b2', '#10b981', '#f59e0b', '#e11d48', '#7c3aed', '#0f766e', '#db2777'];

const colorFromName = (name = '') => {
  const score = [...name].reduce((total, char) => total + char.charCodeAt(0), 0);
  return AVATAR_COLORS[score % AVATAR_COLORS.length];
};

const escapeCsv = (value) => `"${String(value ?? '').replace(/"/g, '""')}"`;

const buildIisTrackerUrl = (transactionNo) =>
  `https://iis.emb.gov.ph/embis/transactions/tracker?trn_no=${encodeURIComponent(String(transactionNo || '').trim())}`;

const IisNoLink = ({ value, style }) => {
  const transactionNo = String(value || '').trim();
  const textStyle = { fontSize: 12, fontWeight: 700, ...style };
  if (!transactionNo) return <Text code style={textStyle}>—</Text>;
  return (
    <Tooltip title="Open IIS tracker">
      <a href={buildIisTrackerUrl(transactionNo)} target="_blank" rel="noreferrer" style={{ ...textStyle, display: 'inline-block' }}>
        <Text code style={{ ...textStyle, color: 'inherit' }}>{transactionNo}</Text>
      </a>
    </Tooltip>
  );
};

const dateInputToTime = (value, endOfDay = false) => {
  const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return 0;
  const [, year, month, day] = match.map(Number);
  return new Date(year, month - 1, day, endOfDay ? 23 : 0, endOfDay ? 59 : 0, endOfDay ? 59 : 0, endOfDay ? 999 : 0).getTime();
};

const isWithinLastActedRange = (record, range = {}) => {
  const startTime = dateInputToTime(range.start);
  const endTime = dateInputToTime(range.end, true);
  if (!startTime && !endTime) return true;

  const actedTime = parseDateTime(record?.dateLastActed || record?.dateStarted);
  if (!actedTime) return false;
  if (startTime && actedTime < startTime) return false;
  if (endTime && actedTime > endTime) return false;
  return true;
};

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
  const [pagination, setPagination] = useState({ current: 1, pageSize: 8 });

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
                <IisNoLink value={thread.latest?.transactionNo} style={{ fontSize: 12 }} />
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
                  <IisNoLink value={record.transactionNo} style={{ fontSize: 12 }} />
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
        pageSizeOptions={['8', '16', '32', '50']}
        showTotal={(total, range) => `${range[0]}-${range[1]} of ${total} thread${total === 1 ? '' : 's'}`}
        onChange={(current, pageSize) => setPagination({ current, pageSize })}
      />
    </Flex>
  );
}

function ReceiverThreadModal({ group, open, onClose }) {
  const [modalSearch, setModalSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [modalType, setModalType] = useState([]);
  const [modalStatus, setModalStatus] = useState([]);
  const [recordsPage, setRecordsPage] = useState(1);
  const [recordsPageSize, setRecordsPageSize] = useState(10);

  // Debounce the free-text search so filtering does not run on every keystroke.
  useEffect(() => {
    const handle = setTimeout(() => setDebouncedSearch(modalSearch), 300);
    return () => clearTimeout(handle);
  }, [modalSearch]);

  // Reset to the first page whenever the active filters change.
  useEffect(() => {
    setRecordsPage(1);
  }, [debouncedSearch, modalType, modalStatus, group?.key]);

  if (!group) return null;
  const latest = group.latest;
  const matchedSenderCount = group.transactions.filter((transaction) => transaction.senderEmployee).length;
  const modalTypes = [...new Set(group.transactions.map((transaction) => transaction.type).filter(Boolean))].sort();
  const modalStatuses = [...new Set(group.transactions.map((transaction) => transaction.status).filter(Boolean))].sort();
  const filterRecord = (record) => {
    const query = normalizeName(debouncedSearch);
    if (query) {
      const haystack = normalizeName([
        record.transactionNo,
        record.senderEmployee?.name || record.senderName,
        record.subject,
        record.companyName,
        record.actionTaken,
        record.remarks,
        record.sourceFile,
        record.status,
        record.dateLastActed,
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
  const threadFilterKey = `${group.key}|${debouncedSearch}|${modalType.join(',')}|${modalStatus.join(',')}`;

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
    { title: 'IIS No.', dataIndex: 'transactionNo', width: 145, render: (value) => <IisNoLink value={value} style={{ fontSize: 13 }} /> },
    { title: 'Sender', dataIndex: 'senderName', width: 230, render: (_, record) => senderCell(record) },
    { title: 'Action / Remarks', dataIndex: 'actionTaken', render: (_, record) => (
      <div className="transaction-modal-note">
        <Text>{record.actionTaken || '-'}</Text>
        {record.remarks && <Text type="secondary">{record.remarks}</Text>}
      </div>
    ) },
    { title: 'Status', dataIndex: 'status', width: 110, render: (value) => value ? <Tag color={statusColor(value)}>{value}</Tag> : '-' },
    { title: 'Match', dataIndex: 'receiverMatchStatus', width: 92, align: 'center', render: (value, record) => {
      const status = value || (record.receiverEmployee ? 'matched' : 'unmatched');
      if (status === 'review') {
        return (
          <Tooltip title={`Low-confidence match${record.receiverMatchConfidence != null ? ` (${Math.round(record.receiverMatchConfidence * 100)}%)` : ''} — please verify.`}>
            <Tag color="gold" style={{ fontSize: 9, margin: 0 }}>Review</Tag>
          </Tooltip>
        );
      }
      if (status === 'unmatched') return <Tag color="orange" style={{ fontSize: 9, margin: 0 }}>Unmatched</Tag>;
      return <Tag color="green" style={{ fontSize: 9, margin: 0 }}>OK</Tag>;
    } },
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
          // Fills the modal instead of a fixed 360px, which left dead space on a
          // tall screen and cramped the list on a short one.
          scroll={{ x: 960, y: 'calc(100vh - 430px)' }}
          locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={debouncedSearch || modalType.length || modalStatus.length ? 'No messages match the current filters' : 'No messages for this receiver'} /> }}
          pagination={{
            current: recordsPage,
            pageSize: recordsPageSize,
            showSizeChanger: true,
            pageSizeOptions: ['10', '20', '50', '100'],
            size: 'small',
            showTotal: (total, range) => `${range[0]}-${range[1]} of ${total} message${total === 1 ? '' : 's'}`,
            onChange: (nextPage, nextSize) => { setRecordsPage(nextPage); setRecordsPageSize(nextSize); },
          }}
        />
      )
    }
  ];

  // `modal-content-scrolls` hands scrolling to the table inside. The body used to
  // scroll as well, so this modal showed two nested vertical scrollbars for one
  // list of messages — and dragging the outer one moved the header away from the
  // rows it labelled.
  return (
    <Modal
      title={null}
      open={open}
      onCancel={onClose}
      footer={<Button onClick={onClose}>Close</Button>}
      width="min(1500px, 96vw)"
      style={{ top: 18 }}
      destroyOnHidden
      className="transaction-thread-modal modal-content-scrolls"
      styles={{ body: { padding: '16px 24px' } }}
    >
      <Flex vertical gap={12} style={{ width: '100%', flex: 1, minHeight: 0 }}>
        {/* Analytics-style header: receiver identity + match status */}
        <div className="receiver-modal-header">
          <Space size={14} align="center">
            <Avatar size={52} style={{ background: colorFromName(group.receiverName), fontSize: 18, flexShrink: 0 }}>
              {initials(group.receiverName)}
            </Avatar>
            <div style={{ minWidth: 0 }}>
              <Text type="secondary" className="receiver-modal-eyebrow">Receiver Transactions</Text>
              <Title level={4} style={{ margin: 0, lineHeight: 1.2 }}>{group.receiverName}</Title>
              {group.receiverEmployee?.division && (
                <Text type="secondary" style={{ fontSize: 12 }}>
                  {[group.receiverEmployee.division, group.receiverEmployee.section].filter(Boolean).join(' · ')}
                </Text>
              )}
            </div>
          </Space>
          <Space size={6} wrap>
            <Tag color={group.receiverEmployee ? 'green' : 'orange'} icon={group.receiverEmployee ? <CheckCircleFilled /> : <UserSwitchOutlined />} style={{ margin: 0 }}>
              {group.receiverEmployee ? 'Matched Employee' : 'Unmatched'}
            </Tag>
            {group.needsReview && (
              <Tooltip title="Some transactions matched this receiver with low confidence. Verify they belong to this employee.">
                <Tag color="gold" icon={<UserSwitchOutlined />} style={{ margin: 0 }}>Needs Review</Tag>
              </Tooltip>
            )}
          </Space>
        </div>

        {/* Summary metric cards */}
        <Row gutter={[10, 10]} align="stretch" className="receiver-summary-row" style={{ flexShrink: 0 }}>
          <Col xs={12} sm={6}>
            <Card size="small">
              <Statistic title="Threads" value={group.threads.length} prefix={<ApartmentOutlined />} valueStyle={{ color: '#1677ff', fontSize: 22 }} />
            </Card>
          </Col>
          <Col xs={12} sm={6}>
            <Card size="small">
              <Statistic title="Total Rows" value={group.transactions.length} prefix={<TeamOutlined />} valueStyle={{ color: '#0891b2', fontSize: 22 }} />
            </Card>
          </Col>
          <Col xs={12} sm={6}>
            <Card size="small">
              <Statistic title="Matched Senders" value={matchedSenderCount} suffix={`/ ${group.transactions.length}`} valueStyle={{ color: '#10b981', fontSize: 22 }} />
            </Card>
          </Col>
          <Col xs={12} sm={6}>
            <Card size="small">
              <Statistic title="Latest Acted" value={formatDateTime(latest?.dateLastActed || latest?.dateStarted)} prefix={<ClockCircleOutlined />} valueStyle={{ color: '#64748b', fontSize: 14 }} />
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

        <div className="transaction-modal-tabs">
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
  const [receiverGroupRows, setReceiverGroupRows] = useState(() => loadSessionTxGroupCache() || []);
  const [personnelRows, setPersonnelRows] = useState(() => _txPersonnelCache || []);
  const [loading, setLoading] = useState(!loadSessionTxGroupCache());
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState([]);
  const [statusFilter, setStatusFilter] = useState([]);
  const [lastActedRange, setLastActedRange] = useState({ start: '', end: '' });
  const [matchFilter, setMatchFilter] = useState('all');
  const [selectedGroup, setSelectedGroup] = useState(null);
  const [loadingGroupKey, setLoadingGroupKey] = useState(null);
  const [matchGroup, setMatchGroup] = useState(null);
  const [matchEmployeeId, setMatchEmployeeId] = useState(undefined);
  const [matchOptionsLoading, setMatchOptionsLoading] = useState(false);
  const [matchingReceiver, setMatchingReceiver] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [exportOptions, setExportOptions] = useState({
    mode: 'summary',
    search: '',
    typeFilter: [],
    statusFilter: [],
    lastActedRange: { start: '', end: '' },
    matchFilter: 'all'
  });
  const [activeTab, setActiveTab] = useState('transactions');
  const [summarySearch, setSummarySearch] = useState('');
  const [summaryEmpTypeFilter, setSummaryEmpTypeFilter] = useState([]);
  const [summaryDivFilter, setSummaryDivFilter] = useState([]);
  const [summaryPagination, setSummaryPagination] = useState({ current: 1, pageSize: 15 });
  const [txPagination, setTxPagination] = useState({ current: 1, pageSize: 8 });

  const canViewThreads = hasAccess(user, 'iis_transactions_details');
  const canUploadTransactions = hasAccess(user, 'iis_transactions_upload', 'edit');
  const canMatchReceivers = canUploadTransactions;

  const loadData = useCallback(async (event) => {
    const isUploadEvent = event?.type === 'embr3:iis-transactions-changed';

    if (isUploadEvent) {
      _txCache = null;
      _txGroupCache = null;
      _txRequest = null;
    }

    if (!event && _txGroupCache) {
      setReceiverGroupRows(_txGroupCache);
      setTransactions(_txCache || []);
      setPersonnelRows(_txPersonnelCache || []);
      setLoading(false);
      if (!_txPersonnelCache?.length) {
        personnelApi.getAll()
          .then((personnelRes) => {
            const employees = personnelRes.data.data || [];
            _txPersonnelCache = employees;
            setPersonnelRows(employees);
          })
          .catch(() => {});
      }
      return;
    }

    setLoading(true);
    try {
      if (!_txRequest) {
        _txRequest = Promise.all([
          personnelApi.getAll(),
          transactionApi.getReceiverGroups()
        ]).finally(() => {
          _txRequest = null;
        });
      }
      const [personnelRes, groupRes] = await _txRequest;
      const employees = personnelRes.data.data || [];
      const groups = groupRes.data.data || [];
      setReceiverGroupRows(groups);
      setTransactions(_txCache || []);
      setPersonnelRows(employees);
      saveSessionTxGroupCache(groups);
      _txPersonnelCache = employees;
    } catch (error) {
      if (_txGroupCache) {
        setReceiverGroupRows(_txGroupCache);
        setTransactions(_txCache || []);
        messageApi.warning('Showing cached IIS transaction data while the server refresh is unavailable.');
      } else {
        if (receiverGroupRows.length) {
          messageApi.warning('Keeping current IIS transaction data while refresh is unavailable.');
        } else {
          messageApi.error(getApiMessage(error, 'Failed to load IIS transaction data.'));
        }
      }
    } finally {
      setLoading(false);
    }
  }, [messageApi, receiverGroupRows.length]);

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
    setSummaryPagination((prev) => ({ ...prev, current: 1 }));
  }, [summarySearch, summaryEmpTypeFilter, summaryDivFilter]);

  useEffect(() => {
    setTxPagination((prev) => ({ ...prev, current: 1 }));
  }, [lastActedRange, matchFilter, search, statusFilter, typeFilter]);

  const receiverGroups = useMemo(
    () => (receiverGroupRows.length ? receiverGroupRows : buildReceiverGroups(transactions)),
    [receiverGroupRows, transactions],
  );
  const availableTypes = useMemo(() => [...new Set(receiverGroups.flatMap((group) => group.types || []).filter(Boolean))].sort(), [receiverGroups]);
  const availableStatuses = useMemo(() => [...new Set(receiverGroups.flatMap((group) => group.statuses || []).filter(Boolean))].sort(), [receiverGroups]);

  const filteredGroups = useMemo(() => receiverGroups.filter((group) => {
    const query = normalizeName(search);
    if (query) {
      const haystack = normalizeName([
        group.receiverName,
        group.receiverEmployee?.embId,
        ...group.senders,
        ...(group.rawReceiverNames || []),
      ].filter(Boolean).join(' '));
      if (!haystack.includes(query)) return false;
    }
    if (typeFilter.length && !(group.types || []).some((type) => typeFilter.includes(type))) return false;
    if (statusFilter.length && !(group.statuses || []).some((status) => statusFilter.includes(status))) return false;
    if (!isWithinLastActedRange(group.latest, lastActedRange)) return false;
    if (matchFilter === 'matched' && !group.receiverEmployee) return false;
    if (matchFilter === 'unmatched' && group.receiverEmployee) return false;
    if (matchFilter === 'review' && !group.needsReview) return false;
    return true;
  }), [lastActedRange, matchFilter, receiverGroups, search, statusFilter, typeFilter]);

  const stats = useMemo(() => ({
    receivers: receiverGroups.length,
    threads: receiverGroups.reduce((total, group) => total + (group.threadCount ?? group.threads?.length ?? 0), 0),
    rows: receiverGroups.reduce((total, group) => total + (group.rowCount ?? group.transactions?.length ?? 0), 0),
    matchedReceivers: receiverGroups.filter((group) => group.receiverEmployee).length
  }), [receiverGroups]);

  const summaryData = useMemo(() => {
    return receiverGroups
      .map((group) => {
        const pendingCount = group.rowCount ?? group.transactions?.length ?? 0;
        const avgDays = group.avgDays ?? 0;
        return {
          key: group.key,
          name: group.receiverEmployee?.name || group.receiverName,
          employeeType: group.receiverEmployee?.employeeType || group.employeeType || null,
          division: group.receiverEmployee?.division || group.division || null,
          section: group.receiverEmployee?.section || group.section || null,
          pendingCount,
          avgDays,
          matched: Boolean(group.receiverEmployee),
        };
      });
  }, [receiverGroups]);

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

  const employeeOptions = useMemo(() => personnelRows
    .filter((employee) => employee?._id && employee?.name)
    .map((employee) => ({
      value: String(employee._id),
      label: `${employee.name}${employee.embId ? ` - ${employee.embId}` : ''}${employee.division ? ` - ${employee.division}` : ''}`,
      searchText: normalizeName([
        employee.name,
        employee.embId,
        employee.email,
        employee.division,
        employee.section,
      ].filter(Boolean).join(' ')),
      employee,
    }))
    .sort((left, right) => left.label.localeCompare(right.label)), [personnelRows]);

  const hydrateReceiverGroup = useCallback(async (group) => {
    if (group?.transactions?.length) return group;
    const receiverNames = (group?.rawReceiverNames?.length ? group.rawReceiverNames : [group?.receiverName]).filter(Boolean);
    const res = await transactionApi.getAll({ receiverNames: receiverNames.join(','), limit: 10000 });
    const rows = attachTransactionsEmployeeMatches(res.data.data || [], personnelRows);
    const detailGroups = buildReceiverGroups(sortTransactions(rows));
    const detail = detailGroups.find((item) => item.receiverEmployee?._id === group.receiverEmployee?._id)
      || detailGroups.find((item) => normalizeName(item.receiverName) === normalizeName(group.receiverName))
      || detailGroups[0];
    if (!detail) return { ...group, transactions: [], threads: [] };
    return {
      ...group,
      ...detail,
      rawReceiverNames: receiverNames,
      rowCount: detail.transactions.length,
      threadCount: detail.threads.length,
    };
  }, [personnelRows]);

  const openReceiverGroup = useCallback(async (group) => {
    if (!canViewThreads) return;
    setLoadingGroupKey(group.key);
    try {
      setSelectedGroup(await hydrateReceiverGroup(group));
    } catch (error) {
      messageApi.error(getApiMessage(error, 'Failed to load receiver transactions.'));
    } finally {
      setLoadingGroupKey(null);
    }
  }, [canViewThreads, hydrateReceiverGroup, messageApi]);

  const ensurePersonnelRows = useCallback(async () => {
    if (_txPersonnelCache?.length) {
      setPersonnelRows(_txPersonnelCache);
      return _txPersonnelCache;
    }
    setMatchOptionsLoading(true);
    try {
      const personnelRes = await personnelApi.getAll();
      const employees = personnelRes.data.data || [];
      _txPersonnelCache = employees;
      setPersonnelRows(employees);
      return employees;
    } catch (error) {
      messageApi.error(getApiMessage(error, 'Failed to load employees for receiver matching.'));
      return [];
    } finally {
      setMatchOptionsLoading(false);
    }
  }, [messageApi]);

  const openMatchModal = async (group) => {
    setMatchGroup(group);
    setMatchEmployeeId(undefined);
    if (!_txPersonnelCache?.length && !personnelRows.length) {
      await ensurePersonnelRows();
    }
  };

  const handleMatchReceiver = async () => {
    if (!matchGroup || !matchEmployeeId) return;
    const receiverNames = (matchGroup.rawReceiverNames?.length ? matchGroup.rawReceiverNames : [matchGroup.receiverName]).filter(Boolean);
    setMatchingReceiver(true);
    try {
      const res = await transactionApi.matchReceiver({ receiverNames, employeeId: matchEmployeeId });
      const selectedEmployee = employeeOptions.find((option) => option.value === matchEmployeeId)?.employee;
      if (selectedEmployee) {
        const matchedEmployee = {
          _id: selectedEmployee._id,
          embId: selectedEmployee.embId || '',
          name: selectedEmployee.name || '',
          employeeType: selectedEmployee.employeeType || '',
          division: selectedEmployee.division || '',
          section: selectedEmployee.section || '',
          status: selectedEmployee.status || '',
        };
        const nextGroups = receiverGroupRows.map((group) => (
          group.key === matchGroup.key
            ? {
              ...group,
              receiverName: matchedEmployee.name || group.receiverName,
              receiverEmployee: matchedEmployee,
              needsReview: false,
              matchStatus: 'matched',
            }
            : group
        ));
        setReceiverGroupRows(nextGroups);
        saveSessionTxGroupCache(nextGroups);
      }
      messageApi.success(`Matched ${res.data.matchedTotal || res.data.matched || 0} transaction row${(res.data.matchedTotal || res.data.matched) === 1 ? '' : 's'}.`);
      setMatchGroup(null);
      setMatchEmployeeId(undefined);
      _txCache = null;
      _txGroupCache = null;
      window.dispatchEvent(new CustomEvent('embr3:iis-transactions-changed', { detail: { rows: null } }));
    } catch (error) {
      messageApi.error(getApiMessage(error, 'Failed to match receiver.'));
    } finally {
      setMatchingReceiver(false);
    }
  };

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
        if (days === null || !Number.isFinite(Number(days))) return <Text type="secondary" style={{ fontSize: 11 }}>—</Text>;
        const numeric = Number(days);
        const color = numeric <= 7 ? 'success' : numeric <= 30 ? 'warning' : 'error';
        return (
          <Tooltip title={`${numeric.toFixed(2)} days`}>
            <Tag color={color} style={{ fontSize: 11, fontWeight: 600 }}>{formatDurationFromDays(numeric)}</Tag>
          </Tooltip>
        );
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
          <Tooltip title={`View ${rec._group.rowCount ?? rec._group.transactions?.length ?? 0} transaction${(rec._group.rowCount ?? rec._group.transactions?.length ?? 0) === 1 ? '' : 's'}`}>
            <Button
              size="small"
              icon={<EyeOutlined />}
              onClick={() => openReceiverGroup(rec._group)}
            >
              {rec._group.rowCount ?? rec._group.transactions?.length ?? 0}
            </Button>
          </Tooltip>
        );
      },
    },
  ].filter(Boolean), [canViewThreads, openReceiverGroup]);

  const resetFilters = () => {
    setSearch('');
    setTypeFilter([]);
    setStatusFilter([]);
    setLastActedRange({ start: '', end: '' });
    setMatchFilter('all');
  };

  const openExportModal = () => {
    setExportOptions({
      mode: 'summary',
      search,
      typeFilter,
      statusFilter,
      lastActedRange,
      matchFilter
    });
    setExportOpen(true);
  };

  const getExportRecords = (group, options) => {
    if (options.matchFilter === 'matched' && !group.receiverEmployee) return [];
    if (options.matchFilter === 'unmatched' && group.receiverEmployee) return [];

    const query = normalizeName(options.search);
    return (group.transactions || []).filter((record) => {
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
      if (!isWithinLastActedRange(record, options.lastActedRange)) return false;
      return true;
    });
  };

  const exportGroupMatches = (group, options) => {
    if (options.matchFilter === 'matched' && !group.receiverEmployee) return false;
    if (options.matchFilter === 'unmatched' && group.receiverEmployee) return false;
    const query = normalizeName(options.search);
    if (query) {
      const haystack = normalizeName([
        group.receiverName,
        group.receiverEmployee?.embId,
        ...(group.rawReceiverNames || []),
        ...(group.senders || []),
      ].filter(Boolean).join(' '));
      if (!haystack.includes(query)) return false;
    }
    if (options.typeFilter.length && !(group.types || []).some((type) => options.typeFilter.includes(type))) return false;
    if (options.statusFilter.length && !(group.statuses || []).some((status) => options.statusFilter.includes(status))) return false;
    if (!isWithinLastActedRange(group.latest, options.lastActedRange)) return false;
    return true;
  };

  const handleExportCsv = async () => {
    let exportGroups = receiverGroups;
    try {
      if (exportOptions.mode === 'rows') {
        const res = await transactionApi.getAll({ limit: 10000 });
        const rows = attachTransactionsEmployeeMatches(res.data.data || [], personnelRows);
        const sorted = sortTransactions(rows);
        _txCache = sorted;
        setTransactions(sorted);
        exportGroups = buildReceiverGroups(sorted);
      }
    } catch (error) {
      messageApi.error(getApiMessage(error, 'Failed to prepare transaction export.'));
      return;
    }

    const groups = exportOptions.mode === 'rows'
      ? exportGroups
        .map((group) => ({ group, records: getExportRecords(group, exportOptions) }))
        .filter(({ records }) => records.length > 0)
      : exportGroups.filter((group) => exportGroupMatches(group, exportOptions)).map((group) => ({ group, records: [] }));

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
      : groups.map(({ group }) => {
        const senders = group.senders || [];
        const statuses = group.statuses || [];
        const sourceFiles = group.sourceFiles || [];
        const threadCount = group.threadCount ?? group.threads?.length ?? 0;
        return {
          receiver: group.receiverName,
          receiverEmbId: group.receiverEmployee?.embId || '',
          receiverDivision: group.receiverEmployee?.division || '',
          receiverMatch: group.receiverEmployee ? 'Matched' : 'Unmatched',
          threads: threadCount,
          transactionRows: group.rowCount ?? group.transactions?.length ?? 0,
          senders: senders.join('; '),
          statuses: statuses.join('; '),
          latestActed: formatDateTime(group.latest?.dateLastActed || group.latest?.dateStarted),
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
            <Space size={6}>
              <Text strong>{group.receiverName}</Text>
              {group.needsReview && (
                <Tooltip title="One or more transactions have a low-confidence employee match. Verify the receiver is attached to the correct account.">
                  <Tag color="gold" icon={<UserSwitchOutlined />} style={{ fontSize: 9, margin: 0 }}>Review</Tag>
                </Tooltip>
              )}
            </Space>
            <div>
              {group.receiverEmployee ? (
                <Text type="secondary" style={{ fontSize: 11 }}>{group.receiverEmployee.embId || 'Matched employee'} - {group.receiverEmployee.division || 'No division'}</Text>
              ) : group.division || group.section ? (
                <Text type="secondary" style={{ fontSize: 11 }}>{[group.division, group.section].filter(Boolean).join(' - ')}</Text>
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
      sorter: (left, right) => (left.threadCount ?? left.threads?.length ?? 0) - (right.threadCount ?? right.threads?.length ?? 0),
      render: (_, group) => {
        const count = group.threadCount ?? group.threads?.length ?? 0;
        return <Badge color="#1677ff" text={`${count} thread${count === 1 ? '' : 's'}`} />;
      }
    },
    {
      title: 'Rows',
      dataIndex: 'transactions',
      key: 'transactions',
      width: 100,
      sorter: (left, right) => (left.rowCount ?? left.transactions?.length ?? 0) - (right.rowCount ?? right.transactions?.length ?? 0),
      render: (_, group) => <Text strong>{group.rowCount ?? group.transactions?.length ?? 0}</Text>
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
      width: 132,
      render: (_, group) => (
        <Space size={4}>
          {!group.receiverEmployee && canMatchReceivers && (
            <Tooltip title="Match this receiver to an HRPMS employee">
              <Button size="small" icon={<UserSwitchOutlined />} onClick={() => openMatchModal(group)}>
                Match
              </Button>
            </Tooltip>
          )}
          <Tooltip title="View conversation threads">
            <Button
              size="small"
              shape="circle"
              icon={<EyeOutlined />}
              disabled={!canViewThreads}
              loading={loadingGroupKey === group.key}
              onClick={() => openReceiverGroup(group)}
              aria-label="View conversation threads"
            />
          </Tooltip>
        </Space>
      )
    }
  ];

  const avgDaysTag = (days) => {
    if (days === null || days === undefined || !Number.isFinite(Number(days))) return <Text type="secondary" style={{ fontSize: 11 }}>—</Text>;
    const numeric = Number(days);
    const color = numeric <= 7 ? 'success' : numeric <= 30 ? 'warning' : 'error';
    return (
      <Tooltip title={`${numeric.toFixed(2)} days`}>
        <Tag color={color} style={{ fontSize: 11, fontWeight: 600 }}>{formatDurationFromDays(numeric)}</Tag>
      </Tooltip>
    );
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
        <div className="transaction-filter-grid">
          <Input
            className="transaction-filter-search"
            prefix={<SearchOutlined />}
            placeholder="Search receiver, sender, IIS no., company, subject"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            allowClear
          />
          <Select
            className="transaction-filter-control"
            mode="multiple"
            allowClear
            placeholder="Type"
            prefix={<FilterOutlined />}
            value={typeFilter}
            onChange={setTypeFilter}
            options={availableTypes.map((type) => ({ value: type, label: type }))}
          />
          <Select
            className="transaction-filter-control"
            mode="multiple"
            allowClear
            placeholder="Status"
            value={statusFilter}
            onChange={setStatusFilter}
            options={availableStatuses.map((status) => ({ value: status, label: status }))}
          />
          <DatePicker.RangePicker
            className="transaction-date-range-filter"
            placeholder={['Last Acted From', 'To']}
            value={[
              lastActedRange.start ? dayjs(lastActedRange.start) : null,
              lastActedRange.end ? dayjs(lastActedRange.end) : null,
            ]}
            onChange={(_, dateStrings) => {
              setLastActedRange({
                start: dateStrings[0] || '',
                end: dateStrings[1] || '',
              });
            }}
            allowClear
          />
          <Segmented
            className="transaction-match-filter"
            value={matchFilter}
            onChange={setMatchFilter}
            options={[
              { label: 'All', value: 'all' },
              { label: 'Matched', value: 'matched', icon: <UserSwitchOutlined /> },
              { label: 'Unmatched', value: 'unmatched', icon: <UserOutlined /> },
              { label: 'Review', value: 'review', icon: <UserSwitchOutlined /> }
            ]}
          />
          <Button className="transaction-filter-reset" icon={<ReloadOutlined />} onClick={resetFilters}>Reset</Button>
        </div>
      </Card>

      <Card className="transaction-table-card">
        {loading && receiverGroups.length === 0 ? (
          <Skeleton active paragraph={{ rows: 8 }} />
        ) : receiverGroups.length === 0 ? (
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
              pageSizeOptions: ['8', '16', '32', '50'],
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
        onChange={(nextPagination) =>
          setSummaryPagination({
            current: nextPagination.current || 1,
            pageSize: nextPagination.pageSize || summaryPagination.pageSize,
          })
        }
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
          <Button icon={<ReloadOutlined />} onClick={() => { _txCache = null; _txGroupCache = null; secureSessionStorage.removeItem(TX_GROUP_CACHE_KEY); loadData(); }} loading={loading}>Reload</Button>
          {canUploadTransactions && (
            <Button type="primary" icon={<UploadOutlined />} onClick={() => setUploadOpen(true)}>
              Upload IIS Data
            </Button>
          )}
          {activeTab === 'transactions' && (
            <Button icon={<DownloadOutlined />} disabled={receiverGroups.length === 0} onClick={openExportModal}>Export CSV</Button>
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
                {loading && !receiverGroups.length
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
        title="Match Receiver"
        open={Boolean(matchGroup)}
        onCancel={() => { setMatchGroup(null); setMatchEmployeeId(undefined); }}
        onOk={handleMatchReceiver}
        okText="Save Match"
        okButtonProps={{ disabled: !matchEmployeeId, loading: matchingReceiver, icon: <UserSwitchOutlined /> }}
        confirmLoading={matchingReceiver}
        destroyOnHidden
        width="min(560px, 95vw)"
        styles={{ body: { overflowX: 'hidden' } }}
      >
        <Flex vertical gap={12}>
          <Alert
            type="info"
            showIcon
            message={matchGroup?.receiverName || 'Unmatched receiver'}
            description={`This will update every iis-data row for ${matchGroup?.rawReceiverNames?.join(', ') || matchGroup?.receiverName || ''} to use the selected HRPMS employee profile.`}
          />
          <Select
            showSearch
            allowClear
            placeholder="Search & select an HRPMS employee (name, EMB ID, email)"
            value={matchEmployeeId}
            onChange={setMatchEmployeeId}
            options={employeeOptions}
            optionLabelProp="label"
            filterOption={(input, option) => (option?.searchText || '').includes(normalizeName(input))}
            optionRender={(option) => {
              const employee = option.data?.employee || {};
              return (
                <div className="match-receiver-option">
                  <Text strong style={{ fontSize: 12 }}>{employee.name}</Text>
                  <Text type="secondary" style={{ fontSize: 11 }}>
                    {[employee.embId, employee.division, employee.section].filter(Boolean).join(' · ') || 'HRPMS employee'}
                  </Text>
                </div>
              );
            }}
            loading={matchOptionsLoading}
            popupMatchSelectWidth={false}
            listHeight={320}
            virtual
            getPopupContainer={() => document.body}
            notFoundContent={matchOptionsLoading ? 'Loading employees...' : 'No HRPMS employees found'}
            style={{ width: '100%' }}
          />
        </Flex>
      </Modal>
      <Modal
        title="Export IIS Transactions"
        open={exportOpen}
        onCancel={() => setExportOpen(false)}
        onOk={handleExportCsv}
        okText="Export CSV"
        okButtonProps={{ icon: <DownloadOutlined /> }}
        width="min(800px, 95vw)"
        destroyOnHidden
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
              <DatePicker.RangePicker
                style={{ width: '100%' }}
                placeholder={['Last Acted From', 'To']}
                value={[
                  exportOptions.lastActedRange.start ? dayjs(exportOptions.lastActedRange.start) : null,
                  exportOptions.lastActedRange.end ? dayjs(exportOptions.lastActedRange.end) : null,
                ]}
                onChange={(_, dateStrings) => setExportOptions((prev) => ({
                  ...prev,
                  lastActedRange: { start: dateStrings[0] || '', end: dateStrings[1] || '' }
                }))}
                allowClear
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
      <TransactionUploadModal open={uploadOpen} onClose={() => setUploadOpen(false)} />
    </motion.div>
  );
}
