import {
  DeleteOutlined,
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
  Descriptions,
  Empty,
  Flex,
  Input,
  Modal,
  Popconfirm,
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
import { getApiMessage, personnelApi, transactionApi } from '../services/api.js';
import { canDelete, hasAccess } from '../utils/accessPolicy.js';
import {
  attachEmployeeMatches,
  buildReceiverGroups,
  formatDateTime,
  initials,
  normalizeName,
  parseDateTime,
  sortTransactions,
  statusColor,
  typeColor
} from '../utils/iisTransactions.js';

const { Text, Title } = Typography;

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

  const senderCell = (record) => (
    <Space size={6}>
      <Avatar size="small" icon={!record.senderName ? <UserOutlined /> : undefined}>{record.senderName ? initials(record.senderName) : null}</Avatar>
      <div className="transaction-name-cell">
        <Text strong>{record.senderEmployee?.name || record.senderName || 'Unknown Sender'}</Text>
        <Text type="secondary">{record.senderEmployee?.embId || (record.senderEmployee ? 'Matched' : 'Unmatched')}</Text>
      </div>
    </Space>
  );

  const threadColumns = [
    { title: 'IIS No.', dataIndex: ['latest', 'transactionNo'], width: 130, render: (_, thread) => <Text code>{thread.latest?.transactionNo || '-'}</Text> },
    { title: 'Sender', dataIndex: ['latest', 'senderName'], width: 230, render: (_, thread) => senderCell(thread.latest) },
    { title: 'Subject', dataIndex: ['latest', 'subject'], ellipsis: true, render: (_, thread) => <Text>{thread.latest?.subject || '-'}</Text> },
    { title: 'Rows', dataIndex: 'records', width: 70, render: (records) => <Text strong>{records.length}</Text> },
    { title: 'Type', dataIndex: ['latest', 'type'], width: 130, render: (_, thread) => thread.latest?.type ? <Tag color={typeColor(thread.latest.type)}>{thread.latest.type}</Tag> : '-' },
    { title: 'Latest', dataIndex: ['latest', 'dateLastActed'], width: 150, render: (_, thread) => formatDateTime(thread.latest?.dateLastActed || thread.latest?.dateStarted) }
  ];

  const recordColumns = [
    { title: 'IIS No.', dataIndex: 'transactionNo', width: 130, render: (value) => <Text code>{value || '-'}</Text> },
    { title: 'Sender', dataIndex: 'senderName', width: 230, render: (_, record) => senderCell(record) },
    { title: 'Action / Remarks', dataIndex: 'actionTaken', ellipsis: true, render: (_, record) => (
      <div className="transaction-modal-note">
        <Text>{record.actionTaken || '-'}</Text>
        {record.remarks && <Text type="secondary">{record.remarks}</Text>}
      </div>
    ) },
    { title: 'Status', dataIndex: 'status', width: 110, render: (value) => value ? <Tag color={statusColor(value)}>{value}</Tag> : '-' },
    { title: 'Last Acted', dataIndex: 'dateLastActed', width: 150, render: (value, record) => formatDateTime(value || record.dateStarted) }
  ];

  const tabItems = [
    {
      key: 'threads',
      label: 'Thread Panes',
      children: (
        <Table
          size="small"
          rowKey="key"
          dataSource={filteredThreadRows}
          columns={threadColumns}
          scroll={{ x: 860, y: 330 }}
          pagination={{ pageSize: 6, showSizeChanger: true }}
          expandable={{
            expandedRowRender: (thread) => (
              <Descriptions size="small" bordered column={1} className="transaction-modal-fields">
                <Descriptions.Item label="Subject">{thread.latest?.subject || '-'}</Descriptions.Item>
                <Descriptions.Item label="Company">{thread.latest?.companyName || '-'}</Descriptions.Item>
                <Descriptions.Item label="Action Taken">{thread.latest?.actionTaken || '-'}</Descriptions.Item>
                <Descriptions.Item label="Remarks">{thread.latest?.remarks || '-'}</Descriptions.Item>
              </Descriptions>
            )
          }}
        />
      )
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
      width={1040}
      destroyOnClose
      className="transaction-thread-modal"
      styles={{ body: { maxHeight: '72vh', overflowY: 'auto' } }}
    >
      <Flex vertical gap={10} style={{ width: '100%' }}>
        <Descriptions bordered size="small" column={{ xs: 1, md: 3 }} className="transaction-modal-fields">
          <Descriptions.Item label="Receiver">
            <Space>
              <Avatar size="small">{initials(group.receiverName)}</Avatar>
              <Text strong>{group.receiverName}</Text>
              {group.receiverEmployee ? <Tag color="green">Matched Employee</Tag> : <Tag color="orange">Unmatched</Tag>}
            </Space>
          </Descriptions.Item>
          <Descriptions.Item label="Latest Acted">{formatDateTime(latest?.dateLastActed || latest?.dateStarted)}</Descriptions.Item>
          <Descriptions.Item label="Threads">{group.threads.length}</Descriptions.Item>
          <Descriptions.Item label="Transaction Rows">{group.transactions.length}</Descriptions.Item>
          <Descriptions.Item label="Matched Senders">{matchedSenderCount} of {group.transactions.length}</Descriptions.Item>
          <Descriptions.Item label="Division">{group.receiverEmployee?.division || '-'}</Descriptions.Item>
        </Descriptions>

        <Card size="small" className="transaction-modal-filter-card">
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

        <Tabs size="small" items={tabItems} />
      </Flex>
    </Modal>
  );
}

export default function IISTransactionsPage() {
  const { user } = useAuth();
  const [messageApi, contextHolder] = message.useMessage();
  const [transactions, setTransactions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState([]);
  const [statusFilter, setStatusFilter] = useState([]);
  const [fileFilter, setFileFilter] = useState([]);
  const [matchFilter, setMatchFilter] = useState('all');
  const [selectedGroup, setSelectedGroup] = useState(null);

  const canViewThreads = hasAccess(user, 'iis_transactions_details');
  const canClear = canDelete(user, 'iis_transactions_upload');

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [personnelRes, transactionRes] = await Promise.all([
        personnelApi.getAll(),
        transactionApi.getAll()
      ]);
      const employees = personnelRes.data.data || [];
      const storedRows = transactionRes.data.data || [];
      const rows = Array.isArray(storedRows) ? storedRows.map((transaction) => attachEmployeeMatches(transaction, employees)) : [];
      setTransactions(sortTransactions(rows));
    } catch (error) {
      messageApi.error(getApiMessage(error, 'Failed to load IIS transaction data.'));
    } finally {
      setLoading(false);
    }
  }, [messageApi]);

  useEffect(() => { loadData(); }, [loadData]);

  useEffect(() => {
    window.addEventListener('embr3:iis-transactions-changed', loadData);
    return () => window.removeEventListener('embr3:iis-transactions-changed', loadData);
  }, [loadData]);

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

  const handleClear = async () => {
    await transactionApi.clear();
    setTransactions([]);
    messageApi.success('Stored IIS transactions cleared from MongoDB.');
  };

  const resetFilters = () => {
    setSearch('');
    setTypeFilter([]);
    setStatusFilter([]);
    setFileFilter([]);
    setMatchFilter('all');
  };

  const senderAvatars = (senders) => (
    <Avatar.Group max={{ count: 3 }} size="small">
      {senders.map((sender) => (
        <Tooltip title={sender} key={sender}>
          <Avatar>{initials(sender)}</Avatar>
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
      title: 'Senders',
      dataIndex: 'senders',
      key: 'senders',
      responsive: ['md'],
      render: (senders) => (
        <Space size={8}>
          {senderAvatars(senders)}
          <Text>{senders.slice(0, 2).join(', ')}{senders.length > 2 ? ` +${senders.length - 2}` : ''}</Text>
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
      title: 'Source File',
      dataIndex: 'sourceFiles',
      key: 'sourceFiles',
      responsive: ['lg'],
      render: (files) => <Text type="secondary">{files?.[0] || '-'}{files?.length > 1 ? ` +${files.length - 1}` : ''}</Text>
    },
    {
      title: 'Latest Acted',
      dataIndex: 'latest',
      key: 'latest',
      width: 170,
      sorter: (left, right) => (parseDateTime(left.latest?.dateLastActed) || 0) - (parseDateTime(right.latest?.dateLastActed) || 0),
      render: (latest) => <Text>{formatDateTime(latest?.dateLastActed || latest?.dateStarted)}</Text>
    },
    {
      title: 'Action',
      key: 'action',
      fixed: 'right',
      width: 92,
      render: (_, group) => (
        <Tooltip title="View conversation threads">
          <Button size="small" icon={<EyeOutlined />} disabled={!canViewThreads} onClick={() => setSelectedGroup(group)}>
            View
          </Button>
        </Tooltip>
      )
    }
  ];

  return (
    <motion.div className="page-container iis-transactions-page" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }}>
      {contextHolder}
      <div className="page-header">
        <div>
          <Title level={4} style={{ margin: 0, fontSize: 16 }}>IIS Transactions</Title>
          <Text type="secondary" style={{ fontSize: 12 }}>Receiver-focused transaction threads from uploaded IIS Excel extracts</Text>
        </div>
        <Space wrap>
          <Button icon={<ReloadOutlined />} onClick={loadData} loading={loading}>Reload</Button>
          {canClear && transactions.length > 0 && (
            <Popconfirm title="Clear uploaded transactions?" onConfirm={handleClear} okText="Clear" okType="danger">
              <Button danger icon={<DeleteOutlined />}>Clear Data</Button>
            </Popconfirm>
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
                <Statistic title={stat.title} value={stat.value} prefix={<span style={{ color: stat.color }}>{stat.icon}</span>} />
              </Card>
            </motion.div>
          </Col>
        ))}
      </Row>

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
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description="No IIS transactions uploaded yet"
          />
        ) : (
          <Table
            dataSource={filteredGroups}
            columns={columns}
            rowKey="key"
            size="middle"
            scroll={{ x: 940 }}
            pagination={{ pageSize: 12, showSizeChanger: true, showTotal: (total) => `${total} receiver${total === 1 ? '' : 's'}` }}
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

      <AnimatePresence>
        {selectedGroup && (
          <ReceiverThreadModal group={selectedGroup} open={Boolean(selectedGroup)} onClose={() => setSelectedGroup(null)} />
        )}
      </AnimatePresence>
    </motion.div>
  );
}