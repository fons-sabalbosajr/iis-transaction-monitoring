import { CheckCircleOutlined, DatabaseOutlined, FileExcelOutlined, InboxOutlined, LoadingOutlined, UploadOutlined, UserSwitchOutlined } from '@ant-design/icons';
import { Alert, Avatar, Button, Card, Checkbox, Col, Flex, Modal, Row, Select, Space, Table, Tabs, Tag, Tooltip, Typography, Upload, message } from 'antd';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { getApiMessage, monitoringApi, personnelApi, transactionApi } from '../services/api.js';
import { clearIisDataClientCaches } from '../utils/iisClientCache.js';
import { parseMonitoringSummaryWorkbook } from '../utils/iisMonitoringSummary.js';
import {
  attachEmployeeMatches,
  compactEmployee,
  formatDateTime,
  getWorkbookSheetNames,
  initials,
  parseTransactionWorkbook
} from '../utils/iisTransactions.js';

const { Text, Title } = Typography;

const AVATAR_COLORS = ['#1677ff', '#0891b2', '#10b981', '#f59e0b', '#e11d48', '#7c3aed', '#0f766e', '#db2777'];
const colorFromName = (name = '') => {
  const score = [...name].reduce((total, char) => total + char.charCodeAt(0), 0);
  return AVATAR_COLORS[score % AVATAR_COLORS.length];
};

const INITIAL_OPTIONS = {
  matchPersonnel: true,
  previewLimit: 50
};

const IMPORT_CHUNK_SIZE = 500;

export default function TransactionUploadModal({ open, onClose }) {
  const [messageApi, contextHolder] = message.useMessage();
  const [personnel, setPersonnel] = useState([]);
  const [loadingPersonnel, setLoadingPersonnel] = useState(false);
  const [selectedFile, setSelectedFile] = useState(null);
  const [fileBuffer, setFileBuffer] = useState(null);
  const [sheetNames, setSheetNames] = useState([]);
  const [selectedSheets, setSelectedSheets] = useState([]);
  const [options, setOptions] = useState(INITIAL_OPTIONS);
  const [previewRows, setPreviewRows] = useState([]);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [savedCount, setSavedCount] = useState(0);
  const [summary, setSummary] = useState(null);
  const [monitoringRows, setMonitoringRows] = useState([]);
  const [monitoringUploading, setMonitoringUploading] = useState(false);
  const [monitoringStats, setMonitoringStats] = useState(null);
  const [activeTab, setActiveTab] = useState('setup');

  const reset = useCallback(() => {
    setSelectedFile(null);
    setFileBuffer(null);
    setSheetNames([]);
    setSelectedSheets([]);
    setOptions(INITIAL_OPTIONS);
    setPreviewRows([]);
    setUploading(false);
    setProgress(0);
    setSavedCount(0);
    setSummary(null);
    setMonitoringRows([]);
    setMonitoringUploading(false);
    setMonitoringStats(null);
    setActiveTab('setup');
  }, []);

  useEffect(() => {
    if (!open) return;
    setLoadingPersonnel(true);
    personnelApi.getAll()
      .then((res) => setPersonnel(res.data.data || []))
      .catch((error) => messageApi.error(getApiMessage(error, 'Failed to load employee list for matching.')))
      .finally(() => setLoadingPersonnel(false));
  }, [messageApi, open]);

  const buildPreview = useCallback(async (buffer, fileName, sheets, shouldMatch) => {
    const parsed = await parseTransactionWorkbook(buffer, fileName, sheets);
    const rows = shouldMatch ? parsed.map((transaction) => attachEmployeeMatches(transaction, personnel)) : parsed;
    setPreviewRows(rows);
    setSummary({
      parsed: rows.length,
      matchedReceivers: rows.filter((row) => row.receiverEmployee).length,
      matchedSenders: rows.filter((row) => row.senderEmployee).length,
      invalidDates: rows.filter((row) => row.dateValid === false).length,
      needsReview: rows.filter((row) => row.receiverMatchStatus === 'review').length
    });
  }, [personnel]);

  const handleFile = async (file) => {
    try {
      const buffer = await file.arrayBuffer();
      const sheets = await getWorkbookSheetNames(buffer);
      setSelectedFile(file);
      setFileBuffer(buffer);
      setSheetNames(sheets);
      setSelectedSheets(sheets);
      await buildPreview(buffer, file.name, sheets, options.matchPersonnel);
      setActiveTab('preview');
    } catch (error) {
      messageApi.error(error?.message || 'Failed to read the selected workbook.');
    }
    return false;
  };

  const handleSheetsChange = (sheets) => {
    setSelectedSheets(sheets);
    if (fileBuffer && selectedFile) buildPreview(fileBuffer, selectedFile.name, sheets, options.matchPersonnel);
  };

  const handleMatchChange = (event) => {
    const nextOptions = { ...options, matchPersonnel: event.target.checked };
    setOptions(nextOptions);
    if (fileBuffer && selectedFile) buildPreview(fileBuffer, selectedFile.name, selectedSheets, nextOptions.matchPersonnel);
  };

  const payloadRows = useMemo(() => previewRows.map((transaction) => ({
    ...transaction,
    transactionKey: transaction.id,
    senderEmployee: transaction.senderEmployee ? compactEmployee(transaction.senderEmployee) : null,
    receiverEmployee: transaction.receiverEmployee ? compactEmployee(transaction.receiverEmployee) : null
  })), [previewRows]);

  const handleImport = async () => {
    if (!selectedFile || payloadRows.length === 0) return;
    setUploading(true);
    setProgress(0);
    setSavedCount(0);
    try {
      let inserted = 0;
      let updated = 0;
      let skipped = 0;
      let total = 0;
      const uploadSessionId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const chunkCount = Math.ceil(payloadRows.length / IMPORT_CHUNK_SIZE);
      for (let index = 0; index < payloadRows.length; index += IMPORT_CHUNK_SIZE) {
        const chunk = payloadRows.slice(index, index + IMPORT_CHUNK_SIZE);
        const chunkIndex = Math.floor(index / IMPORT_CHUNK_SIZE) + 1;
        const { data } = await transactionApi.importRows(chunk, {
          headers: {
            'x-upload-session-id': uploadSessionId,
            // Header values must be ISO-8859-1. A raw name with an en dash, curly
            // quote or emoji makes the browser refuse to send the request at all.
            'x-upload-file-name': encodeURIComponent(selectedFile.name),
            'x-upload-total-rows': String(payloadRows.length),
            'x-upload-chunk-index': String(chunkIndex),
            'x-upload-chunk-count': String(chunkCount),
          },
        });
        inserted += data.inserted || 0;
        updated += data.updated || 0;
        skipped += data.skipped || 0;
        total = data.total || total;
        const processed = Math.min(payloadRows.length, index + chunk.length);
        setSavedCount(processed);
        setProgress(Math.round((processed / payloadRows.length) * 100));
      }
      setProgress(100);
      setSavedCount(payloadRows.length);
      setSummary((prev) => ({ ...prev, inserted, updated, skipped, total }));
      messageApi.success(`Saved ${inserted} new rows and refreshed ${updated} existing rows; ${skipped} unchanged/duplicate rows skipped.`);
      clearIisDataClientCaches();
      window.dispatchEvent(new CustomEvent('embr3:iis-transactions-changed', { detail: { rows: null } }));
      setTimeout(() => reset(), 1800);
    } catch (error) {
      messageApi.error(getApiMessage(error, 'Failed to save IIS transactions to MongoDB.'));
      setProgress(0);
    } finally {
      setUploading(false);
    }
  };

  const handleMonitoringFile = async (file) => {
    setMonitoringUploading(true);
    setMonitoringStats(null);
    try {
      const buffer = await file.arrayBuffer();
      const rows = await parseMonitoringSummaryWorkbook(buffer, file.name);
      setMonitoringRows(rows);
      const { data } = await monitoringApi.importRows(rows);
      setMonitoringStats({ imported: data.imported || rows.length, sourceFile: file.name });
      messageApi.success(`Saved ${data.imported || rows.length} monitoring summary rows to MongoDB.`);
      clearIisDataClientCaches();
      window.dispatchEvent(new CustomEvent('embr3:iis-monitoring-summary-changed', { detail: { rows: data.data || null } }));
    } catch (error) {
      messageApi.error(getApiMessage(error, error?.message || 'Failed to save monitoring summary data.'));
    } finally {
      setMonitoringUploading(false);
    }
    return false;
  };

  const previewColumns = [
    {
      title: 'IIS No.',
      dataIndex: 'transactionNo',
      width: 125,
      render: (value) => <Text code style={{ fontSize: 11 }}>{value || '-'}</Text>
    },
    {
      title: 'Receiver',
      dataIndex: 'receiverName',
      width: 180,
      render: (_, record) => {
        const name = record.receiverEmployee?.name || record.receiverName || '-';
        const needsReview = record.receiverMatchStatus === 'review';
        return (
          <Tooltip title={needsReview ? `Possible mismatch — please verify (confidence ${Math.round((record.receiverMatchConfidence || 0) * 100)}%)` : name}>
            <Space size={5}>
              <Avatar size="small" style={{ background: colorFromName(name), fontSize: 10, flexShrink: 0 }}>{initials(name)}</Avatar>
              <Text style={{ fontSize: 11 }} ellipsis>{name}</Text>
              {needsReview && <Tag color="warning" style={{ fontSize: 9, margin: 0, lineHeight: '16px' }}>Review</Tag>}
            </Space>
          </Tooltip>
        );
      }
    },
    {
      title: 'Sender',
      dataIndex: 'senderName',
      width: 180,
      render: (_, record) => {
        const name = record.senderEmployee?.name || record.senderName || '-';
        return (
          <Tooltip title={name}>
            <Space size={5}>
              <Avatar size="small" style={{ background: colorFromName(name), fontSize: 10, flexShrink: 0 }}>{initials(name)}</Avatar>
              <Text style={{ fontSize: 11 }} ellipsis>{name}</Text>
            </Space>
          </Tooltip>
        );
      }
    },
    {
      title: 'Subject',
      dataIndex: 'subject',
      onCell: () => ({ style: { whiteSpace: 'normal', wordBreak: 'break-word' } }),
      render: (value) => <Text style={{ fontSize: 11 }}>{value || '-'}</Text>
    },
    {
      title: 'Type',
      dataIndex: 'type',
      width: 100,
      render: (value) => value ? <Tag style={{ fontSize: 10, margin: 0 }}>{value}</Tag> : <Text type="secondary" style={{ fontSize: 11 }}>—</Text>
    },
    {
      title: 'Last Acted',
      dataIndex: 'dateLastActed',
      width: 138,
      render: (value, record) => <Text style={{ fontSize: 11 }}>{formatDateTime(value || record.dateStarted)}</Text>
    }
  ];

  /* ── Tab pane: Setup ─────────────────────────────────────────────── */
  const setupPane = (
    <Flex vertical gap={14}>
      <Upload.Dragger
        accept=".xlsx,.xls,.csv"
        showUploadList={false}
        beforeUpload={handleFile}
        disabled={uploading || loadingPersonnel}
        className="upload-dragger-zone"
        multiple={false}
      >
        <div className="upload-dragger-content">
          <div className="upload-dragger-icon"><InboxOutlined /></div>
          <Title level={5} className="upload-dragger-title">
            {selectedFile ? selectedFile.name : 'Drag & drop an IIS Excel workbook here'}
          </Title>
          <Text type="secondary" className="upload-dragger-hint">
            {selectedFile
              ? `${(selectedFile.size / 1024).toFixed(1)} KB · Click or drag to replace`
              : 'Supports .xlsx, .xls and .csv formats · Click to browse'}
          </Text>
          {loadingPersonnel && (
            <Text type="secondary" style={{ fontSize: 11, display: 'block', marginTop: 6 }}>
              Loading employee list for matching…
            </Text>
          )}
        </div>
      </Upload.Dragger>

      {sheetNames.length > 0 && (
        <div>
          <Text type="secondary" style={{ fontSize: 11, display: 'block', marginBottom: 6 }}>Workbook Sheets</Text>
          <Select
            mode="multiple"
            value={selectedSheets}
            options={sheetNames.map((sheet) => ({ value: sheet, label: sheet }))}
            onChange={handleSheetsChange}
            style={{ width: '100%' }}
            disabled={uploading}
            placeholder="Select sheets to parse"
            maxTagCount="responsive"
          />
        </div>
      )}

      <Checkbox checked={options.matchPersonnel} onChange={handleMatchChange} disabled={uploading}>
        <Text style={{ fontSize: 12 }}>Match receiver and sender to employee list</Text>
      </Checkbox>

      <Alert
        type="info"
        showIcon
        style={{ fontSize: 11 }}
        description="Rows are matched to employees, deduplicated by transaction fingerprint, and appended to the MongoDB iis-data collection."
      />

      <Card size="small" title={<Space size={6}><DatabaseOutlined />Previous Summary Data</Space>}>
        <Flex vertical gap={10}>
          <Upload.Dragger
            accept=".xlsx,.xls"
            showUploadList={false}
            beforeUpload={handleMonitoringFile}
            disabled={monitoringUploading}
            className="upload-dragger-zone upload-summary-zone"
            multiple={false}
          >
            <div className="upload-dragger-content compact-upload-dragger-content">
              <div className="upload-dragger-icon"><DatabaseOutlined /></div>
              <Title level={5} className="upload-dragger-title">Upload previous summary workbook</Title>
              <Text type="secondary" className="upload-dragger-hint">Uses the AUTOMATED sheet and saves dated pending IIS counts per employee</Text>
            </div>
          </Upload.Dragger>
          {monitoringUploading && (
            <Alert type="info" showIcon icon={<LoadingOutlined spin />} title="Saving monitoring summary to MongoDB..." />
          )}
          {monitoringStats && (
            <Alert
              type="success"
              showIcon
              title="Monitoring summary saved"
              description={`${monitoringStats.imported.toLocaleString()} personnel rows imported from ${monitoringStats.sourceFile}.`}
            />
          )}
          {monitoringRows.length > 0 && (
            <Table
              size="small"
              rowKey="summaryKey"
              dataSource={monitoringRows.slice(0, 8)}
              pagination={false}
              scroll={{ x: 700 }}
              columns={[
                { title: 'Personnel', dataIndex: 'employeeName', width: 220, render: (value) => <Text style={{ fontSize: 11 }}>{value}</Text> },
                { title: 'Type', dataIndex: 'employeeType', width: 90, render: (value) => <Tag style={{ fontSize: 10 }}>{value || '-'}</Tag> },
                { title: 'Division', dataIndex: 'division', width: 90, render: (value) => <Text style={{ fontSize: 11 }}>{value || '-'}</Text> },
                { title: 'Section', dataIndex: 'section', width: 100, render: (value) => <Text style={{ fontSize: 11 }}>{value || '-'}</Text> },
                { title: 'Latest Pending', dataIndex: 'latestPendingCount', width: 120, render: (value) => <Text strong>{value ?? 0}</Text> },
                { title: 'Avg. Days', dataIndex: 'averageDaysFromLastActed', width: 100, render: (value) => <Text>{Number(value || 0).toFixed(1)}</Text> }
              ]}
            />
          )}
        </Flex>
      </Card>
    </Flex>
  );

  /* ── Tab pane: Preview ───────────────────────────────────────────── */
  const previewPane = (
    <Flex vertical gap={12}>
      {summary && (
        <Row gutter={[10, 10]}>
          {[
            { title: 'Parsed Rows', value: summary.parsed ?? 0, color: '#1677ff' },
            { title: 'Matched Receivers', value: summary.matchedReceivers ?? 0, color: '#10b981' },
            { title: 'Matched Senders', value: summary.matchedSenders ?? 0, color: '#7c3aed' },
            { title: 'New / Updated / Skipped', value: `${summary.inserted ?? '—'} / ${summary.updated ?? '—'} / ${summary.skipped ?? '—'}`, color: '#f59e0b' }
          ].map((item) => (
            <Col xs={12} md={6} key={item.title}>
              <Card size="small" style={{ textAlign: 'center' }}>
                <div style={{ color: item.color, fontSize: 22, fontWeight: 700, lineHeight: 1.3 }}>{item.value}</div>
                <Text type="secondary" style={{ fontSize: 11 }}>{item.title}</Text>
              </Card>
            </Col>
          ))}
        </Row>
      )}

      {summary?.invalidDates > 0 && (
        <Alert
          type="warning"
          showIcon
          message={`${summary.invalidDates.toLocaleString()} row${summary.invalidDates === 1 ? '' : 's'} have an unreadable or missing transaction date`}
          description="These rows will still be imported, but they may not appear in date-based monitoring windows until their Date Started / Date Last Acted values are corrected. Check the highlighted rows below."
        />
      )}

      {summary?.needsReview > 0 && (
        <Alert
          type="info"
          showIcon
          icon={<UserSwitchOutlined />}
          message={`${summary.needsReview.toLocaleString()} row${summary.needsReview === 1 ? '' : 's'} have a low-confidence employee match`}
          description="The receiver name did not clearly match a single employee. These rows are tagged “Review” — verify them in IIS Data Management after import so transactions attach to the correct account."
        />
      )}

      {(uploading || progress > 0) && (() => {
        const displayCount = Math.min(payloadRows.length, savedCount || Math.round((progress / 100) * payloadRows.length));
        const done = progress === 100;
        return (
          <Card
            size="small"
            style={{
              borderColor: done ? '#52c41a' : '#1677ff',
              background: done ? '#f6ffed' : 'rgba(22, 119, 255, 0.04)'
            }}
          >
            <Space size={12}>
              {done
                ? <CheckCircleOutlined style={{ color: '#52c41a', fontSize: 18 }} />
                : <LoadingOutlined style={{ color: '#1677ff', fontSize: 18 }} spin />}
              <div>
                <Text strong style={{ fontSize: 12, display: 'block', lineHeight: 1.4 }}>
                  {done ? 'Upload complete' : 'Saving to MongoDB…'}
                </Text>
                <Text type="secondary" style={{ fontSize: 11 }}>
                  {displayCount.toLocaleString()} / {payloadRows.length.toLocaleString()} rows processed
                </Text>
              </div>
            </Space>
          </Card>
        );
      })()}

      {progress === 100 && (
        <Alert
          type="success"
          showIcon
          icon={<CheckCircleOutlined />}
          title="Upload complete"
          description={`Saved ${summary?.inserted ?? 0} new rows · refreshed ${summary?.updated ?? 0} rows · ${summary?.skipped ?? 0} unchanged/duplicate rows skipped`}
          action={null}
        />
      )}

      <Table
        size="small"
        rowKey={(record) => record.id}
        dataSource={previewRows}
        columns={previewColumns}
        rowClassName={(record) => (record.dateValid === false ? 'upload-row-invalid-date' : '')}
        scroll={{ x: 960 }}
        pagination={{
          pageSize: 20,
          showSizeChanger: true,
          pageSizeOptions: ['10', '20', '50', '100', '200'],
          size: 'small',
          showTotal: (total, range) => `${range[0]}-${range[1]} of ${total} row${total === 1 ? '' : 's'}`
        }}
        locale={{ emptyText: 'Choose a workbook on the Setup tab to preview rows.' }}
      />
    </Flex>
  );

  const tabItems = [
    {
      key: 'setup',
      label: <Space size={5}><FileExcelOutlined />Setup</Space>,
      children: setupPane
    },
    {
      key: 'preview',
      label: (
        <Space size={5}>
          <UserSwitchOutlined />
          {`Preview${previewRows.length > 0 ? ` (${previewRows.length.toLocaleString()})` : ''}`}
        </Space>
      ),
      children: previewPane
    }
  ];

  return (
    <Modal
      title={<Space size={10}><UploadOutlined />Upload Extracted Data</Space>}
      open={open}
      onCancel={() => { reset(); onClose(); }}
      width="min(96vw, 1750px)"
      okText="Save to MongoDB"
      okButtonProps={{ disabled: previewRows.length === 0 || uploading || progress === 100, icon: <UploadOutlined /> }}
      confirmLoading={uploading}
      onOk={handleImport}
      destroyOnHidden
      className="transaction-upload-modal"
    >
      {contextHolder}
      <Tabs
        activeKey={activeTab}
        onChange={setActiveTab}
        items={tabItems}
        className="upload-modal-tabs"
      />
    </Modal>
  );
}