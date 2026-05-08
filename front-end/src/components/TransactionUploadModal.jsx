import { FileExcelOutlined, InboxOutlined, ReloadOutlined, UploadOutlined, UserSwitchOutlined } from '@ant-design/icons';
import { Alert, Button, Checkbox, Col, Descriptions, Flex, Modal, Progress, Row, Select, Space, Statistic, Table, Typography, Upload, message } from 'antd';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { getApiMessage, personnelApi, transactionApi } from '../services/api.js';
import {
  attachEmployeeMatches,
  compactEmployee,
  formatDateTime,
  getWorkbookSheetNames,
  initials,
  parseTransactionWorkbook
} from '../utils/iisTransactions.js';

const { Text } = Typography;

const INITIAL_OPTIONS = {
  matchPersonnel: true,
  previewLimit: 10
};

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
  const [summary, setSummary] = useState(null);

  const reset = useCallback(() => {
    setSelectedFile(null);
    setFileBuffer(null);
    setSheetNames([]);
    setSelectedSheets([]);
    setOptions(INITIAL_OPTIONS);
    setPreviewRows([]);
    setUploading(false);
    setProgress(0);
    setSummary(null);
  }, []);

  useEffect(() => {
    if (!open) return;
    setLoadingPersonnel(true);
    personnelApi.getAll()
      .then((res) => setPersonnel(res.data.data || []))
      .catch((error) => messageApi.error(getApiMessage(error, 'Failed to load employee list for matching.')))
      .finally(() => setLoadingPersonnel(false));
  }, [messageApi, open]);

  const buildPreview = useCallback((buffer, fileName, sheets, shouldMatch) => {
    const parsed = parseTransactionWorkbook(buffer, fileName, sheets);
    const rows = shouldMatch ? parsed.map((transaction) => attachEmployeeMatches(transaction, personnel)) : parsed;
    setPreviewRows(rows);
    setSummary({
      parsed: rows.length,
      matchedReceivers: rows.filter((row) => row.receiverEmployee).length,
      matchedSenders: rows.filter((row) => row.senderEmployee).length
    });
  }, [personnel]);

  const handleFile = async (file) => {
    try {
      const buffer = await file.arrayBuffer();
      const sheets = getWorkbookSheetNames(buffer);
      setSelectedFile(file);
      setFileBuffer(buffer);
      setSheetNames(sheets);
      setSelectedSheets(sheets);
      buildPreview(buffer, file.name, sheets, options.matchPersonnel);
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
    setProgress(8);
    try {
      const { data } = await transactionApi.importRows(payloadRows, {
        onUploadProgress: (event) => {
          if (!event.total) return;
          setProgress(Math.min(88, Math.round((event.loaded / event.total) * 80) + 10));
        }
      });
      setProgress(100);
      setSummary((prev) => ({ ...prev, inserted: data.inserted, skipped: data.skipped, total: data.total }));
      messageApi.success(`Saved ${data.inserted} new rows to MongoDB; ${data.skipped} duplicates skipped.`);
      window.dispatchEvent(new CustomEvent('embr3:iis-transactions-changed'));
    } catch (error) {
      messageApi.error(getApiMessage(error, 'Failed to save IIS transactions to MongoDB.'));
      setProgress(0);
    } finally {
      setUploading(false);
    }
  };

  const previewColumns = [
    { title: 'IIS No.', dataIndex: 'transactionNo', width: 125, render: (value) => <Text code>{value || '-'}</Text> },
    { title: 'Receiver', dataIndex: 'receiverName', width: 190, render: (_, record) => <Text>{record.receiverEmployee?.name || record.receiverName || '-'}</Text> },
    { title: 'Sender', dataIndex: 'senderName', width: 190, render: (_, record) => <Space size={6}><span className="upload-preview-avatar">{initials(record.senderName)}</span><Text>{record.senderEmployee?.name || record.senderName || '-'}</Text></Space> },
    { title: 'Subject', dataIndex: 'subject', ellipsis: true },
    { title: 'Last Acted', dataIndex: 'dateLastActed', width: 145, render: (value, record) => formatDateTime(value || record.dateStarted) }
  ];

  return (
    <Modal
      title="Upload Extracted Data"
      open={open}
      onCancel={() => { reset(); onClose(); }}
      width={980}
      okText="Save to MongoDB"
      okButtonProps={{ disabled: previewRows.length === 0 || uploading, icon: <UploadOutlined /> }}
      confirmLoading={uploading}
      onOk={handleImport}
      destroyOnHidden
      className="transaction-upload-modal"
    >
      {contextHolder}
      <Flex vertical gap={12} style={{ width: '100%' }}>
        <Alert
          type="info"
          showIcon
          title="Review before saving"
          description="Uploaded rows are matched to employees, deduplicated by transaction fingerprint, and appended to the MongoDB iis-data collection."
        />

        <Row gutter={[12, 12]}>
          <Col xs={24} md={10}>
            <div className="transaction-upload-picker">
              <InboxOutlined />
              <Text strong>{selectedFile?.name || 'No file selected'}</Text>
              <Upload accept=".xlsx,.xls,.csv" showUploadList={false} beforeUpload={handleFile} disabled={uploading || loadingPersonnel}>
                <Button icon={<FileExcelOutlined />} loading={loadingPersonnel}>Choose Excel File</Button>
              </Upload>
            </div>
          </Col>
          <Col xs={24} md={14}>
            <Descriptions size="small" bordered column={1} className="transaction-modal-fields">
              <Descriptions.Item label="Sheets">
                <Select
                  mode="multiple"
                  value={selectedSheets}
                  options={sheetNames.map((sheet) => ({ value: sheet, label: sheet }))}
                  onChange={handleSheetsChange}
                  style={{ width: '100%' }}
                  disabled={!sheetNames.length || uploading}
                />
              </Descriptions.Item>
              <Descriptions.Item label="Options">
                <Checkbox checked={options.matchPersonnel} onChange={handleMatchChange} disabled={uploading}>Match receiver and sender to employee list</Checkbox>
              </Descriptions.Item>
            </Descriptions>
          </Col>
        </Row>

        {summary && (
          <Row gutter={[10, 10]}>
            <Col xs={12} md={6}><Statistic title="Parsed Rows" value={summary.parsed || 0} /></Col>
            <Col xs={12} md={6}><Statistic title="Matched Receivers" value={summary.matchedReceivers || 0} prefix={<UserSwitchOutlined />} /></Col>
            <Col xs={12} md={6}><Statistic title="New Rows" value={summary.inserted ?? '-'} /></Col>
            <Col xs={12} md={6}><Statistic title="Duplicates" value={summary.skipped ?? '-'} /></Col>
          </Row>
        )}

        {uploading || progress > 0 ? <Progress percent={progress} status={progress === 100 ? 'success' : 'active'} /> : null}

        <Table
          size="small"
          rowKey={(record) => record.id}
          dataSource={previewRows.slice(0, options.previewLimit)}
          columns={previewColumns}
          scroll={{ x: 820, y: 260 }}
          pagination={false}
          locale={{ emptyText: 'Choose an extracted IIS transaction workbook to preview rows.' }}
        />

        {previewRows.length > options.previewLimit && (
          <Text type="secondary" style={{ fontSize: 11 }}>Showing first {options.previewLimit} rows from {previewRows.length.toLocaleString()} parsed records.</Text>
        )}

        {progress === 100 && (
          <Button size="small" icon={<ReloadOutlined />} onClick={reset}>Upload another file</Button>
        )}
      </Flex>
    </Modal>
  );
}