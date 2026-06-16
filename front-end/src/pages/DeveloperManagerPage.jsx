import {
  CheckCircleOutlined,
  CloseCircleOutlined,
  DatabaseOutlined,
  DeleteOutlined,
  DownloadOutlined,
  EditOutlined,
  FileTextOutlined,
  FilterOutlined,
  HddOutlined,
  InfoCircleOutlined,
  LockOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  PlusOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
  SearchOutlined,
  StopOutlined,
  SyncOutlined,
  UserOutlined,
} from "@ant-design/icons";
import {
  Alert,
  Avatar,
  Badge,
  Button,
  Card,
  Checkbox,
  Col,
  Collapse,
  DatePicker,
  Descriptions,
  Divider,
  Flex,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Progress,
  Select,
  Skeleton,
  Space,
  Statistic,
  Switch,
  Table,
  Tag,
  Tooltip,
  Row,
  Typography,
} from "antd";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import Swal from "sweetalert2";
import { useAuth } from "../context/useAuth.js";
import { addAppNotification } from "../utils/appNotifications.js";
import {
  adminApi,
  getApiMessage,
  personnelApi,
  transactionApi,
} from "../services/api.js";
import {
  ACCESS_FEATURES,
  ACCESS_LEVELS,
  getEffectiveAccessPolicy,
  normalizeAccessLevel,
} from "../utils/accessPolicy.js";

const { Title, Text } = Typography;

const formatBytes = (value = 0) => {
  const bytes = Number(value) || 0;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};

const collectSnapshotDateKeys = (rows = []) => {
  const keys = new Set();
  rows.forEach((row) => {
    const date = row?.summary_date || row?.summaryDate || row?.created_at;
    const parsed = date ? new Date(date) : null;
    if (parsed && !Number.isNaN(parsed.getTime())) keys.add(parsed.toISOString().slice(0, 10));
  });
  return [...keys].sort();
};

const findJsonUploadConflicts = (incomingFiles, fileDetails = [], intent = {}) => {
  const targetFileName = String(intent.targetFileName || "").trim();
  const conflicts = [];
  incomingFiles.forEach((file) => {
    const sameName = fileDetails.find((item) => item.fileName === file.fileName);
    if (sameName && sameName.fileName !== targetFileName) {
      conflicts.push({ type: "file-name", fileName: file.fileName, existingFile: sameName.fileName });
    }
    fileDetails.forEach((existingFile) => {
      if (existingFile.fileName === targetFileName) return;
      const overlappingDates = file.snapshotDateKeys.filter((dateKey) => (existingFile.snapshotDateKeys || []).includes(dateKey));
      if (overlappingDates.length > 0) {
        conflicts.push({
          type: "snapshot-date",
          fileName: file.fileName,
          existingFile: existingFile.fileName,
          dates: overlappingDates,
        });
      }
    });
  });
  return conflicts;
};

const conflictMessage = (conflicts = []) => conflicts.map((conflict) => {
  if (conflict.type === "file-name") {
    return `File name conflict: ${conflict.fileName} already exists.`;
  }
  return `Date conflict: ${conflict.fileName} overlaps ${conflict.existingFile} on ${conflict.dates.join(", ")}.`;
}).join("\n");

const buildConflictRows = (conflicts = []) => conflicts.map((conflict, index) => ({
  key: `${conflict.type}-${conflict.fileName}-${conflict.existingFile || index}`,
  type: conflict.type,
  fileName: conflict.fileName,
  existingFile: conflict.existingFile || "—",
  dates: conflict.dates || [],
}));

const initials = (name = "") =>
  name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase() || "U";

const normalizePreviewKey = (value = "") =>
  String(value)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

const pickPreviewValue = (row = {}, index, aliases = []) => {
  const direct = row[`Column ${index + 1}`] ?? row[String(index)] ?? row[index];
  if (direct !== undefined && direct !== null && direct !== "")
    return String(direct).trim();

  const entries = Object.entries(row).map(([key, value]) => [
    normalizePreviewKey(key),
    value,
  ]);
  const normalizedAliases = aliases.map(normalizePreviewKey);
  const match = entries.find(([key]) =>
    normalizedAliases.some((alias) => key === alias || key.includes(alias)),
  );
  if (match?.[1] !== undefined && match[1] !== null)
    return String(match[1]).trim();

  const fallback = Object.values(row)[index];
  return fallback === undefined || fallback === null
    ? ""
    : String(fallback).trim();
};

const mapIisPreviewRows = (rows = []) =>
  rows.map((row, index) => ({
    _id: `live-iis-${index}`,
    iisNo: pickPreviewValue(row, 0, [
      "iis no",
      "iis no.",
      "iis number",
      "transaction no",
    ]),
    companyDetails: pickPreviewValue(row, 1, [
      "company",
      "company details",
      "company name",
    ]),
    transactionDetails: pickPreviewValue(row, 2, [
      "transaction",
      "transaction details",
      "subject",
    ]),
    sender: pickPreviewValue(row, 3, ["sender", "from", "name of sender"]),
    receiver: pickPreviewValue(row, 4, ["receiver", "to", "name of receiver"]),
    startDate: pickPreviewValue(row, 5, [
      "start date",
      "date started",
      "started",
    ]),
    workingDaysProcessed: pickPreviewValue(row, 6, [
      "working days",
      "total no of working days processed",
    ]),
    dateLastActed: pickPreviewValue(row, 7, ["date last acted", "last acted"]),
    daysFromLastActed: pickPreviewValue(row, 8, [
      "days from last acted",
      "no of days from last acted",
    ]),
    action: pickPreviewValue(row, 9, ["action", "action taken"]),
    remarks: pickPreviewValue(row, 10, ["remarks", "notes"]),
    rawColumns: Object.values(row).map((value) => String(value ?? "")),
    firstSeenAt: null,
    lastSyncedAt: null,
    source: "live-preview",
  }));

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
      Swal.fire("Error", getApiMessage(e), "error");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const formatUptime = (s) => {
    const d = Math.floor(s / 86400);
    const h = Math.floor((s % 86400) / 3600);
    const m = Math.floor((s % 3600) / 60);
    return `${d}d ${h}h ${m}m`;
  };

  return (
    <Card
      size="small"
      extra={
        <Button
          size="small"
          icon={<ReloadOutlined />}
          loading={loading}
          onClick={load}
        >
          Refresh
        </Button>
      }
    >
      {data && (
        <Descriptions bordered size="small" column={{ xs: 1, sm: 2 }}>
          <Descriptions.Item label="Uptime">
            {formatUptime(data.uptimeSeconds)}
          </Descriptions.Item>
          <Descriptions.Item label="Node Version">
            {data.nodeVersion}
          </Descriptions.Item>
          <Descriptions.Item label="Platform">
            {data.platform}
          </Descriptions.Item>
          <Descriptions.Item label="Environment">
            {data.environment}
          </Descriptions.Item>
          <Descriptions.Item label="Heap Used">
            {Math.round(data.memoryMB?.heapUsed || 0)} MB
          </Descriptions.Item>
          <Descriptions.Item label="Heap Total">
            {Math.round(data.memoryMB?.heapTotal || 0)} MB
          </Descriptions.Item>
          <Descriptions.Item label="RSS">
            {Math.round(data.memoryMB?.rss || 0)} MB
          </Descriptions.Item>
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
      Swal.fire("Error", getApiMessage(e), "error");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const stateLabel = (s) =>
    s === 1 ? (
      <Tag color="green">
        <CheckCircleOutlined /> Connected
      </Tag>
    ) : (
      <Tag color="red">
        <CloseCircleOutlined /> Disconnected
      </Tag>
    );

  return (
    <Card
      size="small"
      extra={
        <Button
          size="small"
          icon={<ReloadOutlined />}
          loading={loading}
          onClick={load}
        >
          Refresh
        </Button>
      }
    >
      {data && (
        <Descriptions bordered size="small" column={{ xs: 1, sm: 2 }}>
          <Descriptions.Item label="State">
            {stateLabel(data.state)}
          </Descriptions.Item>
          <Descriptions.Item label="Database">{data.dbName}</Descriptions.Item>
          <Descriptions.Item label="Collections">
            {data.stats?.collections}
          </Descriptions.Item>
          <Descriptions.Item label="Documents">
            {data.stats?.objects?.toLocaleString()}
          </Descriptions.Item>
          <Descriptions.Item label="Data Size">
            {Math.round((data.stats?.dataSize || 0) / 1024 / 1024)} MB
          </Descriptions.Item>
          <Descriptions.Item label="Storage Size">
            {Math.round((data.stats?.storageSize || 0) / 1024 / 1024)} MB
          </Descriptions.Item>
          <Descriptions.Item label="Users">
            {data.counts?.users}
          </Descriptions.Item>
          <Descriptions.Item label="Logs">
            {data.counts?.logs?.toLocaleString()}
          </Descriptions.Item>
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
  const [sourceConfig, setSourceConfig] = useState({
    mode: "excel",
    label: "Excel Uploading",
  });
  const [sourceSaving, setSourceSaving] = useState(false);
  const [jsonInfo, setJsonInfo] = useState(null);
  const [jsonUploadLoading, setJsonUploadLoading] = useState(false);
  const jsonUploadInputRef = useRef(null);
  const [jsonUploadIntent, setJsonUploadIntent] = useState({ mode: "add", targetFileName: "" });
  const [jsonUploadPreview, setJsonUploadPreview] = useState(null);
  const [jsonFilePreview, setJsonFilePreview] = useState(null);
  const [jsonFilePreviewLoading, setJsonFilePreviewLoading] = useState(false);
  const [backupOptions, setBackupOptions] = useState({
    collections: [
      "users",
      "logs",
      "iisPersonnel",
      "iisTransactions",
      "iisDataApi",
      "systemConfigs",
    ],
    logLimit: 5000,
  });
  const backupCollections = [
    { label: "Users", value: "users" },
    { label: "App Logs", value: "logs" },
    { label: "IIS Personnel", value: "iisPersonnel" },
    { label: "IIS Transactions", value: "iisTransactions" },
    { label: "IIS Data API Backup", value: "iisDataApi" },
    { label: "System Configs", value: "systemConfigs" },
  ];
  const allBackupCollectionKeys = backupCollections.map(
    (collection) => collection.value,
  );
  const selectedBackupCount = backupOptions.collections.length;
  const allBackupCollectionsSelected =
    selectedBackupCount === backupCollections.length;
  const someBackupCollectionsSelected =
    selectedBackupCount > 0 && !allBackupCollectionsSelected;

  const loadJsonInfo = useCallback(async () => {
    try {
      const res = await transactionApi.getJsonSourceInfo();
      setJsonInfo(res.data || null);
      return res.data || null;
    } catch {
      setJsonInfo(null);
      return null;
    }
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [appRes, dbRes, sourceRes] = await Promise.all([
        adminApi.getAppStatus(),
        adminApi.getDbStatus(),
        transactionApi.getSourceConfig(),
      ]);
      setApp(appRes.data);
      setDb(dbRes.data);
      setSourceConfig(
        sourceRes.data || { mode: "excel", label: "Excel Uploading" },
      );
      await loadJsonInfo();
    } catch (e) {
      Swal.fire("Error", getApiMessage(e), "error");
    } finally {
      setLoading(false);
    }
  }, [loadJsonInfo]);

  useEffect(() => {
    load();
  }, [load]);

  const formatUptime = (s = 0) => {
    const d = Math.floor(s / 86400);
    const h = Math.floor((s % 86400) / 3600);
    const m = Math.floor((s % 3600) / 60);
    return `${d}d ${h}h ${m}m`;
  };
  const stateLabel = (s) =>
    s === 1 ? (
      <Tag color="green">
        <CheckCircleOutlined /> Connected
      </Tag>
    ) : (
      <Tag color="red">
        <CloseCircleOutlined /> Disconnected
      </Tag>
    );

  const metricCards =
    app && db
      ? [
          {
            label: "Database State",
            value: stateLabel(db.state),
            accent: "#52c41a",
          },
          { label: "Database", value: db.dbName || "—" },
          { label: "Collections", value: db.stats?.collections ?? "—" },
          {
            label: "Documents",
            value: db.stats?.objects?.toLocaleString() ?? "—",
          },
          {
            label: "Data Size",
            value: `${Math.round((db.stats?.dataSize || 0) / 1024 / 1024)} MB`,
          },
          {
            label: "Storage Size",
            value: `${Math.round((db.stats?.storageSize || 0) / 1024 / 1024)} MB`,
          },
          {
            label: "Uptime",
            value: formatUptime(app.uptimeSeconds),
            accent: "#1677ff",
          },
          { label: "Node Version", value: app.nodeVersion || "—" },
          { label: "Environment", value: app.environment || "—" },
          {
            label: "Heap Used",
            value: `${Math.round(app.memoryMB?.heapUsed || 0)} MB`,
          },
          { label: "Users", value: db.counts?.users ?? "—" },
          { label: "Logs", value: db.counts?.logs?.toLocaleString() ?? "—" },
        ]
      : [];

  const downloadBackup = async (format) => {
    setBackupLoading(format);
    try {
      const res = await adminApi.backup(format, backupOptions);
      const url = URL.createObjectURL(res.data);
      const link = document.createElement("a");
      link.href = url;
      link.download = `embr3-backup-${new Date().toISOString().replace(/[:.]/g, "-")}.${format}`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      Swal.fire("Error", getApiMessage(e), "error");
    } finally {
      setBackupLoading(null);
    }
  };

  const saveSourceMode = async (mode) => {
    setSourceSaving(true);
    try {
      const { data } = await transactionApi.saveSourceConfig(mode);
      setSourceConfig(data);
      window.dispatchEvent(
        new CustomEvent("embr3:monitoring-source-changed", { detail: data }),
      );
      Swal.fire(
        "Saved",
        `Data Monitoring Source set to ${data.label}.`,
        "success",
      );
    } catch (e) {
      Swal.fire("Error", getApiMessage(e), "error");
    } finally {
      setSourceSaving(false);
    }
  };

  const openJsonFilePicker = (mode = "add", targetFileName = "") => {
    setJsonUploadIntent({ mode, targetFileName });
    jsonUploadInputRef.current?.click();
  };

  const closeJsonUploadPreview = () => {
    if (jsonUploadLoading) return;
    setJsonUploadPreview(null);
    setJsonUploadIntent({ mode: "add", targetFileName: "" });
  };

  const submitJsonUpload = async ({ files, conflicts, mode, targetFileName }) => {
    setJsonUploadLoading(true);
    try {
      const payloadFiles = files.map(({ fileName, rows }) => ({ fileName, rows }));
      const { data } = await transactionApi.uploadJsonSourceFiles(payloadFiles, {
        replaceFileName: mode === "replace" ? targetFileName : "",
        allowDateOverwrite: conflicts.length > 0,
      });
      setJsonInfo(data.sourceInfo || null);
      setJsonUploadPreview(null);
      setJsonUploadIntent({ mode: "add", targetFileName: "" });
      Swal.fire(
        "Uploaded",
        `${(data.savedFiles || []).length} JSON file(s) ${mode === "replace" ? "replaced" : "were added to"} the Override DB Connection source.`,
        "success",
      );
    } catch (error) {
      Swal.fire("Error", getApiMessage(error, error.message), "error");
    } finally {
      setJsonUploadLoading(false);
    }
  };

  const handleJsonFileUpload = async (event) => {
    const selectedFiles = Array.from(event.target.files || []);
    event.target.value = "";
    if (selectedFiles.length === 0) return;

    if (jsonUploadIntent.mode === "replace" && selectedFiles.length !== 1) {
      Swal.fire("Error", "Replacing a JSON snapshot requires exactly one file.", "error");
      return;
    }

    setJsonUploadLoading(true);
    try {
      const files = await Promise.all(
        selectedFiles.map(async (file) => {
          const rawText = await file.text();
          let rows;
          try {
            rows = JSON.parse(rawText);
          } catch {
            throw new Error(`${file.name} is not valid JSON.`);
          }
          if (!Array.isArray(rows)) {
            throw new Error(`${file.name} must contain a JSON array.`);
          }
          return { fileName: file.name, rows, snapshotDateKeys: collectSnapshotDateKeys(rows) };
        }),
      );

      const localConflicts = findJsonUploadConflicts(files, jsonInfo?.fileDetails || [], jsonUploadIntent);
      setJsonUploadPreview({
        files,
        conflicts: localConflicts,
        mode: jsonUploadIntent.mode,
        targetFileName: jsonUploadIntent.targetFileName,
      });
    } catch (error) {
      Swal.fire("Error", getApiMessage(error, error.message), "error");
    } finally {
      setJsonUploadLoading(false);
    }
  };

  const handleDeleteJsonFile = async (fileName) => {
    try {
      const { data } = await transactionApi.deleteJsonSourceFile(fileName);
      setJsonInfo(data.sourceInfo || null);
      Swal.fire("Deleted", `${data.deletedFile} was removed from the JSON source.`, "success");
    } catch (error) {
      Swal.fire("Error", getApiMessage(error), "error");
    }
  };

  const handleDownloadJsonFile = async (fileName) => {
    try {
      const res = await transactionApi.downloadJsonSourceFile(fileName);
      const url = URL.createObjectURL(res.data);
      const link = document.createElement("a");
      link.href = url;
      link.download = fileName;
      link.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      Swal.fire("Error", getApiMessage(error), "error");
    }
  };

  const handleOpenJsonFilePreview = async (fileName) => {
    setJsonFilePreviewLoading(true);
    try {
      const { data } = await transactionApi.getJsonSourceFilePreview(fileName, 12);
      setJsonFilePreview(data || null);
    } catch (error) {
      Swal.fire("Error", getApiMessage(error), "error");
    } finally {
      setJsonFilePreviewLoading(false);
    }
  };

  return (
    <Flex vertical gap={12} style={{ width: "100%" }}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 8,
        }}
      >
        <Text strong style={{ fontSize: 13 }}>
          System &amp; Database Overview
        </Text>
        <Button
          size="small"
          icon={<ReloadOutlined />}
          loading={loading}
          onClick={load}
        >
          Refresh
        </Button>
      </div>
      {!app || !db ? (
        <Card size="small">
          <Skeleton active paragraph={{ rows: 4 }} />
        </Card>
      ) : (
        <Row gutter={[10, 10]}>
          {metricCards.map((item) => (
            <Col xs={24} sm={12} lg={8} xl={6} key={item.label}>
              <Card size="small" className="developer-metric-card">
                <Text type="secondary" style={{ fontSize: 11 }}>
                  {item.label}
                </Text>
                <div
                  style={{
                    color: item.accent,
                    fontSize: 18,
                    fontWeight: 700,
                    lineHeight: 1.4,
                    marginTop: 4,
                  }}
                >
                  {item.value}
                </div>
              </Card>
            </Col>
          ))}
        </Row>
      )}
      <Card
        size="small"
        title={<Text style={{ fontSize: 12 }}>Data Monitoring Source</Text>}
      >
        <Flex vertical gap={10} style={{ width: "100%" }}>
          <Space wrap align="center">
            <Select
              size="small"
              value={sourceConfig.mode || "excel"}
              loading={sourceSaving}
              disabled={sourceSaving}
              style={{ width: 260 }}
              onChange={saveSourceMode}
              options={[
                { value: "excel", label: "Stored Monitoring Data" },
                { value: "iis", label: "IIS Transaction Monitoring" },
                { value: "json", label: "Override DB Connection (JSON)" },
              ]}
            />
            <Tag
              color={
                sourceConfig.mode === "iis"
                  ? "processing"
                  : sourceConfig.mode === "json"
                    ? "purple"
                    : "success"
              }
            >
              {sourceConfig.label || "Excel Uploading"}
            </Tag>
          </Space>
          <Text type="secondary" style={{ fontSize: 11 }}>
            {sourceConfig.mode === "iis"
              ? "Upload controls are disabled. Latest transaction data is fetched from IIS Transaction Monitoring."
              : sourceConfig.mode === "json"
                ? "Upload controls and the Transactions submenu are disabled. The dashboard and IIS Data Management are loaded from the merged JSON files."
                : "The dashboard uses stored monitoring summaries and transaction records."}
          </Text>
          {sourceConfig.updatedAt && (
            <Text type="secondary" style={{ fontSize: 10 }}>
              Updated {new Date(sourceConfig.updatedAt).toLocaleString()} by{" "}
              {sourceConfig.updatedBy || "system"}
            </Text>
          )}
        </Flex>
      </Card>
      <Card
        size="small"
        title={
          <Space size={6}>
            <HddOutlined />
            <Text style={{ fontSize: 12 }}>Override DB Connection</Text>
          </Space>
        }
        className="developer-override-card"
        extra={
          <Tag color={sourceConfig.mode === "json" ? "purple" : "default"}>
            {sourceConfig.mode === "json" ? "Active" : "Inactive"}
          </Tag>
        }
      >
        <Flex vertical gap={10} style={{ width: "100%" }}>
          <input
            ref={jsonUploadInputRef}
            type="file"
            accept=".json,application/json"
            multiple
            style={{ display: "none" }}
            onChange={handleJsonFileUpload}
          />
          <Text type="secondary" style={{ fontSize: 11 }}>
            Loads the merged inbox-summary JSON files in{" "}
            <Text code style={{ fontSize: 10 }}>
              server/data
            </Text>{" "}
            as the active data source. Past stored data is retained and restored
            when you switch back.
          </Text>
          {jsonInfo ? (
            <>
              <Descriptions
                size="small"
                column={{ xs: 1, sm: 2 }}
                bordered
                styles={{ label: { fontSize: 11 }, content: { fontSize: 11 } }}
              >
                <Descriptions.Item label="Merged Files">
                  {(jsonInfo.files || []).length
                    ? jsonInfo.files.join(", ")
                    : "—"}
                </Descriptions.Item>
                <Descriptions.Item label="Records">
                  {(jsonInfo.recordCount ?? 0).toLocaleString()}
                </Descriptions.Item>
                <Descriptions.Item label="Personnel">
                  {(jsonInfo.employeeCount ?? 0).toLocaleString()}
                </Descriptions.Item>
                <Descriptions.Item label="Total Pending">
                  {(jsonInfo.totalPending ?? 0).toLocaleString()}
                </Descriptions.Item>
                <Descriptions.Item label="Mongo Backup">
                  {jsonInfo.backup?.collection || "iis_data_api"}
                </Descriptions.Item>
                <Descriptions.Item label="Backed Up Rows">
                  {(jsonInfo.backup?.synced ?? 0).toLocaleString()}
                </Descriptions.Item>
                <Descriptions.Item label="Snapshot Dates" span={2}>
                  {(jsonInfo.snapshotDates || []).length
                    ? jsonInfo.snapshotDates
                        .map((snapshot) => snapshot.label)
                        .join("  •  ")
                    : "—"}
                </Descriptions.Item>
                <Descriptions.Item label="Last Backup Sync" span={2}>
                  {jsonInfo.backup?.syncedAt
                    ? new Date(jsonInfo.backup.syncedAt).toLocaleString()
                    : (jsonInfo.backup?.error || "—")}
                </Descriptions.Item>
              </Descriptions>
              <Table
                size="small"
                pagination={false}
                rowKey="fileName"
                dataSource={jsonInfo.fileDetails || []}
                scroll={{ x: 780 }}
                style={{ fontSize: 11 }}
                columns={[
                  {
                    title: "Snapshot File",
                    key: "fileName",
                    width: 220,
                    render: (_, row) => (
                      <Space size={6} wrap>
                        <Text style={{ fontSize: 11 }}>{row.fileName}</Text>
                        {row.isProtectedSeed ? (
                          <Tag color="gold" style={{ fontSize: 10, marginInlineEnd: 0 }}>Protected Seed</Tag>
                        ) : (
                          <Tag color="blue" style={{ fontSize: 10, marginInlineEnd: 0 }}>Uploaded</Tag>
                        )}
                      </Space>
                    ),
                  },
                  {
                    title: "Rows",
                    dataIndex: "rowCount",
                    key: "rowCount",
                    width: 90,
                    align: "right",
                    render: (value) => <Text style={{ fontSize: 11 }}>{(value ?? 0).toLocaleString()}</Text>,
                  },
                  {
                    title: "Snapshot Dates",
                    key: "snapshotDates",
                    render: (_, row) => <Text style={{ fontSize: 11 }}>{(row.snapshotDates || []).length
                      ? row.snapshotDates.map((entry) => entry.label).join(" • ")
                      : "—"}</Text>,
                  },
                  {
                    title: "Size",
                    dataIndex: "sizeBytes",
                    key: "sizeBytes",
                    width: 90,
                    align: "right",
                    render: (value) => <Text style={{ fontSize: 11 }}>{formatBytes(value)}</Text>,
                  },
                  {
                    title: "Updated",
                    dataIndex: "modifiedAt",
                    key: "modifiedAt",
                    width: 160,
                    render: (value) => <Text style={{ fontSize: 11 }}>{value ? new Date(value).toLocaleString() : "—"}</Text>,
                  },
                  {
                    title: "Actions",
                    key: "actions",
                    width: 240,
                    render: (_, row) => (
                      <Space size={6} wrap>
                        <Button
                          size="small"
                          style={{ fontSize: 11, paddingInline: 8 }}
                          icon={<FileTextOutlined />}
                          loading={jsonFilePreviewLoading && jsonFilePreview?.file?.fileName === row.fileName}
                          onClick={() => handleOpenJsonFilePreview(row.fileName)}
                        >
                          View
                        </Button>
                        <Button
                          size="small"
                          style={{ fontSize: 11, paddingInline: 8 }}
                          icon={<DownloadOutlined />}
                          onClick={() => handleDownloadJsonFile(row.fileName)}
                        >
                          Download
                        </Button>
                        <Button
                          size="small"
                          style={{ fontSize: 11, paddingInline: 8 }}
                          icon={<EditOutlined />}
                          disabled={row.isProtectedSeed}
                          loading={jsonUploadLoading && jsonUploadIntent.targetFileName === row.fileName}
                          onClick={() => openJsonFilePicker("replace", row.fileName)}
                        >
                          Replace
                        </Button>
                        <Popconfirm
                          title="Delete JSON snapshot?"
                          description={`Remove ${row.fileName} from the merged JSON source?`}
                          okText="Delete"
                          okButtonProps={{ danger: true }}
                          disabled={row.isProtectedSeed}
                          onConfirm={() => handleDeleteJsonFile(row.fileName)}
                        >
                          <Tooltip title={row.isProtectedSeed ? "Seed files are protected and cannot be deleted." : "Delete this uploaded snapshot file."}>
                            <Button
                              size="small"
                              danger
                              style={{ fontSize: 11, paddingInline: 8 }}
                              disabled={row.isProtectedSeed}
                              icon={<DeleteOutlined />}
                            >
                              Delete
                            </Button>
                          </Tooltip>
                        </Popconfirm>
                      </Space>
                    ),
                  },
                ]}
              />
            </>
          ) : (
            <Text type="secondary" style={{ fontSize: 11 }}>
              No JSON source files were found in the data folder.
            </Text>
          )}
          <Space wrap>
            <Button
              size="small"
              icon={<PlusOutlined />}
              loading={jsonUploadLoading}
              onClick={() => openJsonFilePicker("add")}
            >
              Upload JSON Files
            </Button>
            {sourceConfig.mode === "json" ? (
              <Button
                size="small"
                danger
                icon={<StopOutlined />}
                loading={sourceSaving}
                onClick={() => saveSourceMode("excel")}
              >
                Deactivate Override
              </Button>
            ) : (
              <Button
                size="small"
                type="primary"
                icon={<DatabaseOutlined />}
                loading={sourceSaving}
                disabled={!jsonInfo || !(jsonInfo.recordCount > 0)}
                onClick={() => saveSourceMode("json")}
              >
                Activate JSON Source
              </Button>
            )}
          </Space>
        </Flex>
      </Card>
      <Modal
        open={Boolean(jsonUploadPreview)}
        title={jsonUploadPreview?.mode === "replace" ? "Preview JSON Snapshot Replacement" : "Preview JSON Snapshot Upload"}
        onCancel={closeJsonUploadPreview}
        destroyOnHidden
        width={900}
        footer={[
          <Button key="cancel" onClick={closeJsonUploadPreview} disabled={jsonUploadLoading}>
            Cancel
          </Button>,
          <Button
            key="confirm"
            type="primary"
            loading={jsonUploadLoading}
            onClick={() => jsonUploadPreview && submitJsonUpload(jsonUploadPreview)}
          >
            {jsonUploadPreview?.conflicts?.length ? "Confirm Overwrite" : "Confirm Upload"}
          </Button>,
        ]}
      >
        {jsonUploadPreview && (
          <Flex vertical gap={12}>
            <Alert
              type={jsonUploadPreview.conflicts.length ? "warning" : "info"}
              showIcon
              message={jsonUploadPreview.mode === "replace"
                ? `This will replace ${jsonUploadPreview.targetFileName}.`
                : "These JSON snapshot files will be added to the Override DB Connection source."}
              description={jsonUploadPreview.conflicts.length
                ? "Detected overlapping snapshot dates or file names. Confirming will overwrite the existing snapshot coverage."
                : "No duplicate snapshot dates were detected against the current file inventory."}
            />
            <Table
              size="small"
              pagination={false}
              rowKey="fileName"
              dataSource={jsonUploadPreview.files}
              columns={[
                {
                  title: "Uploaded File",
                  dataIndex: "fileName",
                  key: "fileName",
                },
                {
                  title: "Rows",
                  key: "rows",
                  width: 90,
                  align: "right",
                  render: (_, row) => (row.rows || []).length.toLocaleString(),
                },
                {
                  title: "Detected Snapshot Dates",
                  key: "snapshotDateKeys",
                  render: (_, row) => row.snapshotDateKeys.length
                    ? row.snapshotDateKeys.join(" • ")
                    : "—",
                },
              ]}
            />
            {jsonUploadPreview.conflicts.length > 0 && (
              <Table
                size="small"
                pagination={false}
                rowKey="key"
                dataSource={buildConflictRows(jsonUploadPreview.conflicts)}
                columns={[
                  {
                    title: "Conflict Type",
                    dataIndex: "type",
                    key: "type",
                    width: 130,
                    render: (value) => value === "file-name" ? "File Name" : "Snapshot Date",
                  },
                  {
                    title: "Incoming File",
                    dataIndex: "fileName",
                    key: "fileName",
                  },
                  {
                    title: "Existing File",
                    dataIndex: "existingFile",
                    key: "existingFile",
                  },
                  {
                    title: "Overlapping Dates",
                    key: "dates",
                    render: (_, row) => row.dates.length ? row.dates.join(" • ") : "—",
                  },
                ]}
              />
            )}
          </Flex>
        )}
      </Modal>
      <Modal
        open={Boolean(jsonFilePreview)}
        title={jsonFilePreview?.file?.fileName || "JSON Preview"}
        onCancel={() => setJsonFilePreview(null)}
        footer={<Button onClick={() => setJsonFilePreview(null)}>Close</Button>}
        width={960}
        destroyOnHidden
      >
        {jsonFilePreview && (
          <Flex vertical gap={12}>
            <Descriptions bordered size="small" column={{ xs: 1, sm: 2 }}>
              <Descriptions.Item label="Rows">{(jsonFilePreview.totalRows ?? 0).toLocaleString()}</Descriptions.Item>
              <Descriptions.Item label="Latest Snapshot">{jsonFilePreview.file?.latestSnapshotDate || "—"}</Descriptions.Item>
              <Descriptions.Item label="Snapshot Dates" span={2}>
                {(jsonFilePreview.file?.snapshotDates || []).length
                  ? jsonFilePreview.file.snapshotDates.map((entry) => entry.label).join(" • ")
                  : "—"}
              </Descriptions.Item>
            </Descriptions>
            <Table
              size="small"
              pagination={false}
              rowKey={(_, index) => `${jsonFilePreview.file?.fileName || 'preview'}-${index}`}
              dataSource={jsonFilePreview.previewRows || []}
              scroll={{ x: 860 }}
              columns={[
                { title: "Employee", dataIndex: "employee_name", key: "employee_name", width: 240, render: (value, row) => value || row.employeeName || "—" },
                { title: "Region", dataIndex: "region", key: "region", width: 90 },
                { title: "Summary Date", dataIndex: "summary_date", key: "summary_date", width: 120, render: (value, row) => value || row.summaryDate || row.created_at || "—" },
                { title: "Pending Prev.", dataIndex: "pending_from_previous", key: "pending_from_previous", align: "right", width: 110, render: (value, row) => value ?? row.pendingFromPrevious ?? 0 },
                { title: "Incoming", dataIndex: "incoming", key: "incoming", align: "right", width: 90 },
                { title: "Received", dataIndex: "received", key: "received", align: "right", width: 90 },
                { title: "Processed", dataIndex: "processed", key: "processed", align: "right", width: 90 },
                { title: "Pending", dataIndex: "pending", key: "pending", align: "right", width: 90 },
              ]}
            />
          </Flex>
        )}
      </Modal>
      <Card
        size="small"
        title={<Text style={{ fontSize: 12 }}>Backup Configuration</Text>}
        className="developer-backup-card"
      >
        <Flex vertical gap={12} style={{ width: "100%" }}>
          <div>
            <div className="developer-backup-collection-head">
              <Checkbox
                indeterminate={someBackupCollectionsSelected}
                checked={allBackupCollectionsSelected}
                onChange={(event) =>
                  setBackupOptions((prev) => ({
                    ...prev,
                    collections: event.target.checked
                      ? allBackupCollectionKeys
                      : [],
                  }))
                }
              >
                Collections
              </Checkbox>
              <Text type="secondary" style={{ fontSize: 11 }}>
                {selectedBackupCount} selected
              </Text>
            </div>
            <Checkbox.Group
              className="developer-backup-collections"
              options={backupCollections}
              value={backupOptions.collections}
              onChange={(collections) =>
                setBackupOptions((prev) => ({ ...prev, collections }))
              }
            />
          </div>
          <Space wrap>
            <Text type="secondary" style={{ fontSize: 11 }}>
              Max app logs
            </Text>
            <InputNumber
              size="small"
              min={100}
              max={20000}
              step={100}
              value={backupOptions.logLimit}
              onChange={(logLimit) =>
                setBackupOptions((prev) => ({
                  ...prev,
                  logLimit: logLimit || 5000,
                }))
              }
              disabled={!backupOptions.collections.includes("logs")}
            />
            <Button
              size="small"
              icon={<DownloadOutlined />}
              loading={backupLoading === "json"}
              disabled={backupOptions.collections.length === 0}
              onClick={() => downloadBackup("json")}
            >
              Download JSON
            </Button>
            <Button
              size="small"
              icon={<DownloadOutlined />}
              loading={backupLoading === "csv"}
              disabled={backupOptions.collections.length === 0}
              onClick={() => downloadBackup("csv")}
            >
              Download CSV
            </Button>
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
  const [params, setParams] = useState({
    page: 1,
    limit: 20,
    level: "",
    action: "",
  });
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
      Swal.fire("Error", getApiMessage(e), "error");
    } finally {
      setLoading(false);
    }
  }, [params]);

  useEffect(() => {
    load();
  }, [load]);

  const openLogModal = (record = null) => {
    setEditingLog(record);
    setLogModalOpen(true);
    logForm.setFieldsValue(
      record || { level: "info", action: "", actor: "", details: "" },
    );
  };

  const saveLog = async () => {
    try {
      const values = await logForm.validateFields();
      if (editingLog) await adminApi.updateLog(editingLog._id, values);
      else await adminApi.createLog(values);
      setLogModalOpen(false);
      setEditingLog(null);
      load();
      Swal.fire("Saved", "App log entry saved.", "success");
    } catch (e) {
      if (e.errorFields) return;
      Swal.fire("Error", getApiMessage(e), "error");
    }
  };

  const removeLog = async (id) => {
    try {
      await adminApi.deleteLog(id);
      load();
      Swal.fire("Deleted", "App log entry removed.", "success");
    } catch (e) {
      Swal.fire("Error", getApiMessage(e), "error");
    }
  };

  const columns = [
    {
      title: "Level",
      dataIndex: "level",
      width: 90,
      render: (v) => (
        <Tag color={v === "error" ? "red" : v === "warn" ? "gold" : "blue"}>
          {v.toUpperCase()}
        </Tag>
      ),
    },
    { title: "Action", dataIndex: "action", key: "action" },
    { title: "Actor", dataIndex: "actor", key: "actor", responsive: ["md"] },
    { title: "Details", dataIndex: "details", key: "details", ellipsis: true },
    {
      title: "Time",
      dataIndex: "createdAt",
      key: "createdAt",
      responsive: ["lg"],
      render: (v) => new Date(v).toLocaleString(),
    },
    {
      title: "Actions",
      key: "actions",
      width: 96,
      render: (_, record) => (
        <Space size={6}>
          <Tooltip title="Edit Log">
            <Button
              size="small"
              shape="circle"
              icon={<EditOutlined />}
              onClick={() => openLogModal(record)}
            />
          </Tooltip>
          <Popconfirm
            title="Delete this log?"
            onConfirm={() => removeLog(record._id)}
            okText="Delete"
            okType="danger"
          >
            <Tooltip title="Delete Log">
              <Button
                size="small"
                shape="circle"
                icon={<DeleteOutlined />}
                danger
              />
            </Tooltip>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <Card size="small">
      <Space wrap style={{ marginBottom: 12 }}>
        <Select
          size="small"
          placeholder="Level"
          allowClear
          style={{ width: 110 }}
          onChange={(v) =>
            setParams((p) => ({ ...p, level: v || "", page: 1 }))
          }
          options={[{ value: "info" }, { value: "warn" }, { value: "error" }]}
        />
        <Input
          size="small"
          placeholder="Action filter"
          allowClear
          style={{ width: 180 }}
          onPressEnter={(e) =>
            setParams((p) => ({ ...p, action: e.target.value, page: 1 }))
          }
        />
        <Button
          size="small"
          icon={<ReloadOutlined />}
          loading={loading}
          onClick={load}
        >
          Refresh
        </Button>
        <Button
          size="small"
          type="primary"
          icon={<PlusOutlined />}
          onClick={() => openLogModal()}
        >
          Add Log
        </Button>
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
          onChange: (page) => setParams((p) => ({ ...p, page })),
        }}
        loading={loading}
        className="developer-logs-table"
        style={{ fontSize: 11 }}
      />
      <Modal
        title={editingLog ? "Edit App Log" : "Add App Log"}
        open={logModalOpen}
        onOk={saveLog}
        onCancel={() => {
          setLogModalOpen(false);
          setEditingLog(null);
        }}
        okText="Save"
        destroyOnHidden
      >
        <Form form={logForm} layout="vertical">
          <Form.Item name="level" label="Level" rules={[{ required: true }]}>
            <Select
              options={[
                { value: "info", label: "Info" },
                { value: "warn", label: "Warning" },
                { value: "error", label: "Error" },
              ]}
            />
          </Form.Item>
          <Form.Item
            name="action"
            label="Action"
            rules={[{ required: true, message: "Action is required." }]}
          >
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
  const { user: currentUser, refreshUser } = useAuth();
  const [users, setUsers] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [params, setParams] = useState({ page: 1, limit: 15, search: "" });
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
      Swal.fire("Error", getApiMessage(e), "error");
    } finally {
      setLoading(false);
    }
  }, [params]);

  useEffect(() => {
    load();
  }, [load]);

  const handleEdit = (user) => {
    setEditTarget(user);
    editForm.setFieldsValue({
      name: user.name,
      role: user.role,
      emailVerified: user.emailVerified,
    });
  };

  const handleSave = async () => {
    try {
      const values = await editForm.validateFields();
      await adminApi.updateUser(editTarget._id, values);
      Swal.fire("Updated", "User updated successfully.", "success");
      setEditTarget(null);
      load();
    } catch (e) {
      if (e.errorFields) return;
      Swal.fire("Error", getApiMessage(e), "error");
    }
  };

  const handleDelete = async (id) => {
    try {
      await adminApi.deleteUser(id);
      Swal.fire("Deleted", "User account removed.", "success");
      load();
    } catch (e) {
      Swal.fire("Error", getApiMessage(e), "error");
    }
  };

  const handleApprove = async (record) => {
    try {
      const { data } = await adminApi.approveUser(record._id);
      setUsers((prev) =>
        prev.map((item) => (item._id === record._id ? data.user : item)),
      );
      Swal.fire(
        "Approved",
        data.message || "User approved and notified.",
        "success",
      );
    } catch (e) {
      Swal.fire("Error", getApiMessage(e), "error");
    }
  };

  const handleAccessSave = async (user, accessPolicy) => {
    try {
      const { data } = await adminApi.updateUser(user._id, { accessPolicy });
      setUsers((prev) =>
        prev.map((item) => (item._id === user._id ? data.user : item)),
      );
      if (currentUser?._id === user._id || currentUser?.id === user._id) {
        await refreshUser();
      }
      setAccessTarget(null);
      Swal.fire(
        "Saved",
        "Access settings updated for this account.",
        "success",
      );
    } catch (e) {
      Swal.fire("Error", getApiMessage(e), "error");
    }
  };

  const columns = [
    {
      title: "Name",
      dataIndex: "name",
      key: "name",
      render: (_, record) => (
        <Space>
          <Avatar
            size="small"
            icon={!record.name ? <UserOutlined /> : undefined}
          >
            {record.name ? initials(record.name) : null}
          </Avatar>
          <Text style={{ fontSize: 12 }}>{record.name}</Text>
        </Space>
      ),
    },
    { title: "Email", dataIndex: "email", key: "email", responsive: ["md"] },
    {
      title: "Role",
      dataIndex: "role",
      key: "role",
      render: (v) => {
        const colors = {
          admin: "gold",
          developer: "purple",
          operator: "blue",
          viewer: "default",
        };
        return <Tag color={colors[v] || "default"}>{v}</Tag>;
      },
    },
    {
      title: "Verified",
      dataIndex: "emailVerified",
      key: "emailVerified",
      render: (v, record) =>
        record.approvalStatus === "pending" ? (
          <Tag color="orange">Approval Pending</Tag>
        ) : v ? (
          <Tag color="green">Verified</Tag>
        ) : (
          <Tag color="orange">Pending</Tag>
        ),
    },
    {
      title: "Actions",
      key: "actions",
      render: (_, record) => (
        <Space>
          {record.approvalStatus === "pending" && (
            <Tooltip title="Approve User">
              <Button
                size="small"
                shape="circle"
                icon={<CheckCircleOutlined />}
                onClick={() => handleApprove(record)}
              />
            </Tooltip>
          )}
          <Tooltip title="Manage Access">
            <Button
              size="small"
              shape="circle"
              icon={<LockOutlined />}
              onClick={() => setAccessTarget(record)}
            />
          </Tooltip>
          <Tooltip title="Edit User">
            <Button
              size="small"
              shape="circle"
              icon={<EditOutlined />}
              onClick={() => handleEdit(record)}
            />
          </Tooltip>
          <Popconfirm
            title="Delete this user?"
            onConfirm={() => handleDelete(record._id)}
            okText="Delete"
            okType="danger"
          >
            <Tooltip title="Delete User">
              <Button
                size="small"
                shape="circle"
                icon={<DeleteOutlined />}
                danger
              />
            </Tooltip>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <Card size="small">
      <Space wrap style={{ marginBottom: 12 }}>
        <Input
          size="small"
          placeholder="Search by name or email"
          allowClear
          style={{ width: 240 }}
          onPressEnter={(e) =>
            setParams((p) => ({ ...p, search: e.target.value, page: 1 }))
          }
        />
        <Button
          size="small"
          icon={<ReloadOutlined />}
          loading={loading}
          onClick={load}
        >
          Refresh
        </Button>
      </Space>
      <Table
        dataSource={users}
        columns={columns}
        rowKey="_id"
        size="small"
        scroll={{ x: 640 }}
        pagination={{
          total,
          current: params.page,
          pageSize: params.limit,
          onChange: (page) => setParams((p) => ({ ...p, page })),
        }}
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
          <Form.Item
            name="name"
            label="Name"
            rules={[{ required: true, min: 2 }]}
          >
            <Input />
          </Form.Item>
          <Form.Item name="role" label="Role" rules={[{ required: true }]}>
            <Select
              options={[
                { value: "admin", label: "Administrator" },
                { value: "developer", label: "Developer" },
                { value: "operator", label: "Operator" },
                { value: "viewer", label: "Viewer" },
              ]}
            />
          </Form.Item>
          <Form.Item name="emailVerified" label="Email Verified">
            <Select
              options={[
                { value: true, label: "Verified" },
                { value: false, label: "Pending" },
              ]}
            />
          </Form.Item>
        </Form>
      </Modal>
      <UserAccessModal
        actor={currentUser}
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
  const isHTTPS = window.location.protocol === "https:";
  const isSubtle = typeof crypto !== "undefined" && !!crypto?.subtle;

  const rows = [
    { label: "Protocol", value: window.location.protocol, ok: isHTTPS },
    {
      label: "Secure Context",
      value: window.isSecureContext ? "Yes" : "No (HTTP)",
      ok: window.isSecureContext,
    },
    { label: "Session Cookie", value: "httpOnly, SameSite=Lax", ok: true },
    {
      label: "Secure Cookie Flag",
      value: isHTTPS ? "Enabled" : "Disabled (HTTP dev)",
      ok: isHTTPS,
    },
    {
      label: "Storage Encryption",
      value: isSubtle
        ? "AES-256-GCM (crypto.subtle)"
        : "XOR-IV/32 (per-session key)",
      ok: true,
    },
    {
      label: "Crypto Engine",
      value: isSubtle
        ? "SubtleCrypto (HTTPS)"
        : "crypto.getRandomValues (HTTP)",
      ok: true,
    },
    { label: "Rate Limiting", value: "Enabled (express-rate-limit)", ok: true },
    { label: "Helmet Headers", value: "Enabled", ok: true },
    { label: "HPP Protection", value: "Enabled", ok: true },
    { label: "XSS Sanitization", value: "Enabled (xss)", ok: true },
  ];

  return (
    <Card size="small">
      <Descriptions bordered column={1} size="small">
        {rows.map((r) => (
          <Descriptions.Item key={r.label} label={r.label}>
            <Space>
              {r.ok ? (
                <CheckCircleOutlined style={{ color: "#52c41a" }} />
              ) : (
                <CloseCircleOutlined style={{ color: "#ff4d4f" }} />
              )}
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
  const [form] = Form.useForm();
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState(null);
  const [collections, setCollections] = useState([]);
  const [status, setStatus] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.all([
      personnelApi.getDbConfig().catch(() => null),
      personnelApi.getHrpmsStatus().catch(() => null),
    ])
      .then(([cfgRes, statusRes]) => {
        if (cfgRes) {
          form.setFieldsValue({
            collection: cfgRes.data.collection || "employees",
            fieldName: cfgRes.data.fieldMap?.name || "",
            fieldEmployeeType: cfgRes.data.fieldMap?.employeeType || "",
            fieldDivision: cfgRes.data.fieldMap?.division || "",
            fieldSection: cfgRes.data.fieldMap?.section || "",
            fieldStatus: cfgRes.data.fieldMap?.status || "",
          });
        }
        if (statusRes) setStatus(statusRes.data);
      })
      .finally(() => setLoading(false));
  }, [form]);

  const handleTestEnv = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await personnelApi.testEnvHrpms();
      const cols = res.data.collections || [];
      setCollections(cols);
      setTestResult({
        ok: true,
        message: `Connected to ${res.data.dbName} — ${cols.length} collections`,
      });
      if (cols.length > 0 && !form.getFieldValue("collection"))
        form.setFieldValue("collection", cols[0]);
    } catch (err) {
      setTestResult({
        ok: false,
        message: err?.response?.data?.message || "Connection failed",
      });
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async (values) => {
    setSaving(true);
    try {
      await personnelApi.saveDbConfig({
        collection: values.collection || "employees",
        fieldMap: {
          name: values.fieldName || "",
          employeeType: values.fieldEmployeeType || "",
          division: values.fieldDivision || "",
          section: values.fieldSection || "",
          status: values.fieldStatus || "",
        },
      });
      Swal.fire("Saved", "HRPMS collection & field mappings saved.", "success");
    } catch (err) {
      Swal.fire("Error", getApiMessage(err) || "Failed to save", "error");
    } finally {
      setSaving(false);
    }
  };

  if (loading)
    return (
      <Card size="small">
        <Skeleton active paragraph={{ rows: 4 }} />
      </Card>
    );

  return (
    <Card size="small">
      {status && (
        <Alert
          type={status.ok === null ? "info" : status.ok ? "success" : "warning"}
          showIcon
          style={{ marginBottom: 16, fontSize: 12 }}
          title={
            status.ok === null
              ? "Connection not checked yet"
              : status.ok
                ? "HRPMS Connected"
                : "HRPMS Connection Issue"
          }
          description={
            <span style={{ fontSize: 11 }}>
              {status.message}
              {status.testedAt && (
                <> &mdash; {new Date(status.testedAt).toLocaleString()}</>
              )}
            </span>
          }
        />
      )}
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 16, fontSize: 12 }}
        title="Using .env MONGO_URI_HRPMS"
        description="Connection URI is read from the server environment variable. No manual input needed."
      />
      <Space style={{ marginBottom: 16 }}>
        <Button
          size="small"
          icon={<SyncOutlined spin={testing} />}
          onClick={handleTestEnv}
          loading={testing}
        >
          Test Connection
        </Button>
        {testResult && (
          <Tag
            color={testResult.ok ? "success" : "error"}
            style={{ fontSize: 11 }}
          >
            {testResult.message}
          </Tag>
        )}
      </Space>
      <Form form={form} layout="vertical" onFinish={handleSave}>
        <Form.Item
          name="collection"
          label="Source Collection"
          rules={[{ required: true }]}
        >
          {collections.length > 0 ? (
            <Select
              size="small"
              showSearch
              options={collections.map((c) => ({ value: c, label: c }))}
            />
          ) : (
            <Input size="small" placeholder="employees" />
          )}
        </Form.Item>
        <Divider orientation="left" plain>
          <Text type="secondary" style={{ fontSize: 11 }}>
            Optional Field Mappings
          </Text>
        </Divider>
        <Typography.Paragraph
          type="secondary"
          style={{ fontSize: 11, marginBottom: 12 }}
        >
          Leave blank to use auto-detection.
        </Typography.Paragraph>
        {[
          {
            name: "fieldName",
            label: "Name field",
            placeholder: "name / fullName",
          },
          {
            name: "fieldEmployeeType",
            label: "Employee Type field",
            placeholder: "employeeType / empType",
          },
          {
            name: "fieldDivision",
            label: "Division field",
            placeholder: "division / department",
          },
          {
            name: "fieldSection",
            label: "Section field",
            placeholder: "section / unit",
          },
          {
            name: "fieldStatus",
            label: "Status field",
            placeholder: "status / empStatus",
          },
        ].map((f) => (
          <Form.Item key={f.name} name={f.name} label={f.label}>
            <Input size="small" placeholder={f.placeholder} />
          </Form.Item>
        ))}
        <Form.Item>
          <Button
            type="primary"
            size="small"
            htmlType="submit"
            loading={saving}
          >
            Save Mapping
          </Button>
        </Form.Item>
      </Form>
    </Card>
  );
}

function UserAccessModal({ actor, user, open, onClose, onSave }) {
  const [policy, setPolicy] = useState({});
  const [savingAccess, setSavingAccess] = useState(false);

  const LEVEL_RANK = { hidden: 0, view: 1, edit: 2, delete: 3 };
  const RANK_LEVEL = ["hidden", "view", "edit", "delete"];
  const canEditTargetPolicy =
    Boolean(actor) && ["admin", "developer"].includes(actor.role);

  useEffect(() => {
    if (user) setPolicy(getEffectiveAccessPolicy(user));
  }, [user]);

  const handleSave = async () => {
    setSavingAccess(true);
    try {
      await onSave(user, policy);
    } finally {
      setSavingAccess(false);
    }
  };

  const handleLevelClick = (featureKey, level) => {
    if (!canEditTargetPolicy) return;
    const current = normalizeAccessLevel(policy[featureKey]);
    if (level === "hidden") {
      setPolicy((prev) => ({ ...prev, [featureKey]: "hidden" }));
      return;
    }
    // Non-hidden: cumulative — clicking current exact level downgrades, otherwise sets
    if (current !== "hidden" && LEVEL_RANK[current] === LEVEL_RANK[level]) {
      setPolicy((prev) => ({
        ...prev,
        [featureKey]: RANK_LEVEL[LEVEL_RANK[level] - 1],
      }));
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
    if (level === "hidden") return current === "hidden";
    return current !== "hidden" && LEVEL_RANK[current] >= LEVEL_RANK[level];
  };

  return (
    <Modal
      title={user ? `Manage Access — ${user.name}` : "Manage Access"}
      open={open}
      onCancel={onClose}
      onOk={handleSave}
      okText="Save Access"
      confirmLoading={savingAccess}
      width={920}
      destroyOnHidden
    >
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 14, fontSize: 12 }}
        title={
          canEditTargetPolicy
            ? "Select access levels per feature. Hidden hides the feature entirely; other levels are cumulative."
            : "You do not have permission to edit this account's access."
        }
      />
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {featureGroups.map(([group, features]) => (
          <Card
            key={group}
            size="small"
            title={
              <Text
                style={{ fontSize: 12, fontWeight: 600, letterSpacing: 0.3 }}
              >
                {group}
              </Text>
            }
            styles={{ body: { padding: "8px 12px" } }}
          >
            {/* Header row */}
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "1fr repeat(4, 96px)",
                alignItems: "center",
                marginBottom: 4,
                paddingBottom: 4,
                borderBottom: "1px solid rgba(0,0,0,0.06)",
              }}
            >
              <Text type="secondary" style={{ fontSize: 11 }}>
                Feature
              </Text>
              {ACCESS_LEVELS.map((lv) => (
                <Text
                  key={lv.value}
                  type="secondary"
                  style={{ fontSize: 11, textAlign: "center" }}
                >
                  {lv.label}
                </Text>
              ))}
            </div>
            {features.map((feature) => (
              <div
                key={feature.key}
                style={{
                  display: "grid",
                  gridTemplateColumns: "1fr repeat(4, 96px)",
                  alignItems: "center",
                  padding: "5px 0",
                }}
              >
                <Text style={{ fontSize: 12 }}>{feature.label}</Text>
                {ACCESS_LEVELS.map((lv) => (
                  <div
                    key={lv.value}
                    style={{ display: "flex", justifyContent: "center" }}
                  >
                    <Checkbox
                      checked={isChecked(feature.key, lv.value)}
                      disabled={!canEditTargetPolicy}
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

function IisLinkLoaderTab() {
  // ── Probe state ──────────────────────────────────────────────────────────
  const [status, setStatus] = useState(null);
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [limit, setLimit] = useState(25);
  const [otp, setOtp] = useState("");
  const [sessionId, setSessionId] = useState("");
  const sessionIdRef = useRef(null); // persists valid sessionId across re-renders

  // ── DB records state ─────────────────────────────────────────────────────
  const [records, setRecords] = useState([]);
  const [recTotal, setRecTotal] = useState(0);
  const [recPage, setRecPage] = useState(1);
  const [recPageSize, setRecPageSize] = useState(25);
  const [recSearch, setRecSearch] = useState("");
  const [recSearchInput, setRecSearchInput] = useState("");
  const [recSort, setRecSort] = useState({ field: "iisNo", order: "ascend" });
  const [recLoading, setRecLoading] = useState(false);
  const [recStats, setRecStats] = useState(null);
  const [selectedRecord, setSelectedRecord] = useState(null); // for details modal
  const [recordView, setRecordView] = useState("backup");
  const [livePreview, setLivePreview] = useState({
    rows: [],
    total: 0,
    totalOnIis: 0,
    loadedAt: null,
    isAll: false,
  });

  // ── Sync state ───────────────────────────────────────────────────────────
  const [syncing, setSyncing] = useState(false);
  const [syncJob, setSyncJob] = useState(null);
  const [loadingAll, setLoadingAll] = useState(false);
  const syncPollRef = useRef(null);

  // ── Live preview pagination state ────────────────────────────────────
  const [livePage, setLivePage] = useState(1);
  const [livePageSize, setLivePageSize] = useState(25);

  // ── Probe result panel state ─────────────────────────────────────────────
  const [resultOpen, setResultOpen] = useState(true);

  // ── Auto-sync state ──────────────────────────────────────────────────────
  const [autoSync, setAutoSync] = useState({
    enabled: false,
    intervalMs: 30 * 60 * 1000,
  });
  const notifPollRef = useRef(null);
  const lastNotifAt = useRef(null);

  // ── Init ─────────────────────────────────────────────────────────────────
  const loadStatus = useCallback(async () => {
    try {
      const { data } = await adminApi.getIisLinkStatus();
      setStatus(data);
    } catch {
      /* silent */
    }
  }, []);

  const loadRecords = useCallback(
    async (
      page = recPage,
      pageSize = recPageSize,
      search = recSearch,
      sort = recSort,
    ) => {
      setRecLoading(true);
      try {
        const { data } = await adminApi.getIisRecords({
          page,
          pageSize,
          search,
          sortField: sort.field,
          sortOrder: sort.order,
        });
        setRecords(data.records || []);
        setRecTotal(data.total || 0);
      } catch {
        /* silent */
      } finally {
        setRecLoading(false);
      }
    },
    [recPage, recPageSize, recSearch, recSort],
  );

  const loadStats = useCallback(async () => {
    try {
      const { data } = await adminApi.getIisRecordStats();
      setRecStats(data);
    } catch {
      /* silent */
    }
  }, []);

  const loadAutoSyncConfig = useCallback(async () => {
    try {
      const { data } = await adminApi.getAutoSyncConfig();
      setAutoSync(data);
    } catch {
      /* silent */
    }
  }, []);

  useEffect(() => {
    loadStatus();
    loadRecords();
    loadStats();
    loadAutoSyncConfig();
  }, [loadStatus, loadRecords, loadStats, loadAutoSyncConfig]);

  // ── Notification polling ──────────────────────────────────────────────────
  // Every 60 s, ask the backend for new sync notifications and surface them in
  // the app's notification panel so the user knows about auto-syncs.
  useEffect(() => {
    const pollNotifications = async () => {
      try {
        const { data } = await adminApi.getIisSyncNotifications(
          lastNotifAt.current,
        );
        if (Array.isArray(data) && data.length > 0) {
          lastNotifAt.current = data[0].createdAt; // newest first
          for (const n of data) {
            await addAppNotification({
              type: n.type,
              title: n.title,
              message: n.message,
              source: n.source,
            });
          }
        }
      } catch {
        /* silent */
      }
    };
    notifPollRef.current = setInterval(pollNotifications, 60_000);
    return () => clearInterval(notifPollRef.current);
  }, []);

  // ── Probe / OTP submit ───────────────────────────────────────────────────
  const loadIisTransactions = async () => {
    setLoading(true);
    try {
      const payload = { limit };
      if (result?.needsOtp && result?.challengeId) {
        payload.challengeId = result.challengeId;
        payload.otp = otp;
      } else if (sessionIdRef.current) {
        // Try to reuse the existing session — avoids OTP if IIS cookies still valid
        payload.sessionId = sessionIdRef.current;
      }
      const { data } = await adminApi.probeIisLink(payload);
      setResult(data);
      setResultOpen(true); // always expand panel when a new result arrives
      if (!data?.needsOtp) setOtp("");
      const freshSessionId = data?.target?.sessionId;
      if (freshSessionId) {
        sessionIdRef.current = freshSessionId;
        setSessionId(freshSessionId);
      }
      if (data?.connected) {
        loadStats();
        loadRecords(1, recPageSize, recSearch, recSort);
        // Auto-load all records after a successful connect
        setTimeout(() => handleLoadAll(), 0);
      }
    } catch (error) {
      setResult(
        error?.response?.data
          ? { ...error.response.data, _httpStatus: error.response.status }
          : {
              ok: false,
              connected: false,
              message: error.message || "Request failed",
              warnings: [String(error)],
              base: { status: null },
              target: { status: null, tableCount: 0, rowCount: 0 },
            },
      );
    } finally {
      setLoading(false);
    }
  };

  // ── Load all IIS pages into live preview ─────────────────────────────────
  const handleLoadAll = async () => {
    const sid = sessionIdRef.current || result?.target?.sessionId;
    if (!sid) {
      Swal.fire(
        "No session",
        'Run "Load Listing" first to authenticate.',
        "warning",
      );
      return;
    }
    setLoadingAll(true);
    try {
      const { data } = await adminApi.fetchIisLivePage({
        sessionId: sid,
        start: 0,
        pageSize: livePageSize,
      });
      if (!data.ok) {
        Swal.fire("Error", data.message || "Failed to load records.", "error");
        return;
      }
      const mappedRows = mapIisPreviewRows(data.rows || []);
      setLivePreview({
        rows: mappedRows,
        total: data.total || mappedRows.length,
        totalOnIis: data.total || mappedRows.length,
        loadedAt: new Date().toISOString(),
        isAll: true,
      });
      setLivePage(1);
      setRecordView("live");
    } catch (error) {
      Swal.fire("Error", getApiMessage(error), "error");
    } finally {
      setLoadingAll(false);
    }
  };

  // ── Fetch a specific live preview page from IIS ───────────────────────────
  const loadLivePage = async (page, pageSize) => {
    const sid = sessionIdRef.current || result?.target?.sessionId;
    if (!sid) return;
    const start = (page - 1) * pageSize;
    setLoadingAll(true);
    try {
      const { data } = await adminApi.fetchIisLivePage({
        sessionId: sid,
        start,
        pageSize,
      });
      if (!data.ok) return;
      const mappedRows = mapIisPreviewRows(data.rows || []);
      setLivePreview((prev) => ({
        ...prev,
        rows: mappedRows,
        total: data.total || prev.total,
        totalOnIis: data.total || prev.totalOnIis,
        loadedAt: new Date().toISOString(),
      }));
    } catch {
      /* silent */
    } finally {
      setLoadingAll(false);
    }
  };

  // ── Start sync ───────────────────────────────────────────────────────────
  // Shared poll helper — used by startSync and mount-time resume
  const attachSyncPoll = useCallback(() => {
    clearInterval(syncPollRef.current);
    syncPollRef.current = setInterval(async () => {
      try {
        const { data: s } = await adminApi.getSyncStatus();
        if (!s) return;
        setSyncJob(s);
        if (s.status !== "running") {
          clearInterval(syncPollRef.current);
          setSyncing(false);
          setRecordView("backup");
          loadRecords(1, recPageSize, recSearch, recSort);
          loadStats();
          if (s.status === "done" && (s.inserted || s.updated)) {
            const n = (s.inserted || 0) + (s.updated || 0);
            addAppNotification({
              type: "success",
              title: `IIS Sync: ${n.toLocaleString()} new/updated record${n !== 1 ? "s" : ""}`,
              message: `${s.mode} sync completed. ${(s.total || 0).toLocaleString()} records in DB.`,
              source: "IIS Sync",
            });
          }
        }
      } catch {
        /* ignore poll errors */
      }
    }, 2000);
  }, [loadRecords, loadStats, recPageSize, recSearch, recSort]);

  const startSync = async (mode = "incremental", sessionOverride = "") => {
    const sessionId =
      sessionOverride || sessionIdRef.current || result?.target?.sessionId;
    if (!sessionId) {
      Swal.fire(
        "No session",
        'Run "Load Listing" first to authenticate.',
        "warning",
      );
      return;
    }
    setSyncing(true);
    try {
      const { data } = await adminApi.startIisSync({ sessionId, mode });
      setSyncJob(data.job);
      attachSyncPoll();
    } catch (error) {
      Swal.fire("Sync error", getApiMessage(error), "error");
      setSyncing(false);
    }
  };

  // Resume poll on mount — if a sync is running in background, pick it up automatically
  useEffect(() => {
    const checkExistingSync = async () => {
      try {
        const { data: s } = await adminApi.getSyncStatus();
        if (!s) return;
        setSyncJob(s);
        if (s.status === "running") {
          setSyncing(true);
          attachSyncPoll();
        }
      } catch {
        /* silent */
      }
    };
    checkExistingSync();
    return () => clearInterval(syncPollRef.current);
  }, [attachSyncPoll]);

  const stopSync = async () => {
    try {
      await adminApi.stopIisSync();
      clearInterval(syncPollRef.current);
      setSyncing(false);
      // Refresh status after a short delay so the server can flip the flag
      setTimeout(async () => {
        try {
          const { data: s } = await adminApi.getSyncStatus();
          setSyncJob(s);
        } catch {
          /* silent */
        }
      }, 800);
    } catch (error) {
      Swal.fire("Stop error", getApiMessage(error), "error");
    }
  };

  // ── Auto-sync toggle ──────────────────────────────────────────────────────
  const toggleAutoSync = async (checked) => {
    try {
      const { data } = await adminApi.setAutoSyncConfig({
        enabled: checked,
        intervalMs: autoSync.intervalMs,
      });
      setAutoSync(data);
    } catch {
      /* silent */
    }
  };

  const changeAutoSyncInterval = async (minutes) => {
    const ms = (minutes || 30) * 60 * 1000;
    try {
      const { data } = await adminApi.setAutoSyncConfig({
        enabled: autoSync.enabled,
        intervalMs: ms,
      });
      setAutoSync(data);
    } catch {
      /* silent */
    }
  };

  // ── Clear records ────────────────────────────────────────────────────────
  const clearRecords = async () => {
    await adminApi.clearIisRecords();
    setRecordView("backup");
    loadRecords(1, recPageSize, "", recSort);
    loadStats();
    setSyncJob(null);
  };

  // ── Deduplicate records ──────────────────────────────────────────────────
  const [deduping, setDeduping] = useState(false);
  const deduplicateRecords = async () => {
    setDeduping(true);
    try {
      const { data } = await adminApi.deduplicateIisRecords();
      if (data.removed > 0) {
        loadRecords(recPage, recPageSize, recSearch, recSort);
        loadStats();
      }
      Swal.fire({
        icon: data.removed > 0 ? "success" : "info",
        title:
          data.removed > 0
            ? `Removed ${data.removed} duplicate${data.removed === 1 ? "" : "s"}`
            : "No duplicates found",
        text:
          data.removed > 0
            ? "Duplicate backup records have been removed."
            : "All backup records are already unique.",
        timer: 3000,
        showConfirmButton: false,
      });
    } catch {
      Swal.fire({
        icon: "error",
        title: "Error",
        text: "Failed to deduplicate records.",
      });
    } finally {
      setDeduping(false);
    }
  };

  // ── Export CSV ───────────────────────────────────────────────────────────
  const exportCsv = async () => {
    try {
      const { data } = await adminApi.getIisRecords({
        export: true,
        search: recSearch,
        sortField: recSort.field,
        sortOrder: recSort.order,
      });
      const allRecords = data.records || [];
      if (!allRecords.length) return;
      const cols = [
        "iisNo",
        "companyDetails",
        "transactionDetails",
        "sender",
        "receiver",
        "startDate",
        "workingDaysProcessed",
        "dateLastActed",
        "daysFromLastActed",
        "action",
        "remarks",
      ];
      const rows = allRecords.map((r) =>
        cols.map((c) => `"${(r[c] || "").replace(/"/g, '""')}"`).join(","),
      );
      const blob = new Blob([cols.join(",") + "\n" + rows.join("\n")], {
        type: "text/csv",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `iis-records-${Date.now()}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      Swal.fire("Error", "Failed to export records.", "error");
    }
  };

  // ── Table interaction ────────────────────────────────────────────────────
  const handleTableChange = (pagination, _filters, sorter) => {
    const newSort = {
      field: sorter.field || "iisNo",
      order: sorter.order || "ascend",
    };
    setRecPage(pagination.current);
    setRecPageSize(pagination.pageSize);
    setRecSort(newSort);
    loadRecords(pagination.current, pagination.pageSize, recSearch, newSort);
  };

  const handleSearch = () => {
    setRecPage(1);
    setRecSearch(recSearchInput);
    loadRecords(1, recPageSize, recSearchInput, recSort);
  };

  // ── Table columns ────────────────────────────────────────────────────────
  const FS = { fontSize: 10 }; // base cell font size
  const recordColumns = [
    {
      title: "IIS No.",
      dataIndex: "iisNo",
      key: "iisNo",
      sorter: true,
      width: 120,
      fixed: "left",
      render: (v) => (
        <Text code style={{ fontSize: 10 }}>
          {v}
        </Text>
      ),
    },
    {
      title: "Company",
      dataIndex: "companyDetails",
      key: "companyDetails",
      sorter: true,
      width: 170,
      ellipsis: true,
      render: (v) => (
        <Tooltip title={v}>
          <Text style={FS}>{v || "-"}</Text>
        </Tooltip>
      ),
    },
    {
      title: "Transaction",
      dataIndex: "transactionDetails",
      key: "transactionDetails",
      sorter: true,
      width: 190,
      ellipsis: true,
      render: (v) => (
        <Tooltip title={v}>
          <Text style={FS}>{v || "-"}</Text>
        </Tooltip>
      ),
    },
    {
      title: "Sender",
      dataIndex: "sender",
      key: "sender",
      sorter: true,
      width: 130,
      ellipsis: true,
      render: (v) => <Text style={FS}>{v || "-"}</Text>,
    },
    {
      title: "Receiver",
      dataIndex: "receiver",
      key: "receiver",
      sorter: true,
      width: 130,
      ellipsis: true,
      render: (v) => <Text style={FS}>{v || "-"}</Text>,
    },
    {
      title: "Start Date",
      dataIndex: "startDate",
      key: "startDate",
      sorter: true,
      width: 100,
      render: (v) => <Text style={FS}>{v || "-"}</Text>,
    },
    {
      title: "WD",
      dataIndex: "workingDaysProcessed",
      key: "workingDaysProcessed",
      width: 60,
      align: "center",
      render: (v) => <Text style={FS}>{v || "-"}</Text>,
    },
    {
      title: "Date Last Acted",
      dataIndex: "dateLastActed",
      key: "dateLastActed",
      sorter: true,
      width: 100,
      render: (v) => <Text style={FS}>{v || "-"}</Text>,
    },
    {
      title: "Days",
      dataIndex: "daysFromLastActed",
      key: "daysFromLastActed",
      sorter: true,
      width: 50,
      align: "center",
      render: (v) => {
        const n = parseInt(v, 10);
        const color = n > 30 ? "red" : n > 14 ? "orange" : "green";
        return isNaN(n) ? (
          <Text style={FS}>-</Text>
        ) : (
          <Tag
            color={color}
            style={{ fontSize: 10, padding: "0 4px", margin: 0 }}
          >
            {v}
          </Tag>
        );
      },
    },
    {
      title: "Action",
      dataIndex: "action",
      key: "action",
      width: 110,
      ellipsis: true,
      render: (v) => <Text style={FS}>{v || "-"}</Text>,
    },
    {
      title: "Remarks",
      dataIndex: "remarks",
      key: "remarks",
      ellipsis: true,
      width: 160,
      render: (v) => (
        <Tooltip title={v}>
          <Text type="secondary" style={FS}>
            {v || "-"}
          </Text>
        </Tooltip>
      ),
    },
    {
      title: "",
      key: "view",
      width: 50,
      fixed: "right",
      align: "center",
      render: (_, record) => (
        <Button
          type="link"
          size="small"
          style={{ padding: 0, fontSize: 10 }}
          onClick={() => setSelectedRecord(record)}
        >
          View
        </Button>
      ),
    },
  ];

  const connected = result?.connected;
  const credentialsConfigured =
    status?.credentialsConfigured ?? result?.credentialsConfigured;
  const awaitingOtp = Boolean(result?.needsOtp && result?.challengeId);
  const hasSession = Boolean(sessionId || result?.target?.sessionId);
  const sessionReused = Boolean(result?.target?.sessionReused);
  const autoSyncIntervalMin = Math.round(
    (autoSync.intervalMs || 1_800_000) / 60_000,
  );
  const showingLivePreview =
    recordView === "live" &&
    (livePreview.rows.length > 0 || livePreview.total > 0);
  const displayedRecords = showingLivePreview ? livePreview.rows : records;
  const displayedTotal = showingLivePreview ? livePreview.total : recTotal;
  const liveTotal = livePreview.total || livePreview.rows.length;

  return (
    <Flex vertical gap={12} style={{ width: "100%" }}>
      {/* ── Probe card ─────────────────────────────────────────────── */}
      <Card
        size="small"
        title={
          <Text style={{ fontSize: 12 }}>IIS Link Transaction Loader</Text>
        }
        extra={
          <Space wrap>
            <Text type="secondary" style={{ fontSize: 11 }}>
              Preview rows
            </Text>
            <InputNumber
              size="small"
              min={1}
              max={100}
              value={limit}
              onChange={(v) => setLimit(v || 25)}
              style={{ width: 76 }}
            />
            <Button size="small" icon={<ReloadOutlined />} onClick={loadStatus}>
              Status
            </Button>
            {hasSession && !awaitingOtp && (
              <Button
                size="small"
                icon={<DownloadOutlined />}
                loading={loadingAll}
                disabled={loading}
                onClick={handleLoadAll}
              >
                Load All
              </Button>
            )}
            <Button
              size="small"
              type="primary"
              icon={<SyncOutlined spin={loading} />}
              loading={loading}
              disabled={awaitingOtp && !otp.trim()}
              onClick={loadIisTransactions}
            >
              {awaitingOtp
                ? "Verify & Load"
                : hasSession
                  ? "Refresh Session"
                  : "Load Listing"}
            </Button>
          </Space>
        }
      >
        <Descriptions bordered size="small" column={{ xs: 1, md: 2 }}>
          <Descriptions.Item label="Credentials">
            <Tag color={credentialsConfigured ? "success" : "warning"}>
              {credentialsConfigured ? "Configured" : "Missing"}
            </Tag>
          </Descriptions.Item>
          <Descriptions.Item label="Connection">
            {result ? (
              <Tag color={connected ? "success" : "error"}>
                {connected
                  ? sessionReused
                    ? "Active (session reused)"
                    : "Connected"
                  : "Not connected"}
              </Tag>
            ) : (
              <Tag>Not tested</Tag>
            )}
          </Descriptions.Item>
          <Descriptions.Item label="Base URL">
            <Text code style={{ fontSize: 11 }}>
              {status?.baseUrl || result?.baseUrl || "-"}
            </Text>
          </Descriptions.Item>
          <Descriptions.Item label="Target URL">
            <Text code style={{ fontSize: 11 }}>
              {status?.targetUrl || result?.targetUrl || "-"}
            </Text>
          </Descriptions.Item>
          <Descriptions.Item label="Username Key">
            <Text code style={{ fontSize: 11 }}>
              {status?.credentialKeys?.username || "-"}
            </Text>
          </Descriptions.Item>
          <Descriptions.Item label="Session">
            <Tag color={hasSession ? "processing" : "default"}>
              {hasSession
                ? `Active (${(sessionId || result?.target?.sessionId || "").slice(0, 8)}…)`
                : "None"}
            </Tag>
          </Descriptions.Item>
        </Descriptions>
        {awaitingOtp && (
          <Flex gap={8} align="center" wrap="wrap" style={{ marginTop: 10 }}>
            <Text style={{ fontSize: 12 }}>IIS OTP</Text>
            <Input
              size="small"
              placeholder="Enter OTP code"
              value={otp}
              onChange={(e) =>
                setOtp(e.target.value.replace(/\D/g, "").slice(0, 8))
              }
              onPressEnter={otp.trim() ? loadIisTransactions : undefined}
              style={{ width: 160 }}
            />
            <Button
              size="small"
              type="primary"
              loading={loading}
              disabled={!otp.trim()}
              onClick={loadIisTransactions}
            >
              Verify & Load
            </Button>
          </Flex>
        )}
      </Card>

      {/* ── Probe result collapse ──────────────────────────────────── */}
      {result && (
        <Collapse
          size="small"
          activeKey={resultOpen ? ["result"] : []}
          onChange={(keys) => setResultOpen(keys.includes("result"))}
          items={[
            {
              key: "result",
              label: (
                <Space size={6}>
                  {result.connected ? (
                    <Tag color="success" style={{ margin: 0 }}>
                      Connected
                    </Tag>
                  ) : result.needsOtp ? (
                    <Tag color="warning" style={{ margin: 0 }}>
                      OTP Required
                    </Tag>
                  ) : (
                    <Tag color="error" style={{ margin: 0 }}>
                      Not Connected
                    </Tag>
                  )}
                  <Text style={{ fontSize: 12 }}>
                    {result.message || "IIS link probe finished"}
                  </Text>
                  {result.target?.rowCount > 0 && (
                    <Tag color="blue" style={{ margin: 0, fontSize: 11 }}>
                      {result.target.rowCount.toLocaleString()} records on IIS
                    </Tag>
                  )}
                  {result.target?.dateFilter?.label && (
                    <Tag color="geekblue" style={{ margin: 0, fontSize: 11 }}>
                      {result.target.dateFilter.label}
                    </Tag>
                  )}
                </Space>
              ),
              children: (
                <Space direction="vertical" size={2} style={{ width: "100%" }}>
                  <Text style={{ fontSize: 11 }}>
                    Base:{" "}
                    {result.base?.status != null
                      ? `HTTP ${result.base.status}`
                      : "-"}
                    {result.base?.title ? ` — ${result.base.title}` : ""}
                  </Text>
                  <Text style={{ fontSize: 11 }}>
                    Target:{" "}
                    {result.target?.status != null
                      ? `HTTP ${result.target.status}`
                      : "-"}
                    {result.target?.title ? ` — ${result.target.title}` : ""}
                  </Text>
                  {result.target?.dateFilter?.label && (
                    <Text style={{ fontSize: 11 }}>
                      Date filter: {result.target.dateFilter.label}
                    </Text>
                  )}
                  {result.target?.ajaxEndpoint && (
                    <Text style={{ fontSize: 11 }}>
                      Data endpoint:{" "}
                      <Text code style={{ fontSize: 10 }}>
                        {result.target.ajaxEndpoint}
                      </Text>
                    </Text>
                  )}
                  {result.warnings?.length > 0 && (
                    <Space
                      direction="vertical"
                      size={1}
                      style={{ marginTop: 4 }}
                    >
                      {result.warnings.map((w, i) => (
                        <Text key={i} type="secondary" style={{ fontSize: 10 }}>
                          {w}
                        </Text>
                      ))}
                    </Space>
                  )}
                </Space>
              ),
            },
          ]}
        />
      )}

      {/* ── MongoDB Backup card ────────────────────────────────────── */}
      <Card
        size="small"
        title={
          <Text style={{ fontSize: 12 }}>MongoDB Backup &amp; Auto-Sync</Text>
        }
        extra={
          <Space wrap>
            <Popconfirm
              title="Clear all backed-up records?"
              onConfirm={clearRecords}
              okText="Clear"
              okType="danger"
            >
              <Button
                size="small"
                danger
                icon={<DeleteOutlined />}
                disabled={syncing || recTotal === 0}
              >
                Clear
              </Button>
            </Popconfirm>
            <Popconfirm
              title="Remove duplicate records?"
              description="Keeps the most recently synced copy of each duplicate. This cannot be undone."
              onConfirm={deduplicateRecords}
              okText="Remove Duplicates"
              okType="danger"
            >
              <Button
                size="small"
                icon={<FilterOutlined />}
                loading={deduping}
                disabled={syncing || recTotal === 0}
              >
                Remove Duplicates
              </Button>
            </Popconfirm>
            <Button
              size="small"
              icon={<DownloadOutlined />}
              onClick={exportCsv}
              disabled={recTotal === 0}
            >
              Export CSV
            </Button>
            <Tooltip
              title={
                !hasSession
                  ? 'Run "Load Listing" first'
                  : "Sync only new records"
              }
            >
              <Button
                size="small"
                onClick={() => startSync("incremental")}
                loading={syncing && syncJob?.mode === "incremental"}
                disabled={!hasSession || syncing}
                icon={
                  <SyncOutlined
                    spin={syncing && syncJob?.mode === "incremental"}
                  />
                }
              >
                Sync New
              </Button>
            </Tooltip>
            <Tooltip
              title={
                !hasSession
                  ? 'Run "Load Listing" first'
                  : "Re-fetch records from Jan 1, 2026 to present"
              }
            >
              <Button
                size="small"
                type="primary"
                onClick={() => startSync("full")}
                loading={syncing && syncJob?.mode === "full"}
                disabled={!hasSession || syncing}
                icon={
                  <SyncOutlined spin={syncing && syncJob?.mode === "full"} />
                }
              >
                Full Sync
              </Button>
            </Tooltip>
            {syncing && (
              <Popconfirm
                title="Stop the current sync?"
                onConfirm={stopSync}
                okText="Stop"
                okType="danger"
              >
                <Button size="small" danger icon={<StopOutlined />}>
                  Stop
                </Button>
              </Popconfirm>
            )}
          </Space>
        }
      >
        <Row gutter={[16, 8]}>
          <Col xs={24} sm={6}>
            <Statistic
              title="Backed-up Records"
              value={recStats?.total ?? 0}
              prefix={<DatabaseOutlined />}
              valueStyle={{ fontSize: 18 }}
            />
          </Col>
          <Col xs={24} sm={6}>
            <Statistic
              title="Last Synced"
              value={
                recStats?.lastSyncedAt
                  ? new Date(recStats.lastSyncedAt).toLocaleString()
                  : "Never"
              }
              valueStyle={{ fontSize: 12 }}
            />
          </Col>
          <Col xs={24} sm={6}>
            <Space direction="vertical" size={4}>
              <Text type="secondary" style={{ fontSize: 11 }}>
                Auto-Sync
              </Text>
              <Space size={8}>
                <Switch
                  size="small"
                  checked={autoSync.enabled}
                  onChange={toggleAutoSync}
                />
                <Select
                  size="small"
                  value={autoSyncIntervalMin}
                  style={{ width: 110 }}
                  onChange={changeAutoSyncInterval}
                  options={[
                    { label: "Every 15 min", value: 15 },
                    { label: "Every 30 min", value: 30 },
                    { label: "Every 1 hour", value: 60 },
                    { label: "Every 2 hours", value: 120 },
                  ]}
                />
              </Space>
              <Text type="secondary" style={{ fontSize: 10 }}>
                {autoSync.enabled
                  ? `Next sync in ~${autoSyncIntervalMin} min`
                  : "Auto-sync is off"}
              </Text>
            </Space>
          </Col>
          <Col xs={24} sm={6}>
            {syncJob && (
              <Space direction="vertical" size={2} style={{ width: "100%" }}>
                <Text style={{ fontSize: 11 }}>
                  <Tag
                    color={
                      syncJob.status === "running"
                        ? "processing"
                        : syncJob.status === "done"
                          ? "success"
                          : syncJob.status === "stopped"
                            ? "warning"
                            : "error"
                    }
                    style={{ fontSize: 10 }}
                  >
                    {syncJob.status}
                  </Tag>
                  {syncJob.mode} — {(syncJob.fetched ?? 0).toLocaleString()}/
                  {(syncJob.total ?? 0).toLocaleString()} fetched |{" "}
                  {(syncJob.inserted ?? 0) + (syncJob.updated ?? 0)} new/updated
                  | {syncJob.skipped ?? 0} skipped
                  {syncJob.scanned
                    ? ` | ${syncJob.scanned.toLocaleString()} scanned`
                    : ""}
                </Text>
                {syncJob.dateFilter?.label && (
                  <Text type="secondary" style={{ fontSize: 10 }}>
                    {syncJob.dateFilter.label}
                  </Text>
                )}
                {(syncJob.status === "running" ||
                  syncJob.status === "stopped") && (
                  <Progress
                    percent={
                      syncJob.total > 0
                        ? Math.min(
                            100,
                            Math.round(
                              ((syncJob.fetched ?? 0) / syncJob.total) * 100,
                            ),
                          )
                        : 0
                    }
                    size="small"
                    status={
                      syncJob.status === "running" ? "active" : "exception"
                    }
                    format={() =>
                      `${(syncJob.fetched ?? 0).toLocaleString()} / ${(syncJob.total ?? 0).toLocaleString()}`
                    }
                  />
                )}
                {syncJob.errors?.map((e, i) => (
                  <Text key={i} type="danger" style={{ fontSize: 10 }}>
                    {e}
                  </Text>
                ))}
              </Space>
            )}
          </Col>
        </Row>
      </Card>

      {/* ── Records table ──────────────────────────────────────────── */}
      <Card
        size="small"
        title={
          <Text style={{ fontSize: 12 }}>
            {showingLivePreview ? (
              <>
                {livePreview.isAll
                  ? "Live IIS Records (Jan 2026+)"
                  : "Live IIS Preview"}{" "}
                — <strong>{displayedTotal.toLocaleString()}</strong>
                {livePreview.isAll && livePreview.totalOnIis > 0 ? (
                  <>
                    {" "}
                    matched of{" "}
                    <strong>
                      {livePreview.totalOnIis.toLocaleString()}
                    </strong>{" "}
                    on IIS
                  </>
                ) : liveTotal > displayedTotal ? (
                  <>
                    {" "}
                    shown of <strong>{liveTotal.toLocaleString()}</strong> on
                    IIS
                  </>
                ) : (
                  " shown"
                )}
              </>
            ) : (
              <>
                Backed-up IIS Transaction Records —{" "}
                <strong>{recTotal.toLocaleString()}</strong> in DB
              </>
            )}
          </Text>
        }
        extra={
          <Space>
            {showingLivePreview ? (
              <Space>
                <Tooltip
                  title={
                    !hasSession
                      ? 'Run "Load Listing" first'
                      : "Save all loaded records to MongoDB"
                  }
                >
                  <Button
                    size="small"
                    type="primary"
                    icon={<DatabaseOutlined />}
                    onClick={() => startSync("full")}
                    disabled={!hasSession || syncing}
                    loading={syncing}
                  >
                    Backup to MongoDB
                  </Button>
                </Tooltip>
                <Button size="small" onClick={() => setRecordView("backup")}>
                  Show Backups
                </Button>
              </Space>
            ) : livePreview.rows.length > 0 ? (
              <Button size="small" onClick={() => setRecordView("live")}>
                Show Live Preview
              </Button>
            ) : null}
            <Input.Search
              size="small"
              placeholder="Search IIS No., company, sender…"
              value={recSearchInput}
              onChange={(e) => setRecSearchInput(e.target.value)}
              onSearch={handleSearch}
              disabled={showingLivePreview}
              allowClear
              onClear={() => {
                setRecSearchInput("");
                setRecSearch("");
                setRecPage(1);
                loadRecords(1, recPageSize, "", recSort);
              }}
              style={{ width: 240 }}
              enterButton={<SearchOutlined />}
            />
            <Button
              size="small"
              icon={<ReloadOutlined />}
              onClick={() => {
                if (showingLivePreview) loadIisTransactions();
                else loadRecords(recPage, recPageSize, recSearch, recSort);
              }}
            />
          </Space>
        }
      >
        <Table
          className="iis-link-loader-table"
          size="small"
          loading={showingLivePreview ? loading || loadingAll : recLoading}
          dataSource={displayedRecords}
          columns={recordColumns}
          rowKey={(record) => record._id || record.iisNo}
          scroll={{ x: 1400 }}
          onChange={
            showingLivePreview
              ? async (pagination) => {
                  const newPage = pagination.current;
                  const newPageSize = pagination.pageSize;
                  setLivePage(newPage);
                  setLivePageSize(newPageSize);
                  await loadLivePage(newPage, newPageSize);
                }
              : handleTableChange
          }
          pagination={
            showingLivePreview
              ? {
                  current: livePage,
                  pageSize: livePageSize,
                  total: livePreview.total,
                  showSizeChanger: true,
                  pageSizeOptions: ["10", "25", "50", "100"],
                  showTotal: (t, range) =>
                    `${range[0]}\u2013${range[1]} of ${t.toLocaleString()} on IIS`,
                  size: "small",
                }
              : {
                  current: recPage,
                  pageSize: recPageSize,
                  total: recTotal,
                  showSizeChanger: true,
                  pageSizeOptions: ["10", "25", "50", "100"],
                  showTotal: (t, range) =>
                    `${range[0]}–${range[1]} of ${t.toLocaleString()}`,
                  size: "small",
                }
          }
          locale={{
            emptyText: showingLivePreview
              ? 'No live IIS preview rows loaded yet — click "Load Listing".'
              : (recStats?.total ?? 0) === 0
                ? 'No records synced yet — click "Sync New" or "Full Sync" to populate.'
                : "No records match your search.",
          }}
        />
      </Card>

      {/* ── Record details modal ───────────────────────────────────── */}
      <Modal
        open={!!selectedRecord}
        onCancel={() => setSelectedRecord(null)}
        footer={<Button onClick={() => setSelectedRecord(null)}>Close</Button>}
        title={
          <Space>
            <DatabaseOutlined />
            <Text strong>Transaction Detail — {selectedRecord?.iisNo}</Text>
          </Space>
        }
        width={800}
        destroyOnHidden
      >
        {selectedRecord && (
          <Descriptions
            bordered
            size="small"
            column={1}
            labelStyle={{ width: 180, fontWeight: 500, fontSize: 12 }}
            contentStyle={{ fontSize: 12 }}
          >
            <Descriptions.Item label="IIS No.">
              <Text code>{selectedRecord.iisNo}</Text>
            </Descriptions.Item>
            <Descriptions.Item label="Company">
              {selectedRecord.companyDetails || "—"}
            </Descriptions.Item>
            <Descriptions.Item label="Transaction">
              {selectedRecord.transactionDetails || "—"}
            </Descriptions.Item>
            <Descriptions.Item label="Sender">
              {selectedRecord.sender || "—"}
            </Descriptions.Item>
            <Descriptions.Item label="Receiver">
              {selectedRecord.receiver || "—"}
            </Descriptions.Item>
            <Descriptions.Item label="Start Date">
              {selectedRecord.startDate || "—"}
            </Descriptions.Item>
            <Descriptions.Item label="Working Days Processed">
              {selectedRecord.workingDaysProcessed || "—"}
            </Descriptions.Item>
            <Descriptions.Item label="Date Last Acted">
              {selectedRecord.dateLastActed || "—"}
            </Descriptions.Item>
            <Descriptions.Item label="Days from Last Acted">
              {(() => {
                const n = parseInt(selectedRecord.daysFromLastActed, 10);
                if (isNaN(n)) return "—";
                const color = n > 30 ? "red" : n > 14 ? "orange" : "green";
                return (
                  <Tag color={color}>
                    {n} day{n !== 1 ? "s" : ""}
                  </Tag>
                );
              })()}
            </Descriptions.Item>
            <Descriptions.Item label="Action">
              {selectedRecord.action || "—"}
            </Descriptions.Item>
            <Descriptions.Item label="Remarks">
              <Text type="secondary">{selectedRecord.remarks || "—"}</Text>
            </Descriptions.Item>
            <Descriptions.Item label="First Seen">
              {selectedRecord.firstSeenAt
                ? new Date(selectedRecord.firstSeenAt).toLocaleString()
                : "—"}
            </Descriptions.Item>
            <Descriptions.Item label="Last Synced">
              {selectedRecord.lastSyncedAt
                ? new Date(selectedRecord.lastSyncedAt).toLocaleString()
                : "—"}
            </Descriptions.Item>
          </Descriptions>
        )}
      </Modal>
    </Flex>
  );
}

// ── Local Storage ────────────────────────────────────────────────
function LocalStorageTab() {
  const [rows, setRows] = useState([]);

  const refresh = useCallback(() => {
    const items = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      const value = localStorage.getItem(key) || "";
      items.push({
        scope: "localStorage",
        key,
        value: `Protected (${value.length} chars)`,
      });
    }
    for (let i = 0; i < sessionStorage.length; i++) {
      const key = sessionStorage.key(i);
      const value = sessionStorage.getItem(key) || "";
      items.push({
        scope: "sessionStorage",
        key,
        value: key.includes("cryptoKey")
          ? "Session encryption key"
          : `Protected (${value.length} chars)`,
      });
    }
    setRows(items);
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const columns = [
    {
      title: "Scope",
      dataIndex: "scope",
      key: "scope",
      width: 130,
      render: (v) => <Tag style={{ fontSize: 11 }}>{v}</Tag>,
    },
    {
      title: "Key",
      dataIndex: "key",
      key: "key",
      width: "42%",
      render: (v) => (
        <Text code style={{ fontSize: 11 }}>
          {v}
        </Text>
      ),
    },
    {
      title: "Value",
      dataIndex: "value",
      key: "value",
      render: (v) => (
        <Text type="secondary" style={{ fontSize: 11 }}>
          {v}
        </Text>
      ),
    },
  ];

  return (
    <Card
      size="small"
      extra={
        <Button size="small" icon={<ReloadOutlined />} onClick={refresh}>
          Refresh
        </Button>
      }
    >
      {rows.length === 0 ? (
        <Text type="secondary">No localStorage entries found.</Text>
      ) : (
        <Table
          dataSource={rows}
          columns={columns}
          pagination={false}
          size="small"
          rowKey={(r) => `${r.scope}:${r.key}`}
        />
      )}
    </Card>
  );
}

const RAW_DATA_FIELDS = [
  "transactionNo",
  "companyEmbId",
  "companyName",
  "subject",
  "type",
  "status",
  "senderName",
  "receiverName",
  "dateStarted",
  "workingDays",
  "dateLastActed",
  "daysFromLastActed",
  "actionTaken",
  "remarks",
  "sheetName",
  "sourceFile",
];

const csvEscape = (value) => `"${String(value ?? "").replace(/"/g, '""')}"`;

function RawDataTab() {
  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [searchInput, setSearchInput] = useState("");
  const [filters, setFilters] = useState({
    search: "",
    type: [],
    status: [],
    sourceFile: [],
    dateRange: null,
  });
  const [pagination, setPagination] = useState({ current: 1, pageSize: 25 });
  const [sorter, setSorter] = useState({
    field: "uploadedAt",
    order: "descend",
  });
  const [detailRow, setDetailRow] = useState(null);
  const [editingRow, setEditingRow] = useState(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [form] = Form.useForm();

  const filterParams = useCallback(
    (nextPagination, nextSorter, exportMode = false) => ({
      page: nextPagination.current,
      pageSize: nextPagination.pageSize,
      search: filters.search || undefined,
      type: filters.type.length ? filters.type.join(",") : undefined,
      status: filters.status.length ? filters.status.join(",") : undefined,
      sourceFile: filters.sourceFile.length
        ? filters.sourceFile.join(",")
        : undefined,
      dateFrom: filters.dateRange?.[0]?.format?.("YYYY-MM-DD") || undefined,
      dateTo: filters.dateRange?.[1]?.format?.("YYYY-MM-DD") || undefined,
      sortField: nextSorter.field,
      sortOrder: nextSorter.order,
      export: exportMode || undefined,
    }),
    [filters],
  );

  const loadRows = useCallback(
    async (nextPagination, nextSorter) => {
      setLoading(true);
      try {
        const { data } = await transactionApi.getRaw(
          filterParams(nextPagination, nextSorter),
        );
        setRows(data.data || []);
        setTotal(data.total || 0);
        setPagination({
          current: data.page || nextPagination.current,
          pageSize: data.pageSize || nextPagination.pageSize,
        });
      } catch (error) {
        Swal.fire("Error", getApiMessage(error), "error");
      } finally {
        setLoading(false);
      }
    },
    [filterParams],
  );

  useEffect(() => {
    loadRows({ current: 1, pageSize: pagination.pageSize }, sorter);
  }, [filters, loadRows, pagination.pageSize, sorter]);

  const typeOptions = useMemo(
    () =>
      Array.from(new Set(rows.map((row) => row.type).filter(Boolean)))
        .sort()
        .map((value) => ({ value, label: value })),
    [rows],
  );
  const statusOptions = useMemo(
    () =>
      Array.from(new Set(rows.map((row) => row.status).filter(Boolean)))
        .sort()
        .map((value) => ({ value, label: value })),
    [rows],
  );
  const sourceOptions = useMemo(
    () =>
      Array.from(new Set(rows.map((row) => row.sourceFile).filter(Boolean)))
        .sort()
        .map((value) => ({ value, label: value })),
    [rows],
  );

  const applySearch = () =>
    setFilters((prev) => ({ ...prev, search: searchInput }));

  const resetFilters = () => {
    setSearchInput("");
    setFilters({
      search: "",
      type: [],
      status: [],
      sourceFile: [],
      dateRange: null,
    });
    setSorter({ field: "uploadedAt", order: "descend" });
  };

  const openEditor = (row = null) => {
    setEditingRow(row);
    form.setFieldsValue(
      row || {
        status: "Pending",
        type: "IIS",
        workingDays: 0,
        daysFromLastActed: 0,
      },
    );
    setEditorOpen(true);
  };

  const saveRow = async () => {
    setSaving(true);
    try {
      const values = await form.validateFields();
      if (editingRow?.id) await transactionApi.updateRaw(editingRow.id, values);
      else await transactionApi.createRaw(values);
      setEditorOpen(false);
      setEditingRow(null);
      loadRows(pagination, sorter);
      Swal.fire({
        icon: "success",
        title: editingRow?.id ? "Raw row updated" : "Raw row created",
        timer: 1800,
        showConfirmButton: false,
      });
    } catch (error) {
      if (error?.errorFields) return;
      Swal.fire("Error", getApiMessage(error), "error");
    } finally {
      setSaving(false);
    }
  };

  const deleteRow = async (row) => {
    try {
      await transactionApi.deleteRaw(row.id);
      loadRows(pagination, sorter);
      Swal.fire({
        icon: "success",
        title: "Raw row deleted",
        timer: 1600,
        showConfirmButton: false,
      });
    } catch (error) {
      Swal.fire("Error", getApiMessage(error), "error");
    }
  };

  const exportRows = async () => {
    try {
      const { data } = await transactionApi.getRaw(
        filterParams({ current: 1, pageSize: 500 }, sorter, true),
      );
      const allRows = data.data || [];
      if (!allRows.length)
        return Swal.fire(
          "No rows",
          "No raw data matched the current filters.",
          "info",
        );
      const csv = [
        RAW_DATA_FIELDS.join(","),
        ...allRows.map((row) =>
          RAW_DATA_FIELDS.map((field) => csvEscape(row[field])).join(","),
        ),
      ].join("\n");
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `iis-raw-data-${Date.now()}.csv`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      Swal.fire("Error", getApiMessage(error), "error");
    }
  };

  const columns = [
    {
      title: "IIS No.",
      dataIndex: "transactionNo",
      key: "transactionNo",
      width: 100,
      sorter: true,
      render: (value) => (
        <Text code style={{ fontSize: 11 }}>
          {value || "-"}
        </Text>
      ),
    },
    {
      title: "Company / Subject",
      key: "companyName",
      sorter: true,
      width: 280,
      render: (_, row) => (
        <Flex vertical>
          <Text strong style={{ fontSize: 12 }}>
            {row.companyName || "No company"}
          </Text>
          <Text type="secondary" style={{ fontSize: 11 }}>
            {row.subject || "No subject"}
          </Text>
        </Flex>
      ),
    },
    {
      title: "Sender",
      dataIndex: "senderName",
      key: "senderName",
      width: 150,
      sorter: true,
      render: (value) => <Text style={{ fontSize: 11 }}>{value || "-"}</Text>,
    },
    {
      title: "Receiver",
      dataIndex: "receiverName",
      key: "receiverName",
      width: 150,
      sorter: true,
      render: (value) => <Text style={{ fontSize: 11 }}>{value || "-"}</Text>,
    },
    {
      title: "Type",
      dataIndex: "type",
      key: "type",
      width: 170,
      render: (value) => (value ? <Tag color="blue">{value}</Tag> : "-"),
    },
    {
      title: "Status",
      dataIndex: "status",
      key: "status",
      width: 120,
      render: (value) =>
        value ? (
          <Tag
            color={
              String(value).toLowerCase().includes("complete")
                ? "green"
                : "orange"
            }
          >
            {value}
          </Tag>
        ) : (
          "-"
        ),
    },
    {
      title: "Last Acted",
      dataIndex: "dateLastActed",
      key: "dateLastActed",
      width: 145,
      sorter: true,
      render: (value) => <Text style={{ fontSize: 11 }}>{value || "-"}</Text>,
    },
    {
      title: "Days",
      dataIndex: "daysFromLastActed",
      key: "daysFromLastActed",
      width: 90,
      sorter: true,
      render: (value) => (
        <Badge
          count={Number(value || 0)}
          showZero
          color={Number(value || 0) > 30 ? "#ff4d4f" : "#1677ff"}
        />
      ),
    },
    {
      title: "Actions",
      key: "actions",
      fixed: "right",
      width: 128,
      render: (_, row) => (
        <Space size={4}>
          <Tooltip title="Details">
            <Button
              size="small"
              shape="circle"
              icon={<InfoCircleOutlined />}
              onClick={() => setDetailRow(row)}
            />
          </Tooltip>
          <Tooltip title="Edit">
            <Button
              size="small"
              shape="circle"
              icon={<EditOutlined />}
              onClick={() => openEditor(row)}
            />
          </Tooltip>
          <Popconfirm
            title="Delete raw row?"
            okText="Delete"
            okButtonProps={{ danger: true }}
            onConfirm={() => deleteRow(row)}
          >
            <Button
              size="small"
              shape="circle"
              danger
              icon={<DeleteOutlined />}
            />
          </Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <Flex vertical gap={12}>
      <Card size="small">
        <Flex gap={8} wrap="wrap" align="center">
          <Input
            style={{ width: 260 }}
            prefix={<SearchOutlined />}
            placeholder="Search raw data"
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            onPressEnter={applySearch}
            allowClear
          />
          <Button icon={<SearchOutlined />} onClick={applySearch}>
            Search
          </Button>
          <Select
            mode="multiple"
            allowClear
            style={{ minWidth: 160 }}
            placeholder="Type"
            value={filters.type}
            onChange={(type) => setFilters((prev) => ({ ...prev, type }))}
            options={typeOptions}
          />
          <Select
            mode="multiple"
            allowClear
            style={{ minWidth: 160 }}
            placeholder="Status"
            value={filters.status}
            onChange={(status) => setFilters((prev) => ({ ...prev, status }))}
            options={statusOptions}
          />
          <Select
            mode="multiple"
            allowClear
            style={{ minWidth: 210 }}
            placeholder="Source file"
            value={filters.sourceFile}
            onChange={(sourceFile) =>
              setFilters((prev) => ({ ...prev, sourceFile }))
            }
            options={sourceOptions}
          />
          <DatePicker.RangePicker
            value={filters.dateRange}
            onChange={(dateRange) =>
              setFilters((prev) => ({ ...prev, dateRange }))
            }
          />
          <Button icon={<ReloadOutlined />} onClick={resetFilters}>
            Reset
          </Button>
          <Button icon={<DownloadOutlined />} onClick={exportRows}>
            Export
          </Button>
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => openEditor()}
          >
            New Row
          </Button>
        </Flex>
      </Card>

      <Card
        size="small"
        title={
          <Space>
            <DatabaseOutlined /> RAW Data
          </Space>
        }
        extra={
          <Text type="secondary" style={{ fontSize: 12 }}>
            {total.toLocaleString()} row{total === 1 ? "" : "s"}
          </Text>
        }
      >
        <Table
          rowKey="id"
          size="small"
          loading={loading}
          dataSource={rows}
          columns={columns}
          scroll={{ x: 1360 }}
          pagination={{
            current: pagination.current,
            pageSize: pagination.pageSize,
            total,
            showSizeChanger: true,
            pageSizeOptions: [10, 25, 50, 100, 250],
            showTotal: (count) =>
              `${count.toLocaleString()} raw row${count === 1 ? "" : "s"}`,
          }}
          onChange={(nextPagination, _filters, tableSorter) => {
            const nextSorter = {
              field: tableSorter.field || "uploadedAt",
              order: tableSorter.order || "descend",
            };
            setSorter(nextSorter);
            loadRows(nextPagination, nextSorter);
          }}
        />
      </Card>

      <Modal
        title={editingRow ? "Edit Raw Data Row" : "Create Raw Data Row"}
        open={editorOpen}
        onCancel={() => setEditorOpen(false)}
        onOk={saveRow}
        confirmLoading={saving}
        width={840}
        okText={editingRow ? "Save" : "Create"}
      >
        <Form form={form} layout="vertical">
          <Row gutter={12}>
            <Col xs={24} md={8}>
              <Form.Item
                name="transactionNo"
                label="IIS No."
                rules={[{ required: true, message: "Enter an IIS number." }]}
              >
                <Input />
              </Form.Item>
            </Col>
            <Col xs={24} md={8}>
              <Form.Item name="type" label="Type">
                <Input />
              </Form.Item>
            </Col>
            <Col xs={24} md={8}>
              <Form.Item name="status" label="Status">
                <Input />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item name="companyEmbId" label="Company EMB ID">
                <Input />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item name="companyName" label="Company Name">
                <Input />
              </Form.Item>
            </Col>
            <Col xs={24}>
              <Form.Item name="subject" label="Subject">
                <Input />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item name="senderName" label="Sender">
                <Input />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item name="receiverName" label="Receiver">
                <Input />
              </Form.Item>
            </Col>
            <Col xs={24} md={8}>
              <Form.Item name="dateStarted" label="Date Started">
                <Input />
              </Form.Item>
            </Col>
            <Col xs={24} md={8}>
              <Form.Item name="workingDays" label="Working Days">
                <InputNumber min={0} style={{ width: "100%" }} />
              </Form.Item>
            </Col>
            <Col xs={24} md={8}>
              <Form.Item name="dateLastActed" label="Date Last Acted">
                <Input />
              </Form.Item>
            </Col>
            <Col xs={24} md={8}>
              <Form.Item name="daysFromLastActed" label="Days From Last Acted">
                <InputNumber min={0} style={{ width: "100%" }} />
              </Form.Item>
            </Col>
            <Col xs={24} md={8}>
              <Form.Item name="sheetName" label="Sheet">
                <Input />
              </Form.Item>
            </Col>
            <Col xs={24} md={8}>
              <Form.Item name="sourceFile" label="Source File">
                <Input />
              </Form.Item>
            </Col>
            <Col xs={24}>
              <Form.Item name="actionTaken" label="Action Taken">
                <Input.TextArea rows={2} />
              </Form.Item>
            </Col>
            <Col xs={24}>
              <Form.Item name="remarks" label="Remarks">
                <Input.TextArea rows={2} />
              </Form.Item>
            </Col>
          </Row>
        </Form>
      </Modal>

      <Modal
        title="Raw Data Details"
        open={Boolean(detailRow)}
        onCancel={() => setDetailRow(null)}
        footer={<Button onClick={() => setDetailRow(null)}>Close</Button>}
        width={860}
      >
        {detailRow && (
          <Descriptions bordered size="small" column={1}>
            {RAW_DATA_FIELDS.map((field) => (
              <Descriptions.Item key={field} label={field}>
                {String(detailRow[field] ?? "-")}
              </Descriptions.Item>
            ))}
          </Descriptions>
        )}
      </Modal>
    </Flex>
  );
}

function AboutTab() {
  return (
    <Card size="small">
      <Flex vertical gap={8}>
        <Title level={5} style={{ margin: 0, fontSize: 14 }}>
          EMBR3 IIS Transaction Monitoring System
        </Title>
        <Text type="secondary" style={{ fontSize: 12 }}>
          Version 1.0.0
        </Text>
        <Divider style={{ margin: "8px 0" }} />
        <Text style={{ fontSize: 12 }}>
          Real-time IIS transaction monitoring and performance analytics
          platform.
        </Text>
        <Text type="secondary" style={{ fontSize: 11 }}>
          Built with React, Ant Design, Express and MongoDB.
        </Text>
      </Flex>
    </Card>
  );
}

// ── Main page ────────────────────────────────────────────────────
const mkLabel = (icon, text, collapsed) =>
  collapsed ? (
    <Tooltip title={text} placement="right">
      <span
        style={{
          fontSize: 15,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          width: 24,
          height: 24,
        }}
      >
        {icon}
      </span>
    </Tooltip>
  ) : (
    <span
      style={{ fontSize: 12, display: "flex", alignItems: "center", gap: 7 }}
    >
      {icon && <span style={{ opacity: 0.75 }}>{icon}</span>}
      {text}
    </span>
  );

const TAB_DEFS = [
  {
    key: "system",
    icon: <DatabaseOutlined />,
    text: "System & Database",
    children: <SystemStatusTab />,
  },
  {
    key: "hrpms",
    icon: <SyncOutlined />,
    text: "HRPMS DB Config",
    children: <HrpmsConfigTab />,
  },
  {
    key: "raw-data",
    icon: <DatabaseOutlined />,
    text: "RAW Data",
    children: <RawDataTab />,
  },
  {
    key: "logs",
    icon: <FileTextOutlined />,
    text: "App Logs",
    children: <LogsTab />,
  },
  {
    key: "users",
    icon: <LockOutlined />,
    text: "User Account Manager",
    children: <UsersTab />,
  },
  {
    key: "security",
    icon: <SafetyCertificateOutlined />,
    text: "Security Status",
    children: <SecurityTab />,
  },
  {
    key: "storage",
    icon: <HddOutlined />,
    text: "Secure Storage",
    children: <LocalStorageTab />,
  },
  {
    key: "about",
    icon: <InfoCircleOutlined />,
    text: "About",
    children: <AboutTab />,
  },
];

export default function DeveloperManagerPage() {
  const location = useLocation();
  const [tabsCollapsed, setTabsCollapsed] = useState(false);
  const [activeTab, setActiveTab] = useState(() => {
    const tab = new URLSearchParams(location.search).get("tab");
    return TAB_DEFS.some((def) => def.key === tab) ? tab : "system";
  });

  useEffect(() => {
    const tab = new URLSearchParams(location.search).get("tab");
    if (tab && TAB_DEFS.some((def) => def.key === tab)) setActiveTab(tab);
    else if (tab) setActiveTab("system");
  }, [location.search]);

  const tabs = useMemo(
    () =>
      TAB_DEFS.map((t) => ({
        key: t.key,
        label: mkLabel(t.icon, t.text, tabsCollapsed),
        children: t.children,
      })),
    [tabsCollapsed],
  );
  const activePane = tabs.find((tab) => tab.key === activeTab) || tabs[0];

  return (
    <div className="page-container">
      <div className="page-header">
        <div>
          <Title level={4} style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>
            Developer Manager
          </Title>
          <Text type="secondary" style={{ fontSize: 12 }}>
            System diagnostics, database operations &amp; user management
          </Text>
        </div>
      </div>
      <div
        className={`developer-tabs-shell ${tabsCollapsed ? "is-collapsed" : ""}`}
      >
        <aside className="developer-tabs-sidebar">
          <div className="developer-tabs-list">
            {tabs.map((tab) => {
              const active = tab.key === activePane.key;
              const raw = TAB_DEFS.find((def) => def.key === tab.key);
              return (
                <Tooltip
                  key={tab.key}
                  title={tabsCollapsed ? raw?.text : ""}
                  placement="right"
                >
                  <Button
                    type={active ? "primary" : "text"}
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
            <Tooltip
              title={tabsCollapsed ? "Expand panel" : "Collapse panel"}
              placement="right"
            >
              <Button
                type="text"
                size="small"
                icon={
                  tabsCollapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />
                }
                onClick={() => setTabsCollapsed((v) => !v)}
                className="developer-tabs-collapse"
                aria-label={
                  tabsCollapsed ? "Expand tab panel" : "Collapse tab panel"
                }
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
