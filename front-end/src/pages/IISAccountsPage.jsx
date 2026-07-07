import {
  CheckCircleOutlined,
  CloseCircleOutlined,
  DeleteOutlined,
  EditOutlined,
  ExclamationCircleOutlined,
  EyeOutlined,
  FileExcelOutlined,
  FileSyncOutlined,
  PlusOutlined,
  ReloadOutlined,
  SearchOutlined,
  SyncOutlined,
  UploadOutlined,
  WifiOutlined,
} from "@ant-design/icons";
import {
  Alert,
  Avatar,
  Badge,
  Button,
  Card,
  Col,
  Collapse,
  Descriptions,
  Drawer,
  Flex,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Row,
  Select,
  Skeleton,
  Space,
  Table,
  Tabs,
  Tag,
  Tooltip,
  Typography,
  Upload,
  message,
} from "antd";
import { AnimatePresence, motion } from "framer-motion";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "../context/useAuth.js";
import ResignedEmployeesTable from "../components/ResignedEmployeesTable.jsx";
import { personnelApi, transactionApi } from "../services/api.js";
import { canEdit, hasAccess } from "../utils/accessPolicy.js";
import { secureSessionStorage } from "../utils/secureStorage.js";
// ExcelJS is lazily imported (see below) to keep the ~22MB CJS/UMD library out
// of the initial bundle and out of Vite's dev dependency-optimizer batch.
const loadExcelJS = async () => (await import("exceljs")).default;

const { Title, Text } = Typography;
const PERSONNEL_CACHE_KEY = "iis.personnel.rows";
const ACCOUNTS_MONITORING_CACHE_KEY = "embr3.iisAccounts.monitoringRows.v2";
const HRPMS_SYNC_SESSION_KEY = "iis.personnel.hrpms.synced";
let _personnelMemoryCache = null;
let _accountsMonitoringCache = null;
let _personnelLoadRequest = null;
let _accountsMonitoringRequest = null;

/* ═══════════════════════════════════════════════════════════════════
   IIS SERVERS — local-storage persistence
═══════════════════════════════════════════════════════════════════ */
/* ─── persistence ─────────────────────────────────────────────── */
const loadAccounts = () => [];
const saveAccounts = () => {};

/* ─── constants ────────────────────────────────────────────────── */
const STATUSES = ["Online", "Warning", "Degraded", "Offline"];
const PROTOCOLS = ["HTTPS", "HTTP"];

const STATUS_META = {
  Online: { tag: "success", badge: "success", icon: <CheckCircleOutlined /> },
  Warning: {
    tag: "warning",
    badge: "warning",
    icon: <ExclamationCircleOutlined />,
  },
  Degraded: { tag: "error", badge: "error", icon: <CloseCircleOutlined /> },
  Offline: { tag: "default", badge: "default", icon: <WifiOutlined /> },
};

const BLANK_SERVER = {
  name: "",
  host: "",
  port: 443,
  protocol: "HTTPS",
  site: "",
  status: "Online",
  appPools: 1,
  requests: 0,
  uptime: "",
};

/* ─── CSV/Excel column aliases (servers) ───────────────────────── */
const SERVER_COL_MAP = {
  name: ["name", "server", "servername", "server_name"],
  host: ["host", "ip", "ipaddress", "ip_address", "hostname"],
  port: ["port"],
  protocol: ["protocol", "scheme"],
  site: ["site", "sitename", "website", "site_name"],
  status: ["status", "state"],
  appPools: ["apppools", "app_pools", "pools", "applicationpools"],
  requests: ["requests", "req", "requestsperday", "requests_day", "req_day"],
  uptime: ["uptime", "up_time"],
};

const normaliseKey = (raw) => raw.toLowerCase().replace(/[\s\-_.]/g, "");

const mapServerRow = (rawRow, idx) => {
  const out = { key: `import_${Date.now()}_${idx}`, ...BLANK_SERVER };
  for (const [field, aliases] of Object.entries(SERVER_COL_MAP)) {
    for (const alias of aliases) {
      const match = Object.keys(rawRow).find((k) => normaliseKey(k) === alias);
      if (match !== undefined && rawRow[match] !== "") {
        const v = rawRow[match];
        out[field] = ["port", "appPools", "requests"].includes(field)
          ? Number(v) || 0
          : String(v).trim();
        break;
      }
    }
  }
  return out;
};

/* ═══════════════════════════════════════════════════════════════════
   PERSONNEL constants
═══════════════════════════════════════════════════════════════════ */
const EMPLOYEE_TYPES = ["COS", "Regular"];
const EMP_STATUSES = ["Active", "Resigned"];

const BLANK_PERSONNEL = {
  name: "",
  employeeType: "Regular",
  division: "",
  section: "",
  status: "Active",
};

const formatEmployeeValue = (value) => {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (Array.isArray(value)) return value.map(formatEmployeeValue).join(', ');
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
};

const flattenEmployeeRecord = (record, prefix = '') => Object.entries(record || {}).flatMap(([key, value]) => {
  const path = prefix ? `${prefix}.${key}` : key;
  if (value && typeof value === 'object' && !Array.isArray(value)) return flattenEmployeeRecord(value, path);
  return [{ field: path, value: formatEmployeeValue(value) }];
});

const titleFromField = (field = '') => field
  .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
  .replace(/[._-]+/g, ' ')
  .replace(/\b\w/g, (char) => char.toUpperCase());

const initialsFromName = (name = '') => name.split(' ').filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase() || 'I';

function FieldGrid({ items }) {
  return (
    <div className="employee-field-grid">
      {items.map((item, idx) => (
        <div className="employee-field" key={`${item.label}-${idx}`}>
          <Text type="secondary" className="employee-field-label">{item.label}</Text>
          <div className="employee-field-value">{item.value || '—'}</div>
        </div>
      ))}
    </div>
  );
}

function EmployeeDetailsModal({ open, loading, data, onClose }) {
  const personnel = data?.personnel;
  const rawRows = useMemo(() => flattenEmployeeRecord(data?.hrpms), [data]);
  const rawMap = data?.hrpms || {};
  const coreHrpmsFields = [
    ['HRPMS Object ID', '_id'],
    ['Employee ID', 'empId'],
    ['Employee No.', 'empNo'],
    ['IIS Transaction No.', 'iisTransactionNo'],
    ['Name', 'name'],
    ['Position', 'position'],
    ['Employee Type', 'empType']
  ];
  const assignmentFields = [
    ['Division', 'division'],
    ['Section / Unit', 'sectionOrUnit'],
    ['Date of Effectivity Start', 'dateOfEffectivityStart'],
    ['Date of Effectivity End', 'dateOfEffectivityEnd'],
    ['Alternate Start', 'alternateDateOfEffectivityStart'],
    ['Alternate End', 'alternateDateOfEffectivityEnd'],
    ['Remarks', 'remarks']
  ];
  const getRaw = (field) => formatEmployeeValue(rawMap?.[field]);
  const additionalHrpmsRows = rawRows
    .filter((row) => ![...coreHrpmsFields, ...assignmentFields].some(([, field]) => field === row.field))
    .map((row) => ({ label: titleFromField(row.field), value: row.value }));
  const conversationSections = [
    {
      key: 'profile',
      speaker: 'IIS Account',
      tone: 'primary',
      items: [
        { label: 'EMB ID No.', value: personnel?.embId },
        { label: 'HRPMS ID', value: personnel?.hrpmsId },
        { label: 'Name of Personnel', value: personnel?.name },
        { label: 'Employee Type', value: personnel?.employeeType },
        { label: 'Status', value: <Tag color={personnel?.status === 'Active' ? 'success' : 'red'}>{personnel?.status || '—'}</Tag> },
        { label: 'Last Synced', value: personnel?.hrpmsSyncedAt ? new Date(personnel.hrpmsSyncedAt).toLocaleString() : '—' }
      ]
    },
    {
      key: 'assignment',
      speaker: 'Assignment',
      tone: 'accent',
      items: assignmentFields.map(([label, field]) => ({ label, value: getRaw(field) }))
    },
    {
      key: 'hrpms',
      speaker: 'HRPMS Snapshot',
      tone: 'muted',
      items: [
        ...coreHrpmsFields.map(([label, field]) => ({ label, value: getRaw(field) })),
        ...additionalHrpmsRows
      ]
    }
  ];

  return (
    <Modal
      title="IIS Account Details"
      open={open}
      onCancel={onClose}
      footer={<Button size="small" onClick={onClose}>Close</Button>}
      width={820}
      className="employee-conversation-modal"
      destroyOnHidden
    >
      {loading ? (
        <Skeleton active paragraph={{ rows: 8 }} />
      ) : (
        <Flex vertical gap={12} style={{ width: '100%' }}>
          <div className="employee-conversation-hero">
            <Avatar size={48} className="employee-conversation-avatar">{initialsFromName(personnel?.name)}</Avatar>
            <div>
              <Text strong className="employee-conversation-name">{personnel?.name || 'Employee Information'}</Text>
              <div className="employee-conversation-meta">
                <Tag color={personnel?.status === 'Active' ? 'success' : 'red'}>{personnel?.status || '—'}</Tag>
                <Text type="secondary">{personnel?.embId || 'No EMB ID'}</Text>
                <Text type="secondary">{personnel?.employeeType || 'No type'}</Text>
              </div>
            </div>
          </div>
          <Alert
            type={data?.source === 'live' ? 'success' : 'info'}
            showIcon
            style={{ fontSize: 12 }}
            title={data?.source === 'live' ? 'Loaded from HRPMS database' : 'Showing last synced HRPMS record'}
          />
          <div className="employee-conversation-feed">
            <Collapse
              className="employee-details-collapse"
              defaultActiveKey={['profile', 'assignment']}
              items={conversationSections.map((section, index) => ({
                key: section.key,
                label: section.speaker,
                children: (
                  <motion.div
                    className={`employee-conversation-row employee-conversation-row-${section.tone}`}
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: index * 0.05 }}
                  >
                    <div className="employee-conversation-bubble">
                      <FieldGrid items={section.items} />
                    </div>
                  </motion.div>
                ),
              }))}
            />
          </div>
        </Flex>
      )}
    </Modal>
  );
}

/* ─── Account Form Modal ───────────────────────────────────────── */
function AccountFormModal({ open, onClose, onSave, initial }) {
  const [form] = Form.useForm();
  const isEdit = !!initial?.key;

  return (
    <Modal
      open={open}
      onCancel={onClose}
      onOk={() => form.submit()}
      okText={isEdit ? "Save Changes" : "Add Account"}
      title={isEdit ? "Edit IIS Account" : "Add IIS Account"}
      destroyOnHidden
      afterOpenChange={(v) => {
        if (v) form.setFieldsValue(initial || BLANK_SERVER);
      }}
    >
      <Form
        form={form}
        layout="vertical"
        onFinish={onSave}
        initialValues={initial || BLANK_SERVER}
      >
        <Row gutter={12}>
          <Col span={12}>
            <Form.Item
              name="name"
              label="Server Name"
              rules={[{ required: true }]}
            >
              <Input placeholder="IIS-WEB-01" />
            </Form.Item>
          </Col>
          <Col span={12}>
            <Form.Item
              name="site"
              label="Site Name"
              rules={[{ required: true }]}
            >
              <Input placeholder="ClientPortal" />
            </Form.Item>
          </Col>
        </Row>
        <Row gutter={12}>
          <Col span={14}>
            <Form.Item
              name="host"
              label="Host / IP"
              rules={[{ required: true }]}
            >
              <Input placeholder="192.168.100.20" />
            </Form.Item>
          </Col>
          <Col span={10}>
            <Form.Item name="port" label="Port" rules={[{ required: true }]}>
              <InputNumber min={1} max={65535} style={{ width: "100%" }} />
            </Form.Item>
          </Col>
        </Row>
        <Row gutter={12}>
          <Col span={8}>
            <Form.Item name="protocol" label="Protocol">
              <Select
                options={PROTOCOLS.map((p) => ({ value: p, label: p }))}
              />
            </Form.Item>
          </Col>
          <Col span={8}>
            <Form.Item name="status" label="Status">
              <Select options={STATUSES.map((s) => ({ value: s, label: s }))} />
            </Form.Item>
          </Col>
          <Col span={8}>
            <Form.Item name="appPools" label="App Pools">
              <InputNumber min={0} style={{ width: "100%" }} />
            </Form.Item>
          </Col>
        </Row>
        <Row gutter={12}>
          <Col span={12}>
            <Form.Item name="requests" label="Requests / Day">
              <InputNumber min={0} style={{ width: "100%" }} />
            </Form.Item>
          </Col>
          <Col span={12}>
            <Form.Item name="uptime" label="Uptime">
              <Input placeholder="14d 3h" />
            </Form.Item>
          </Col>
        </Row>
      </Form>
    </Modal>
  );
}

/* ─── Preview Drawer (server file import) ─────────────────────── */
function ServerImportDrawer({ open, rows, onClose, onConfirm }) {
  const previewCols = [
    { title: "Name", dataIndex: "name", key: "name" },
    {
      title: "Host",
      dataIndex: "host",
      key: "host",
      render: (v) => <Text code>{v}</Text>,
    },
    { title: "Port", dataIndex: "port", key: "port" },
    { title: "Protocol", dataIndex: "protocol", key: "protocol" },
    { title: "Site", dataIndex: "site", key: "site" },
    {
      title: "Status",
      dataIndex: "status",
      key: "status",
      render: (v) => {
        const m = STATUS_META[v] || STATUS_META.Offline;
        return <Tag color={m.tag}>{v}</Tag>;
      },
    },
  ];

  return (
    <Drawer
      title={`Import Preview — ${rows.length} row${rows.length !== 1 ? "s" : ""}`}
      open={open}
      onClose={onClose}
      width="min(720px, 95vw)"
      footer={
        <Space>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            type="primary"
            icon={<FileSyncOutlined />}
            onClick={onConfirm}
            disabled={!rows.length}
          >
            Import {rows.length} Servers
          </Button>
        </Space>
      }
    >
      {rows.length === 0 ? (
        <Alert
          type="warning"
          title="No rows could be parsed. Make sure headers match expected columns."
        />
      ) : (
        <>
          <Alert
            type="info"
            style={{ marginBottom: 12 }}
            title="Review the imported data below. Clicking Import will replace any missing fields with defaults."
          />
          <Table
            dataSource={rows}
            columns={previewCols}
            rowKey="key"
            size="small"
            scroll={{ x: 600 }}
            pagination={{
              pageSize: 8,
              showSizeChanger: true,
              pageSizeOptions: ["8", "15", "30", "50"],
              showTotal: (total, range) => `${range[0]}-${range[1]} of ${total} server${total === 1 ? "" : "s"}`,
            }}
          />
        </>
      )}
    </Drawer>
  );
}

/* ─── View Account Drawer ──────────────────────────────────────── */
function ViewDrawer({ open, account, onClose }) {
  if (!account) return null;
  const meta = STATUS_META[account.status] || STATUS_META.Offline;
  return (
    <Drawer title="Account Details" open={open} onClose={onClose} width={400}>
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.25 }}
      >
        <div style={{ textAlign: "center", marginBottom: 20 }}>
          <div style={{ fontSize: 36, marginBottom: 8 }}>🖥️</div>
          <Title level={4} style={{ margin: 0 }}>
            {account.name}
          </Title>
          <Tag color={meta.tag} icon={meta.icon} style={{ marginTop: 6 }}>
            {account.status}
          </Tag>
        </div>
        <Descriptions bordered size="small" column={1}>
          <Descriptions.Item label="Host">{account.host}</Descriptions.Item>
          <Descriptions.Item label="Port">{account.port}</Descriptions.Item>
          <Descriptions.Item label="Protocol">
            {account.protocol}
          </Descriptions.Item>
          <Descriptions.Item label="Site">{account.site}</Descriptions.Item>
          <Descriptions.Item label="App Pools">
            {account.appPools}
          </Descriptions.Item>
          <Descriptions.Item label="Requests/Day">
            {account.requests > 0
              ? `${(account.requests / 1000).toFixed(1)}k`
              : "—"}
          </Descriptions.Item>
          <Descriptions.Item label="Uptime">
            {account.uptime || "—"}
          </Descriptions.Item>
        </Descriptions>
      </motion.div>
    </Drawer>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   PERSONNEL sub-components
═══════════════════════════════════════════════════════════════════ */
function PersonnelFormModal({ open, onClose, onSave, initial, loading }) {
  const [form] = Form.useForm();
  const isEdit = !!initial?._id;
  return (
    <Modal
      open={open}
      onCancel={onClose}
      onOk={() => form.submit()}
      okText={isEdit ? "Save Changes" : "Add Personnel"}
      confirmLoading={loading}
      title={isEdit ? "Edit Personnel Record" : "Add Personnel Record"}
      destroyOnHidden
      afterOpenChange={(v) => {
        if (v) form.setFieldsValue(initial || BLANK_PERSONNEL);
      }}
    >
      <Form
        form={form}
        layout="vertical"
        onFinish={onSave}
        initialValues={initial || BLANK_PERSONNEL}
      >
        {isEdit && (
          <Form.Item label="EMB ID No.">
            <Input value={initial?.embId} disabled />
          </Form.Item>
        )}
        <Form.Item
          name="name"
          label="Name of Personnel"
          rules={[{ required: true }]}
        >
          <Input placeholder="Juan dela Cruz" />
        </Form.Item>
        <Row gutter={12}>
          <Col span={12}>
            <Form.Item
              name="employeeType"
              label="Employee Type"
              rules={[{ required: true }]}
            >
              <Select
                options={[
                  { value: "COS", label: "Contract of Service (COS)" },
                  { value: "Regular", label: "Regular" },
                ]}
              />
            </Form.Item>
          </Col>
          <Col span={12}>
            <Form.Item
              name="status"
              label="Status"
              rules={[{ required: true }]}
            >
              <Select
                options={EMP_STATUSES.map((s) => ({ value: s, label: s }))}
              />
            </Form.Item>
          </Col>
        </Row>
        <Row gutter={12}>
          <Col span={12}>
            <Form.Item
              name="division"
              label="Division"
              rules={[{ required: true }]}
            >
              <Input placeholder="e.g. Information Technology Division" />
            </Form.Item>
          </Col>
          <Col span={12}>
            <Form.Item name="section" label="Section">
              <Input placeholder="e.g. Systems Development Section" />
            </Form.Item>
          </Col>
        </Row>
      </Form>
    </Modal>
  );
}

function PersonnelImportDrawer({ open, rows, onClose, onConfirm, loading }) {
  const cols = [
    { title: "Name", dataIndex: "name", key: "name" },
    {
      title: "Employee Type",
      dataIndex: "employeeType",
      key: "employeeType",
      render: (v) => <Tag color={v === "COS" ? "orange" : "blue"}>{v}</Tag>,
    },
    { title: "Division", dataIndex: "division", key: "division" },
    { title: "Section", dataIndex: "section", key: "section" },
    {
      title: "Status",
      dataIndex: "status",
      key: "status",
      render: (v) => (
        <Tag color={v === "Active" ? "success" : "default"}>{v}</Tag>
      ),
    },
  ];
  return (
    <Drawer
      title={`Personnel Import Preview — ${rows.length} row${rows.length !== 1 ? "s" : ""}`}
      open={open}
      onClose={onClose}
      width="min(760px, 95vw)"
      footer={
        <Space>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            type="primary"
            icon={<FileSyncOutlined />}
            onClick={onConfirm}
            disabled={!rows.length}
            loading={loading}
          >
            Import {rows.length} Personnel
          </Button>
        </Space>
      }
    >
      {rows.length === 0 ? (
        <Alert
          type="warning"
          title="No rows could be parsed. Ensure headers include: 'Name of Personnel', 'Employee Type', 'Division', 'Section', 'Status'."
        />
      ) : (
        <>
          <Alert
            type="info"
            style={{ marginBottom: 12 }}
            title="EMB ID numbers will be auto-generated by the system."
          />
          <Table
            dataSource={rows}
            columns={cols}
            rowKey={(_, i) => i}
            size="small"
            pagination={{
              pageSize: 10,
              showSizeChanger: true,
              pageSizeOptions: ["10", "20", "50", "100"],
              showTotal: (total, range) => `${range[0]}-${range[1]} of ${total} personnel`,
            }}
          />
        </>
      )}
    </Drawer>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   SERVERS TAB (extracted sub-component)
═══════════════════════════════════════════════════════════════════ */
function ServersTab() {
  const [accounts, setAccountsState] = useState(loadAccounts);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatus] = useState([]);
  const [portFilter, setPort] = useState([]);
  const [protocolFilter, setProto] = useState([]);
  const [poolsRange, setPoolsRange] = useState(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editTarget, setEditTarget] = useState(null);
  const [viewTarget, setViewTarget] = useState(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewRows, setPreviewRows] = useState([]);
  const [selectedKeys, setSelectedKeys] = useState([]);
  const searchInput = useRef(null);
  const [messageApi, contextHolder] = message.useMessage();

  const persist = useCallback((next) => {
    setAccountsState(next);
    saveAccounts(next);
  }, []);

  const handleSave = useCallback(
    (values) => {
      if (editTarget?.key) {
        persist(
          accounts.map((a) =>
            a.key === editTarget.key ? { ...a, ...values } : a,
          ),
        );
        messageApi.success("Account updated");
      } else {
        persist([...accounts, { key: `manual_${Date.now()}`, ...values }]);
        messageApi.success("Account added");
      }
      setFormOpen(false);
      setEditTarget(null);
    },
    [accounts, editTarget, persist, messageApi],
  );

  const handleDelete = useCallback(
    (key) => {
      persist(accounts.filter((a) => a.key !== key));
      messageApi.success("Account deleted");
    },
    [accounts, persist, messageApi],
  );

  const handleDeleteSelected = useCallback(
    (keys) => {
      persist(accounts.filter((a) => !keys.includes(a.key)));
      messageApi.success(
        `${keys.length} account${keys.length > 1 ? "s" : ""} deleted`,
      );
      setSelectedKeys([]);
    },
    [accounts, persist, messageApi],
  );

  const parseFile = useCallback(
    (file) => {
      const reader = new FileReader();
      reader.onload = async (e) => {
        try {
          const ExcelJS = await loadExcelJS();
          const workbook = new ExcelJS.Workbook();
          await workbook.xlsx.load(e.target.result);
          const ws = workbook.worksheets[0];
          const headers = [];
          const json = [];
          let isFirstRow = true;
          ws.eachRow({ includeEmpty: false }, (row) => {
            if (isFirstRow) {
              row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
                while (headers.length < colNumber - 1) headers.push('');
                let v = cell.value;
                if (v !== null && v !== undefined && typeof v === 'object') {
                  if ('result' in v) v = v.result;
                  else if ('richText' in v) v = v.richText.map((rt) => rt.text).join('');
                  else if ('text' in v) v = v.text;
                  else v = '';
                }
                headers.push(v !== null && v !== undefined ? String(v) : '');
              });
              isFirstRow = false;
              return;
            }
            const obj = {};
            headers.forEach((header, i) => {
              const cell = row.getCell(i + 1);
              let v = cell.value;
              if (v !== null && v !== undefined && typeof v === 'object') {
                if ('result' in v) v = v.result;
                else if ('richText' in v) v = v.richText.map((rt) => rt.text).join('');
                else if ('text' in v) v = v.text;
                else if ('error' in v) v = null;
              }
              obj[header] = v !== null && v !== undefined ? v : '';
            });
            json.push(obj);
          });
          setPreviewRows(json.map((r, i) => mapServerRow(r, i)));
          setPreviewOpen(true);
        } catch (err) {
          messageApi.error("Failed to parse file: " + err.message);
        }
      };
      reader.readAsArrayBuffer(file);
      return false;
    },
    [messageApi],
  );

  const handleImportConfirm = useCallback(() => {
    persist([...accounts, ...previewRows]);
    messageApi.success(
      `Imported ${previewRows.length} server${previewRows.length !== 1 ? "s" : ""}`,
    );
    setPreviewOpen(false);
    setPreviewRows([]);
  }, [accounts, previewRows, persist, messageApi]);

  const filtered = useMemo(
    () =>
      accounts.filter((a) => {
        if (search) {
          const q = search.toLowerCase();
          if (
            !a.name?.toLowerCase().includes(q) &&
            !a.host?.includes(q) &&
            !a.site?.toLowerCase().includes(q)
          )
            return false;
        }
        if (statusFilter.length && !statusFilter.includes(a.status))
          return false;
        if (portFilter.length && !portFilter.includes(String(a.port)))
          return false;
        if (protocolFilter.length && !protocolFilter.includes(a.protocol))
          return false;
        if (poolsRange === "low" && a.appPools > 1) return false;
        if (poolsRange === "mid" && (a.appPools < 2 || a.appPools > 3))
          return false;
        if (poolsRange === "high" && a.appPools < 4) return false;
        return true;
      }),
    [accounts, search, statusFilter, portFilter, protocolFilter, poolsRange],
  );

  const uniquePorts = useMemo(
    () => [...new Set(accounts.map((a) => String(a.port)).filter(Boolean))],
    [accounts],
  );

  const statCounts = useMemo(
    () => ({
      online: accounts.filter((a) => a.status === "Online").length,
      warning: accounts.filter((a) => a.status === "Warning").length,
      degraded: accounts.filter(
        (a) => a.status === "Degraded" || a.status === "Offline",
      ).length,
      total: accounts.length,
    }),
    [accounts],
  );

  const columns = useMemo(
    () => [
      {
        title: "Server",
        dataIndex: "name",
        key: "name",
        sorter: (a, b) => (a.name || "").localeCompare(b.name || ""),
        render: (name, rec) => (
          <Space>
            <Badge status={STATUS_META[rec.status]?.badge || "default"} />
            <Text strong>{name}</Text>
          </Space>
        ),
      },
      {
        title: "Host / IP",
        dataIndex: "host",
        key: "host",
        sorter: (a, b) => (a.host || "").localeCompare(b.host || ""),
        render: (v) => <Text code>{v}</Text>,
      },
      {
        title: "Port",
        dataIndex: "port",
        key: "port",
        sorter: (a, b) => a.port - b.port,
        filters: uniquePorts.map((p) => ({ text: p, value: p })),
        onFilter: (val, rec) => String(rec.port) === val,
        render: (v) => <Tag>{v}</Tag>,
      },
      {
        title: "Protocol",
        dataIndex: "protocol",
        key: "protocol",
        filters: PROTOCOLS.map((p) => ({ text: p, value: p })),
        onFilter: (val, rec) => rec.protocol === val,
        render: (v) => (
          <Tag color={v === "HTTPS" ? "cyan" : "default"}>{v}</Tag>
        ),
      },
      {
        title: "Site",
        dataIndex: "site",
        key: "site",
        sorter: (a, b) => (a.site || "").localeCompare(b.site || ""),
        filters: [...new Set(accounts.map((a) => a.site).filter(Boolean))].map(
          (s) => ({ text: s, value: s }),
        ),
        onFilter: (val, rec) => rec.site === val,
      },
      {
        title: "Status",
        dataIndex: "status",
        key: "status",
        filters: STATUSES.map((s) => ({ text: s, value: s })),
        onFilter: (val, rec) => rec.status === val,
        render: (v) => {
          const m = STATUS_META[v] || STATUS_META.Offline;
          return (
            <Tag color={m.tag} icon={m.icon}>
              {v}
            </Tag>
          );
        },
      },
      {
        title: "App Pools",
        dataIndex: "appPools",
        key: "appPools",
        sorter: (a, b) => a.appPools - b.appPools,
        filters: [
          { text: "0–1", value: "low" },
          { text: "2–3", value: "mid" },
          { text: "4+", value: "high" },
        ],
        onFilter: (val, rec) =>
          val === "low"
            ? rec.appPools <= 1
            : val === "mid"
              ? rec.appPools >= 2 && rec.appPools <= 3
              : rec.appPools >= 4,
      },
      {
        title: "Requests/Day",
        dataIndex: "requests",
        key: "requests",
        sorter: (a, b) => a.requests - b.requests,
        render: (v) => (v > 0 ? `${(v / 1000).toFixed(1)}k` : "—"),
      },
      {
        title: "Uptime",
        dataIndex: "uptime",
        key: "uptime",
        responsive: ["lg"],
      },
      {
        title: "Actions",
        key: "actions",
        fixed: "right",
        width: 110,
        render: (_, rec) => (
          <Space>
            <Tooltip title="View">
              <Button
                size="small"
                icon={<EyeOutlined />}
                onClick={() => setViewTarget(rec)}
              />
            </Tooltip>
            <Tooltip title="Edit">
              <Button
                size="small"
                icon={<EditOutlined />}
                onClick={() => {
                  setEditTarget(rec);
                  setFormOpen(true);
                }}
              />
            </Tooltip>
            <Popconfirm
              title="Delete this server?"
              okText="Delete"
              okButtonProps={{ danger: true }}
              onConfirm={() => handleDelete(rec.key)}
            >
              <Tooltip title="Delete">
                <Button size="small" danger icon={<DeleteOutlined />} />
              </Tooltip>
            </Popconfirm>
          </Space>
        ),
      },
    ],
    [accounts, uniquePorts, handleDelete],
  );

  return (
    <>
      {contextHolder}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 8,
          marginBottom: 16,
        }}
      >
        <Space wrap>
          <Upload
            accept=".csv,.xlsx,.xls"
            showUploadList={false}
            beforeUpload={parseFile}
          >
            <Button icon={<FileExcelOutlined />}>Import CSV / Excel</Button>
          </Upload>
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => {
              setEditTarget(null);
              setFormOpen(true);
            }}
          >
            Add Server
          </Button>
        </Space>
      </div>

      <Row gutter={[12, 12]} style={{ marginBottom: 16 }}>
        {[
          { label: "Online", count: statCounts.online, color: "#52c41a" },
          { label: "Warning", count: statCounts.warning, color: "#faad14" },
          { label: "Degraded", count: statCounts.degraded, color: "#ff4d4f" },
          { label: "Total", count: statCounts.total },
        ].map((s, i) => (
          <Col xs={12} sm={6} key={s.label}>
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: i * 0.06 }}
            >
              <Card size="small" style={{ textAlign: "center" }}>
                <div
                  style={{
                    fontSize: 26,
                    fontWeight: 700,
                    color: s.color,
                    lineHeight: 1.2,
                  }}
                >
                  {s.count}
                </div>
                <Text type="secondary" style={{ fontSize: 12 }}>
                  {s.label}
                </Text>
              </Card>
            </motion.div>
          </Col>
        ))}
      </Row>

      <AnimatePresence>
        {accounts.length === 0 && (
          <motion.div
            key="empty"
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.96 }}
          >
            <Card
              style={{
                textAlign: "center",
                padding: "40px 24px",
                marginBottom: 16,
              }}
            >
              <div style={{ fontSize: 48, marginBottom: 12 }}>🖥️</div>
              <Title level={5} style={{ margin: "0 0 8px" }}>
                No IIS Servers Yet
              </Title>
              <Text type="secondary">
                Import a file or add a server manually to get started.
              </Text>
              <div style={{ marginTop: 20 }}>
                <Space>
                  <Upload
                    accept=".csv,.xlsx,.xls"
                    showUploadList={false}
                    beforeUpload={parseFile}
                  >
                    <Button icon={<UploadOutlined />} size="large">
                      Upload File
                    </Button>
                  </Upload>
                  <Button
                    type="primary"
                    size="large"
                    icon={<PlusOutlined />}
                    onClick={() => {
                      setEditTarget(null);
                      setFormOpen(true);
                    }}
                  >
                    Add Manually
                  </Button>
                </Space>
              </div>
            </Card>
          </motion.div>
        )}
      </AnimatePresence>

      {accounts.length > 0 && (
        <>
          <Card size="small" style={{ marginBottom: 12 }}>
            <Space wrap>
              <Input
                ref={searchInput}
                prefix={<SearchOutlined />}
                placeholder="Search name, IP, site..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                allowClear
                style={{ width: 240 }}
              />
              <Select
                mode="multiple"
                placeholder="Status"
                allowClear
                style={{ minWidth: 160 }}
                value={statusFilter}
                onChange={setStatus}
                options={STATUSES.map((s) => ({ label: s, value: s }))}
              />
              <Select
                mode="multiple"
                placeholder="Port"
                allowClear
                style={{ minWidth: 130 }}
                value={portFilter}
                onChange={setPort}
                options={uniquePorts.map((p) => ({ label: p, value: p }))}
              />
              <Select
                mode="multiple"
                placeholder="Protocol"
                allowClear
                style={{ minWidth: 140 }}
                value={protocolFilter}
                onChange={setProto}
                options={PROTOCOLS.map((p) => ({ label: p, value: p }))}
              />
              <Select
                placeholder="App Pools"
                allowClear
                style={{ minWidth: 140 }}
                value={poolsRange}
                onChange={(v) => setPoolsRange(v || null)}
                options={[
                  { label: "0–1 (Low)", value: "low" },
                  { label: "2–3 (Mid)", value: "mid" },
                  { label: "4+ (High)", value: "high" },
                ]}
              />
              <Button
                icon={<ReloadOutlined />}
                onClick={() => {
                  setSearch("");
                  setStatus([]);
                  setPort([]);
                  setProto([]);
                  setPoolsRange(null);
                }}
              >
                Clear
              </Button>
              {selectedKeys.length > 0 && (
                <Popconfirm
                  title={`Delete ${selectedKeys.length} selected?`}
                  okText="Delete"
                  okButtonProps={{ danger: true }}
                  onConfirm={() => handleDeleteSelected(selectedKeys)}
                >
                  <Button danger icon={<DeleteOutlined />}>
                    Delete Selected ({selectedKeys.length})
                  </Button>
                </Popconfirm>
              )}
            </Space>
          </Card>

          <Card>
            <Table
              dataSource={filtered}
              columns={columns}
              rowKey="key"
              rowSelection={{
                selectedRowKeys: selectedKeys,
                onChange: setSelectedKeys,
              }}
              scroll={{ x: 960 }}
              size="middle"
              pagination={{
                pageSize: 10,
                showSizeChanger: true,
                pageSizeOptions: ["10", "20", "50", "100"],
                showTotal: (total, range) => `${range[0]}-${range[1]} of ${total} server${total !== 1 ? "s" : ""}`,
              }}
              components={{
                body: {
                  row: ({ children, ...props }) => (
                    <motion.tr
                      {...props}
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.18 }}
                    >
                      {children}
                    </motion.tr>
                  ),
                },
              }}
            />
          </Card>
        </>
      )}

      <AccountFormModal
        open={formOpen}
        initial={editTarget}
        onClose={() => {
          setFormOpen(false);
          setEditTarget(null);
        }}
        onSave={handleSave}
      />
      <ViewDrawer
        open={!!viewTarget}
        account={viewTarget}
        onClose={() => setViewTarget(null)}
      />
      <ServerImportDrawer
        open={previewOpen}
        rows={previewRows}
        onClose={() => {
          setPreviewOpen(false);
          setPreviewRows([]);
        }}
        onConfirm={handleImportConfirm}
      />
    </>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   PERSONNEL TAB
═══════════════════════════════════════════════════════════════════ */
function PersonnelTab() {
  const { user } = useAuth();
  const [data, setData] = useState(() => _personnelMemoryCache || []);
  const [loading, setLoading] = useState(!_personnelMemoryCache);
  const [syncing, setSyncing] = useState(false);
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState([]);
  const [statusFilter, setStatusFilter] = useState([]);
  const [personnelPagination, setPersonnelPagination] = useState({ current: 1, pageSize: 20 });
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [detailsData, setDetailsData] = useState(null);
  const [messageApi, ctxHolder] = message.useMessage();
  const canViewDetails = hasAccess(user, "iis_personnel_details", "view");
  const canSyncHrpms = canEdit(user, "iis_personnel_sync");

  useEffect(() => {
    setPersonnelPagination((prev) => ({ ...prev, current: 1 }));
  }, [search, typeFilter, statusFilter]);

  // IIS monitoring data for resigned employees (lazy-loaded)
  const [monitoringRows, setMonitoringRows] = useState(() => _accountsMonitoringCache || []);
  const [monitoringLoaded, setMonitoringLoaded] = useState(Boolean(_accountsMonitoringCache));
  const loadMonitoringData = useCallback(async () => {
    if (monitoringLoaded) return;
    const cachedRows = _accountsMonitoringCache || await secureSessionStorage.getItem(ACCOUNTS_MONITORING_CACHE_KEY).catch(() => null);
    if (Array.isArray(cachedRows)) {
      _accountsMonitoringCache = cachedRows;
      setMonitoringRows(cachedRows);
      setMonitoringLoaded(true);
      return;
    }
    try {
      if (!_accountsMonitoringRequest) {
        _accountsMonitoringRequest = transactionApi.getMonitoringSummary().finally(() => {
          _accountsMonitoringRequest = null;
        });
      }
      const res = await _accountsMonitoringRequest;
      const rows = res.data?.data || [];
      _accountsMonitoringCache = rows;
      setMonitoringRows(rows);
      secureSessionStorage.setItem(ACCOUNTS_MONITORING_CACHE_KEY, rows).catch(() => {});
    } catch {
      // non-critical, silently ignore
    } finally {
      setMonitoringLoaded(true);
    }
  }, [monitoringLoaded]);

  const clearMonitoringCache = useCallback(() => {
    _accountsMonitoringCache = null;
    _accountsMonitoringRequest = null;
    secureSessionStorage.removeItem(ACCOUNTS_MONITORING_CACHE_KEY);
    setMonitoringRows([]);
    setMonitoringLoaded(false);
  }, []);

  // Normalize name for fuzzy matching
  const normPName = (v = '') => String(v).toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();

  // Resigned employees enriched with monitoring data
  const resignedWithIIS = useMemo(() => {
    const byEmbId = {};
    const byName = {};
    monitoringRows.forEach((row) => {
      if (row.embId) byEmbId[row.embId] = row;
      byName[normPName(row.employeeName)] = row;
    });
    return data
      .filter((p) => p.status === 'Resigned')
      .map((p) => {
        const mon = byEmbId[p.embId] || byName[normPName(p.name)] || null;
        return { ...p, _mon: mon };
      });
  }, [data, monitoringRows]);

  const accountsExtraColumns = useMemo(() => [
    {
      title: 'Latest Pending',
      key: '_iis_pending',
      width: 115,
      align: 'center',
      sorter: (a, b) => ((a._mon?.latestPendingCount ?? -1) - (b._mon?.latestPendingCount ?? -1)),
      render: (_, rec) => {
        if (!rec._mon) return <Text type="secondary" style={{ fontSize: 11 }}>No data</Text>;
        const count = Number(rec._mon.latestPendingCount) || 0;
        const bg = count <= 0 ? '#8c8c8c' : count <= 5 ? '#52c41a' : count <= 20 ? '#fa8c16' : '#ff4d4f';
        return <Badge count={count} showZero overflowCount={Number.MAX_SAFE_INTEGER} style={{ backgroundColor: bg }} />;
      },
    },
    {
      title: 'Avg. Days',
      key: '_iis_avgdays',
      width: 110,
      align: 'center',
      sorter: (a, b) => ((a._mon?.averageDaysFromLastActed ?? -1) - (b._mon?.averageDaysFromLastActed ?? -1)),
      render: (_, rec) => {
        if (!rec._mon) return <Text type="secondary" style={{ fontSize: 11 }}>-</Text>;
        const total = Number(rec._mon.averageDaysFromLastActed) || 0;
        const days = Math.floor(total);
        const hours = Math.round((total - days) * 24);
        const label = days === 0 ? `${hours}h` : hours === 0 ? `${days}d` : `${days}d ${hours}h`;
        const color = total <= 7 ? 'success' : total <= 30 ? 'warning' : 'error';
        return <Tag color={color} style={{ fontSize: 13, fontWeight: 700 }}>{label}</Tag>;
      },
    },
  ], []);

  const fetchData = useCallback(async ({ syncFirst = false, forceRefresh = false } = {}) => {
    setLoading(true);
    let cachedRows = null;
    try {
      const alreadySynced = await secureSessionStorage.getItem(HRPMS_SYNC_SESSION_KEY).catch(() => false);
      cachedRows = _personnelMemoryCache || await secureSessionStorage.getItem(PERSONNEL_CACHE_KEY).catch(() => null);
      if (!forceRefresh && Array.isArray(cachedRows) && (!syncFirst || alreadySynced)) {
        setData(cachedRows);
        return;
      }
      if (!forceRefresh && Array.isArray(cachedRows)) {
        setData(cachedRows);
        setLoading(false);
      }
      if (syncFirst && canSyncHrpms && !alreadySynced) {
        try {
          setSyncing(true);
          await personnelApi.syncFromHRPMS();
          await secureSessionStorage.setItem(HRPMS_SYNC_SESSION_KEY, true);
        } catch (err) {
          messageApi.warning(err?.response?.data?.message || "Using last synced HRPMS records");
        } finally {
          setSyncing(false);
        }
      }
      if (!_personnelLoadRequest) {
        _personnelLoadRequest = personnelApi.getAll().finally(() => {
          _personnelLoadRequest = null;
        });
      }
      const res = await _personnelLoadRequest;
      const rows = [...(res.data.data || [])].sort((a, b) => (a.embId || '').localeCompare(b.embId || '', undefined, { numeric: true }));
      setData(rows);
      _personnelMemoryCache = rows;
      secureSessionStorage.setItem(PERSONNEL_CACHE_KEY, rows).catch(() => {});
    } catch (err) {
      if (Array.isArray(cachedRows)) {
        setData(cachedRows);
        messageApi.warning("Showing cached HRPMS personnel records while the server refresh is unavailable.");
      } else {
        messageApi.error(err?.response?.data?.message || "Failed to load HRPMS personnel records");
      }
    } finally {
      setLoading(false);
    }
  }, [messageApi, canSyncHrpms]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  useEffect(() => {
    const refreshPersonnel = () => {
      _personnelMemoryCache = null;
      _personnelLoadRequest = null;
      secureSessionStorage.removeItem(PERSONNEL_CACHE_KEY);
      fetchData({ forceRefresh: true });
    };
    const refreshIisSummary = () => clearMonitoringCache();

    window.addEventListener("embr3:iis-personnel-changed", refreshPersonnel);
    window.addEventListener("embr3:iis-transactions-changed", refreshIisSummary);
    window.addEventListener("embr3:iis-monitoring-summary-changed", refreshIisSummary);
    return () => {
      window.removeEventListener("embr3:iis-personnel-changed", refreshPersonnel);
      window.removeEventListener("embr3:iis-transactions-changed", refreshIisSummary);
      window.removeEventListener("embr3:iis-monitoring-summary-changed", refreshIisSummary);
    };
  }, [clearMonitoringCache, fetchData]);

  const handleSync = useCallback(async () => {
    if (!canSyncHrpms) {
      messageApi.warning("This account has view-only IIS Accounts access.");
      return;
    }
    setSyncing(true);
    try {
      const res = await personnelApi.syncFromHRPMS();
      await secureSessionStorage.setItem(HRPMS_SYNC_SESSION_KEY, true);
      _personnelMemoryCache = null;
      secureSessionStorage.removeItem(PERSONNEL_CACHE_KEY);
      messageApi.success(
        `Sync complete — ${res.data.synced} new, ${res.data.updated} updated`,
      );
      await fetchData({ forceRefresh: true });
      window.dispatchEvent(new CustomEvent("embr3:iis-personnel-changed"));
    } catch (err) {
      messageApi.error(err?.response?.data?.message || "Sync failed");
    } finally {
      setSyncing(false);
    }
  }, [messageApi, fetchData, canSyncHrpms]);

  const handleView = useCallback(async (record) => {
    if (!canViewDetails) return;
    setDetailsData({ personnel: record, hrpms: record.hrpmsData || {}, source: 'cached' });
    setDetailsOpen(true);
    setDetailsLoading(true);
    try {
      const res = await personnelApi.getHrpmsDetails(record._id);
      setDetailsData(res.data);
    } catch (err) {
      messageApi.error(err?.response?.data?.message || "Failed to load HRPMS details");
    } finally {
      setDetailsLoading(false);
    }
  }, [messageApi, canViewDetails]);

  const filtered = useMemo(
    () =>
      data.filter((p) => {
        if (search) {
          const q = search.toLowerCase();
          if (
            !p.name?.toLowerCase().includes(q) &&
            !p.division?.toLowerCase().includes(q) &&
            !p.embId?.toLowerCase().includes(q)
          )
            return false;
        }
        if (typeFilter.length && !typeFilter.includes(p.employeeType))
          return false;
        if (statusFilter.length && !statusFilter.includes(p.status))
          return false;
        return true;
      }),
    [data, search, typeFilter, statusFilter],
  );

  const statCounts = useMemo(
    () => ({
      active: data.filter((p) => p.status === "Active").length,
      resigned: data.filter((p) => p.status === "Resigned").length,
      cos: data.filter((p) => p.employeeType === "COS").length,
      total: data.length,
    }),
    [data],
  );

  const columns = [
    {
      title: "EMB ID No.",
      dataIndex: "embId",
      key: "embId",
      defaultSortOrder: "ascend",
      sorter: (a, b) => (a.embId || "").localeCompare(b.embId || "", undefined, { numeric: true }),
      render: (v) => (
        <Text code style={{ fontSize: 13 }}>
          {v || "—"}
        </Text>
      ),
    },
    {
      title: "Name",
      dataIndex: "name",
      key: "name",
      sorter: (a, b) => a.name.localeCompare(b.name),
      render: (v) => <Text strong style={{ fontSize: 12 }}>{v}</Text>,
    },
    {
      title: "Employee Type",
      dataIndex: "employeeType",
      key: "employeeType",
      filters: EMPLOYEE_TYPES.map((t) => ({ text: t, value: t })),
      onFilter: (val, rec) => rec.employeeType === val,
      render: (v) => <Tag color={v === "COS" ? "orange" : "blue"} style={{ fontSize: 11 }}>{v}</Tag>,
    },
    {
      title: "Division",
      dataIndex: "division",
      key: "division",
      sorter: (a, b) => (a.division || "").localeCompare(b.division || ""),
      filters: [...new Set(data.map((p) => p.division).filter(Boolean))].map(
        (d) => ({ text: d, value: d }),
      ),
      onFilter: (val, rec) => rec.division === val,
      render: (v) => <Text style={{ fontSize: 12 }}>{v || "Unassigned"}</Text>,
    },
    {
      title: "Section",
      dataIndex: "section",
      key: "section",
      responsive: ["lg"],
      render: (v) => <Text style={{ fontSize: 12 }}>{v || "—"}</Text>,
    },
    {
      title: "Status",
      dataIndex: "status",
      key: "status",
      filters: EMP_STATUSES.map((s) => ({ text: s, value: s })),
      onFilter: (val, rec) => rec.status === val,
      render: (v) => (
        <Tag color={v === "Active" ? "success" : "red"} style={{ fontSize: 11 }}>{v}</Tag>
      ),
    },
    canViewDetails && {
      title: "Actions",
      key: "actions",
      fixed: "right",
      width: 70,
      render: (_, rec) => (
        <Tooltip title="View HRPMS record">
          <Button size="small" icon={<EyeOutlined />} onClick={() => handleView(rec)} />
        </Tooltip>
      ),
    },
  ].filter(Boolean);

  return (
    <>
      {ctxHolder}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 8,
          marginBottom: 12,
        }}
      >
        <Space wrap>
          {canSyncHrpms && (
            <Button
              size="small"
              icon={<SyncOutlined spin={syncing} />}
              loading={syncing}
              onClick={handleSync}
            >
              Refresh HRPMS Employees
            </Button>
          )}
        </Space>
      </div>

      <Row gutter={[8, 8]} style={{ marginBottom: 12 }}>
        {[
          { label: "Active", count: statCounts.active, color: "#52c41a" },
          { label: "Resigned", count: statCounts.resigned, color: "#ff4d4f" },
          { label: "COS", count: statCounts.cos, color: "#fa8c16" },
          { label: "Total", count: statCounts.total },
        ].map((s, i) => (
          <Col xs={12} sm={6} key={s.label}>
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: i * 0.06 }}
            >
              <Card size="small" style={{ textAlign: "center", fontSize: 12 }}>
                {loading ? (
                  <Skeleton
                    active
                    paragraph={false}
                    title={{ width: "50%", style: { margin: "0 auto" } }}
                  />
                ) : (
                  <>
                    <div
                      style={{
                        fontSize: 26,
                        fontWeight: 700,
                        color: s.color,
                        lineHeight: 1.2,
                      }}
                    >
                      {s.count}
                    </div>
                    <Text type="secondary" style={{ fontSize: 12 }}>
                      {s.label}
                    </Text>
                  </>
                )}
              </Card>
            </motion.div>
          </Col>
        ))}
      </Row>

      <Card size="small" style={{ marginBottom: 12 }}>
        <Space wrap>
          <Input
            size="small"
            prefix={<SearchOutlined />}
            placeholder="Search name, EMB ID, division..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            allowClear
            style={{ width: 280 }}
          />
          <Select
            size="small"
            mode="multiple"
            placeholder="Employee Type"
            allowClear
            style={{ minWidth: 170 }}
            value={typeFilter}
            onChange={setTypeFilter}
            options={[
              { label: "COS", value: "COS" },
              { label: "Regular", value: "Regular" },
            ]}
          />
          <Select
            size="small"
            mode="multiple"
            placeholder="Status"
            allowClear
            style={{ minWidth: 150 }}
            value={statusFilter}
            onChange={setStatusFilter}
            options={EMP_STATUSES.map((s) => ({ label: s, value: s }))}
          />
          <Button
            size="small"
            icon={<ReloadOutlined />}
            onClick={() => {
              setSearch("");
              setTypeFilter([]);
              setStatusFilter([]);
            }}
          >
            Clear
          </Button>
        </Space>
      </Card>

      <Tabs
        className="iis-accounts-tabs"
        onChange={(key) => { if (key === 'resigned-employees') loadMonitoringData(); }}
        items={[
          {
            key: 'employees',
            label: 'HRPMS Employees',
            children: (
              <Card size="small" style={{ fontSize: 12 }}>
                {loading ? (
                  <Skeleton active paragraph={{ rows: 8 }} />
                ) : (
                  <Table
                    className="iis-accounts-table"
                    dataSource={filtered}
                    columns={columns}
                    rowKey="_id"
                    scroll={{ x: 900 }}
                    size="small"
                    locale={{
                      emptyText: (
                        <div style={{ textAlign: "center", padding: "40px 0" }}>
                          <Title level={5} style={{ margin: "0 0 8px", fontSize: 14 }}>
                            No HRPMS Employee Records
                          </Title>
                          <Text type="secondary" style={{ fontSize: 12 }}>
                            Refresh from HRPMS to load employee records.
                          </Text>
                        </div>
                      ),
                    }}
                    pagination={{
                      current: personnelPagination.current,
                      pageSize: personnelPagination.pageSize,
                      showSizeChanger: true,
                      pageSizeOptions: ["10", "20", "50", "100", "200"],
                      showTotal: (total, range) => `${range[0]}-${range[1]} of ${total} employees`,
                      onChange: (current, pageSize) =>
                        setPersonnelPagination({ current, pageSize }),
                      onShowSizeChange: (_current, pageSize) =>
                        setPersonnelPagination({ current: 1, pageSize }),
                    }}
                    onChange={(nextPagination) =>
                      setPersonnelPagination({
                        current: nextPagination.current || 1,
                        pageSize: nextPagination.pageSize || personnelPagination.pageSize,
                      })
                    }
                    components={{
                      body: {
                        row: ({ children, ...props }) => (
                          <motion.tr
                            {...props}
                            initial={{ opacity: 0, y: 6 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ duration: 0.18 }}
                          >
                            {children}
                          </motion.tr>
                        ),
                      },
                    }}
                  />
                )}
              </Card>
            ),
          },
          {
            key: 'resigned-employees',
            label: 'Resigned Employees',
            children: (
              <ResignedEmployeesTable
                rows={resignedWithIIS}
                loading={loading}
                canViewDetails={canViewDetails}
                onView={handleView}
                extraColumns={accountsExtraColumns}
              />
            ),
          },
        ]}
      />

      <EmployeeDetailsModal
        open={detailsOpen}
        loading={detailsLoading}
        data={detailsData}
        onClose={() => {
          setDetailsOpen(false);
          setDetailsData(null);
        }}
      />
    </>
  );
}

/* ═══════════════════════════════════════════════════════════════════
   PAGE ROOT
═══════════════════════════════════════════════════════════════════ */
export default function IISAccountsPage() {
  return (
    <motion.div
      className="page-container"
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3 }}
    >
      <div className="page-header" style={{ marginBottom: 0 }}>
        <div>
          <Title level={4} style={{ margin: 0, fontSize: 16 }}>
            IIS Accounts
          </Title>
          <Text type="secondary" style={{ fontSize: 12 }}>HRPMS employee accounts and personnel records</Text>
        </div>
      </div>
      <div style={{ marginTop: 12, fontSize: 12 }}>
        <PersonnelTab />
      </div>
    </motion.div>
  );
}
