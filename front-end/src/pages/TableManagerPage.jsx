import {
  ClockCircleOutlined,
  DatabaseOutlined,
  EyeOutlined,
  FieldTimeOutlined,
  FilterOutlined,
  IdcardOutlined,
  ReloadOutlined,
  SearchOutlined,
  TeamOutlined,
  UserOutlined,
} from "@ant-design/icons";
import {
  Avatar,
  Badge,
  Button,
  Card,
  Col,
  Collapse,
  Descriptions,
  Divider,
  Empty,
  Input,
  Modal,
  Pagination,
  Row,
  Select,
  Skeleton,
  Space,
  Spin,
  Statistic,
  Table,
  Tabs,
  Tag,
  Tooltip,
  Typography,
  message,
} from "antd";
import { motion } from "framer-motion";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useAuth } from "../context/useAuth.js";
import ResignedEmployeesTable from "../components/ResignedEmployeesTable.jsx";
import { getApiMessage, personnelApi, transactionApi } from "../services/api.js";
import { hasAccess } from "../utils/accessPolicy.js";
import { secureSessionStorage } from "../utils/secureStorage.js";
import {
  formatMonitoringDate,
  getLatestPendingEntry,
} from "../utils/iisMonitoringSummary.js";
import { buildReceiverGroups, formatDateTime, initials, normalizeName, statusColor, typeColor } from "../utils/iisTransactions.js";

const { Text, Title } = Typography;

let _monitoringCache = null;
let _monitoringPersonnelCache = null;
let _monitoringRequest = null;
const MONITORING_CACHE_KEY = "embr3.iisMonitoring.rows.v5";

const loadSessionMonitoringCache = async () => {
  if (_monitoringCache) return _monitoringCache;
  const cached = await secureSessionStorage.getItem(MONITORING_CACHE_KEY).catch(() => null);
  if (!cached || !Array.isArray(cached.rows)) return null;
  _monitoringCache = cached.rows;
  _monitoringPersonnelCache = Array.isArray(cached.personnelRows) ? cached.personnelRows : [];
  return _monitoringCache;
};

const saveSessionMonitoringCache = (rows, personnelRows) => {
  _monitoringCache = rows;
  _monitoringPersonnelCache = personnelRows;
  secureSessionStorage.setItem(MONITORING_CACHE_KEY, { rows, personnelRows }).catch(() => {});
};

const clearSessionMonitoringCache = () => {
  _monitoringCache = null;
  _monitoringPersonnelCache = null;
  _monitoringRequest = null;
  secureSessionStorage.removeItem(MONITORING_CACHE_KEY);
};

const AVATAR_COLORS = [
  "#1677ff",
  "#0891b2",
  "#10b981",
  "#f59e0b",
  "#e11d48",
  "#7c3aed",
  "#0f766e",
  "#db2777",
];

const colorFromName = (name = "") => {
  const score = [...name].reduce(
    (total, char) => total + char.charCodeAt(0),
    0,
  );
  return AVATAR_COLORS[score % AVATAR_COLORS.length];
};

const toNumber = (value) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
};

const countColor = (count) =>
  count <= 0
    ? "#8c8c8c"
    : count <= 5
      ? "#52c41a"
      : count <= 20
        ? "#fa8c16"
        : "#ff4d4f";
const avgDaysColor = (days) =>
  days <= 7 ? "success" : days <= 30 ? "warning" : "error";

const formatMDY = (isoDate) => {
  if (!isoDate) return '';
  const d = new Date(isoDate);
  if (Number.isNaN(d.getTime())) return '';
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  return `${m}/${dd}/${d.getUTCFullYear()}`;
};

const formatAvgDays = (value) => {
  const total = toNumber(value);
  if (total === 0) return '0d';
  const days = Math.floor(total);
  const hours = Math.round((total - days) * 24);
  if (days === 0) return `${hours}h`;
  if (hours === 0) return `${days}d`;
  return `${days}d ${hours}h`;
};

const parseEnvJson = (rawValue, fallback = {}) => {
  const raw = String(rawValue || '').trim().replace(/^['"]|['"]$/g, '');
  if (!raw) return fallback;
  try {
    return { ...fallback, ...JSON.parse(raw.replace(/,\s*([}\]])/g, '$1')) };
  } catch {
    return fallback;
  }
};

const DEFAULT_SECTION_DIVISION_MAP = {
  CHWPS: 'CPD',
  AWPS: 'CPD',
  EIAS: 'CPD',
  EIA: 'CPD',
  AMTSS: 'EMED',
  WAQMS: 'EMED',
  ESWM: 'EMED',
  CHWMS: 'EMED',
  ACCOUNTING: 'FAD',
  BUDGET: 'FAD',
  CASHIER: 'FAD',
  FINANCE: 'FAD',
  PERSONNEL: 'FAD',
  PGSU: 'FAD',
  RECORDS: 'FAD',
  EEIU: 'ORD',
  ORD: 'ORD',
  PISMU: 'ORD',
  MBCU: 'ORD',
  PEMU: 'ORD',
  LABORATORY: 'ORD',
  LEGAL: 'ORD',
  COA: 'SPECIALIZED TEAM',
  GAD: 'SPECIALIZED TEAM',
};

// Parse VITE_SECTION_DIVISION_MAP: section acronym to division code
const SECTION_DIVISION_MAP = parseEnvJson(import.meta.env.VITE_SECTION_DIVISION_MAP, DEFAULT_SECTION_DIVISION_MAP);

// Parse VITE_DIVISION_ACRONYMS: full division name to acronym code
const DIVISION_ACRONYMS_MAP = parseEnvJson(import.meta.env.VITE_DIVISION_ACRONYMS, {});

const normalizeDiv = (value = '', section = '') => {
  const trimmed = String(value).trim();
  const sectionDivision = SECTION_DIVISION_MAP[section] || '';
  if (sectionDivision) return sectionDivision;
  if (!trimmed || /^unassigned$/i.test(trimmed)) return sectionDivision || trimmed;
  return DIVISION_ACRONYMS_MAP[trimmed] || trimmed || sectionDivision;
};

// Parse VITE_SECTION_OR_UNIT_ACRONYMS: full section name to acronym
const SECTION_ACRONYMS_MAP = parseEnvJson(import.meta.env.VITE_SECTION_OR_UNIT_ACRONYMS, {});

const SECTION_ACRONYM_FALLBACKS = {
  "Air and Water Permitting": "AWPS",
  "Air and Water Permitting Section": "AWPS",
  "Chemical and Hazardous Waste Permitting Section": "CHWPS",
  "Chemicals and Hazardous Waste Monitoring Section": "CHWMS",
  "Environmental Impact Assessment": "EIAS",
  "Environmental Impact Assessment Section": "EIAS",
  "Ambient Monitoring and Technical Services Section": "AMTSS",
  "Water and Air Quality Monitoring Section": "WAQMS",
  "Air, Water and ECC Compliance Monitoring and Enforcement Section": "AWECMES",
  "Ecological Solid Waste Management Section": "ESWM",
  "Ecological Solid Waste Management Unit": "ESWM",
  "Environmental Education and Information Unit": "EEIU",
  "Property and General Services Unit": "PGSU",
  "Planning and Information System Management Unit": "PISMU",
  "Provincial Environmental Management Unit": "PEMU",
  "Manila Bay Coordinating Unit": "MBCU",
  "Manila Bay Unit": "MBCU",
  "Legal Services Unit": "LEGAL",
  "Legal Unit": "LEGAL",
  "Accounting Unit": "ACCOUNTING",
  "Budget Unit": "BUDGET",
  "Records Unit": "RECORDS",
  "Finance Section": "FAD",
  "Gender and Development": "GAD",
  "Gender and Development Section": "GAD",
  "Gender and Development Sections": "GAD",
  "Office of the Regional Director": "ORD",
  "Environmental Laboratory Unit": "LABORATORY",
  "Commission On Audit": "COA",
};

const normalizeSection = (value = '') => {
  const trimmed = String(value).trim();
  return SECTION_ACRONYMS_MAP[trimmed] || SECTION_ACRONYM_FALLBACKS[trimmed] || trimmed;
};

const buildGroupedSectionOptions = (sections) => {
  const groups = {};
  const ungrouped = [];
  sections.forEach((section) => {
    const div = SECTION_DIVISION_MAP[section];
    if (div) {
      if (!groups[div]) groups[div] = [];
      groups[div].push({ value: section, label: section });
    } else {
      ungrouped.push({ value: section, label: section });
    }
  });
  const result = Object.entries(groups).map(([div, opts]) => ({
    label: div,
    options: opts,
  }));
  if (ungrouped.length) result.push({ label: 'Other', options: ungrouped });
  return result;
};


const normalizeIdentity = (value = "") =>
  String(value)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

const readPath = (source, path) =>
  path.split(".").reduce((current, part) => {
    if (!current || typeof current !== "object") return undefined;
    if (current[part] !== undefined) return current[part];
    const normalizedPart = normalizeIdentity(part);
    const matchedKey = Object.keys(current).find(
      (key) => normalizeIdentity(key) === normalizedPart,
    );
    return matchedKey ? current[matchedKey] : undefined;
  }, source);

const readFirst = (source, paths) => {
  for (const path of paths) {
    const value = readPath(source, path);
    if (value !== undefined && value !== null && String(value).trim() !== "")
      return String(value).trim();
  }
  return "";
};

const personnelIdentityValues = (employee = {}) =>
  [
    employee.embId,
    employee.hrpmsId,
    employee.name,
    readFirst(employee.hrpmsData, [
      "_id",
      "empId",
      "empNo",
      "employeeId",
      "employee_id",
      "idNo",
      "iisTransactionNo",
    ]),
    readFirst(employee.hrpmsData, [
      "name",
      "fullName",
      "full_name",
      "employeeName",
      "employee_name",
    ]),
  ].filter(Boolean);

const buildPersonnelIndex = (personnel = []) =>
  personnel.map((employee) => {
    const identityValues = personnelIdentityValues(employee);
    const normalizedName = normalizeName(employee.name);
    return {
      employee,
      identityKeys: identityValues.map(normalizeIdentity).filter(Boolean),
      normalizedNames: identityValues.map(normalizeName).filter(Boolean),
      tokens: normalizedName.split(" ").filter((token) => token.length > 1),
    };
  });

const findPersonnelMatch = (row, personnelIndex) => {
  const rowIdentityKeys = [
    row.embId,
    row.hrpmsId,
    row.employeeId,
    row.employeeName,
  ]
    .map(normalizeIdentity)
    .filter(Boolean);
  const identityMatch = personnelIndex.find((entry) =>
    rowIdentityKeys.some((key) => entry.identityKeys.includes(key)),
  );
  if (identityMatch) return identityMatch.employee;

  const normalizedName = normalizeName(row.employeeName);
  const exactNameMatch = personnelIndex.find((entry) =>
    entry.normalizedNames.includes(normalizedName),
  );
  if (exactNameMatch) return exactNameMatch.employee;

  const rowTokens = normalizedName
    .split(" ")
    .filter((token) => token.length > 1);
  if (rowTokens.length === 0) return null;

  let best = null;
  let bestScore = 0;
  personnelIndex.forEach((entry) => {
    const matched = rowTokens.filter((token) =>
      entry.tokens.includes(token),
    ).length;
    const score =
      matched / Math.max(rowTokens.length, entry.tokens.length || 1);
    if (score > bestScore) {
      best = entry.employee;
      bestScore = score;
    }
  });
  return bestScore >= 0.58 ? best : null;
};

const enrichRows = (rows, personnel) => {
  const personnelIndex = buildPersonnelIndex(personnel);
  return (rows || []).map((row) => {
    const employee = findPersonnelMatch(row, personnelIndex);
    const latest = getLatestPendingEntry(row);
    const section = normalizeSection(employee?.section || row.section || "");
    return {
      ...row,
      key: row.summaryKey || normalizeName(row.employeeName),
      employeeId: employee?._id || row.employeeId || "",
      embId: employee?.embId || row.embId || "",
      employeeType: employee?.employeeType || row.employeeType || "",
      division: normalizeDiv(employee?.division || row.division || "", section),
      section,
      matchedPersonnel: Boolean(employee),
      latestPendingDate: row.latestPendingDate || latest?.date || null,
      latestPendingLabel:
        row.latestPendingLabel ||
        latest?.label ||
        formatMonitoringDate(latest?.date),
      latestPendingCount: row.latestPendingCount ?? latest?.count ?? 0,
      averageDaysFromLastActed: toNumber(row.averageDaysFromLastActed),
    };
  });
};

function DetailThreadList({ threads }) {
  const [page, setPage] = useState(1);
  const pageSize = 6;
  const start = (page - 1) * pageSize;
  const paged = threads.slice(start, start + pageSize);

  const collapseItems = paged.map((thread) => {
    const senderName =
      thread.latest?.senderEmployee?.name ||
      thread.latest?.senderName ||
      'Unknown Sender';
    const txnNo = thread.latest?.transactionNo;
    const subject = thread.latest?.subject;
    return {
      key: thread.key,
      label: (
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
          <Avatar
            size={26}
            style={{ background: colorFromName(senderName), fontSize: 10, flexShrink: 0 }}
          >
            {initials(senderName)}
          </Avatar>
          <div style={{ flex: 1, minWidth: 0 }}>
            <Space size={4} wrap>
              {txnNo && (
                <Text code style={{ fontSize: 10 }}>{txnNo}</Text>
              )}
              <Text strong style={{ fontSize: 11 }}>{senderName}</Text>
              {thread.latest?.type && (
                <Tag color={typeColor(thread.latest.type)} style={{ fontSize: 9, margin: 0, lineHeight: '16px' }}>
                  {thread.latest.type}
                </Tag>
              )}
              {thread.latest?.status && (
                <Tag color={statusColor(thread.latest.status)} style={{ fontSize: 9, margin: 0, lineHeight: '16px' }}>
                  {thread.latest.status}
                </Tag>
              )}
            </Space>
            {subject && (
              <Text type="secondary" style={{ fontSize: 10, display: 'block', marginTop: 1 }}>
                {subject}
              </Text>
            )}
          </div>
          <div style={{ flexShrink: 0, textAlign: 'right' }}>
            <Badge
              count={thread.records.length}
              style={{ background: colorFromName(senderName), fontSize: 10 }}
            />
            <Text type="secondary" style={{ fontSize: 9, display: 'block', marginTop: 2 }}>
              {formatDateTime(thread.latest?.dateLastActed || thread.latest?.dateStarted)}
            </Text>
          </div>
        </div>
      ),
      children: (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {thread.records.map((record, idx) => (
            <div
              key={record.transactionKey || idx}
              style={{
                paddingLeft: 12,
                borderLeft: '2px solid #e8e8e8',
                display: 'flex',
                flexDirection: 'column',
                gap: 3,
              }}
            >
              <Space size={4} wrap>
                {record.transactionNo && (
                  <Text code style={{ fontSize: 9 }}>{record.transactionNo}</Text>
                )}
                {record.type && (
                  <Tag color={typeColor(record.type)} style={{ fontSize: 9, margin: 0, lineHeight: '14px' }}>
                    {record.type}
                  </Tag>
                )}
                {record.status && (
                  <Tag color={statusColor(record.status)} style={{ fontSize: 9, margin: 0, lineHeight: '14px' }}>
                    {record.status}
                  </Tag>
                )}
                <Text type="secondary" style={{ fontSize: 9, marginLeft: 'auto' }}>
                  {formatDateTime(record.dateLastActed || record.dateStarted)}
                </Text>
              </Space>
              {record.actionTaken && (
                <Text style={{ fontSize: 10 }}>{record.actionTaken}</Text>
              )}
              {record.remarks && (
                <Text type="secondary" style={{ fontSize: 10, fontStyle: 'italic' }}>
                  Remarks: {record.remarks}
                </Text>
              )}
              {!record.actionTaken && !record.remarks && record.subject && (
                <Text style={{ fontSize: 10 }}>{record.subject}</Text>
              )}
            </div>
          ))}
        </div>
      ),
    };
  });

  return (
    <>
      <Collapse ghost size="small" items={collapseItems} className="monitoring-detail-thread-collapse" />
      {threads.length > pageSize && (
        <Pagination
          size="small"
          current={page}
          pageSize={pageSize}
          total={threads.length}
          onChange={setPage}
          style={{ marginTop: 10, textAlign: 'right' }}
          showTotal={(t) => `${t} thread${t === 1 ? '' : 's'}`}
        />
      )}
    </>
  );
}

export default function TableManagerPage() {
  const [messageApi, contextHolder] = message.useMessage();
  const { user } = useAuth();
  const [rows, setRows] = useState(() => _monitoringCache || []);
  const [personnelRows, setPersonnelRows] = useState(() => _monitoringPersonnelCache || []);
  const [loading, setLoading] = useState(!_monitoringCache);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [employeeTypeFilter, setEmployeeTypeFilter] = useState([]);
  const [divisionFilter, setDivisionFilter] = useState([]);
  const [sectionFilter, setSectionFilter] = useState([]);
  const [activeTab, setActiveTab] = useState("monitoring-table");
  const [pagination, setPagination] = useState({ current: 1, pageSize: 20 });
  const [serverTotal, setServerTotal] = useState(0);
  const [serverStats, setServerStats] = useState(null);
  const [serverFilterOptions, setServerFilterOptions] = useState(null);
  const [serverDateColumns, setServerDateColumns] = useState([]);
  const [detailRow, setDetailRow] = useState(null);
  const [detailTxns, setDetailTxns] = useState([]);
  const [detailTxnLoading, setDetailTxnLoading] = useState(false);
  const [detailActiveTab, setDetailActiveTab] = useState('profile');
  const canViewTransactionDetails = hasAccess(user, 'iis_transactions_details');
  const [currentTime] = useState(() => Date.now());
  const currentPage = pagination.current;
  const currentPageSize = pagination.pageSize;

  const loadData = useCallback(
    async (event) => {
      const isDataChangeEvent = [
        "embr3:iis-transactions-changed",
        "embr3:iis-monitoring-summary-changed",
        "embr3:iis-personnel-changed",
      ].includes(event?.type);
      if (isDataChangeEvent) clearSessionMonitoringCache();
      const nextPage = isDataChangeEvent ? 1 : currentPage;
      if (isDataChangeEvent && currentPage !== 1) {
        setPagination((prev) => ({ ...prev, current: 1 }));
      }

      setLoading(true);
      try {
        const summaryParams = {
          page: nextPage,
          pageSize: currentPageSize,
          search: debouncedSearch || undefined,
          employeeType: employeeTypeFilter.length ? employeeTypeFilter.join(",") : undefined,
          division: divisionFilter.length ? divisionFilter.join(",") : undefined,
          section: sectionFilter.length ? sectionFilter.join(",") : undefined,
        };
        const summaryRes = await transactionApi.getMonitoringSummary(summaryParams);
        const personnel = _monitoringPersonnelCache || [];
        const enriched = enrichRows(
          summaryRes.data.data || [],
          personnel,
        );
        saveSessionMonitoringCache(enriched, personnel);
        setRows(enriched);
        setPersonnelRows(personnel);
        setServerTotal(summaryRes.data.total ?? enriched.length);
        setServerStats(summaryRes.data.stats || null);
        setServerFilterOptions(summaryRes.data.filterOptions || null);
        setServerDateColumns(summaryRes.data.dateColumns || []);
        setPagination((prev) => ({
          current: summaryRes.data.page || nextPage,
          pageSize: summaryRes.data.pageSize || prev.pageSize,
        }));
      } catch (error) {
        const cachedFallback = _monitoringCache || await loadSessionMonitoringCache();
        if (cachedFallback) {
          setRows(cachedFallback);
          setPersonnelRows(_monitoringPersonnelCache || []);
          messageApi.warning("Showing cached IIS monitoring data while the server refresh is unavailable.");
        } else {
          messageApi.error(
            getApiMessage(error, "Failed to load IIS monitoring data."),
          );
        }
      } finally {
        setLoading(false);
      }
    },
    [currentPage, currentPageSize, debouncedSearch, divisionFilter, employeeTypeFilter, messageApi, sectionFilter],
  );

  const loadPersonnelRows = useCallback(async () => {
    if (_monitoringPersonnelCache?.length) {
      setPersonnelRows(_monitoringPersonnelCache);
      return _monitoringPersonnelCache;
    }
    try {
      const res = await personnelApi.getAll();
      const personnel = res.data.data || [];
      _monitoringPersonnelCache = personnel;
      setPersonnelRows(personnel);
      setRows((currentRows) => {
        const enriched = enrichRows(currentRows, personnel);
        saveSessionMonitoringCache(enriched, personnel);
        return enriched;
      });
      return personnel;
    } catch (error) {
      messageApi.warning(getApiMessage(error, "Unable to load personnel records for resigned employees."));
      return [];
    }
  }, [messageApi]);

  const openDetail = useCallback(async (row) => {
    setDetailRow(row);
    setDetailActiveTab('profile');
    if (!canViewTransactionDetails) {
      setDetailTxns([]);
      setDetailTxnLoading(false);
      return;
    }
    setDetailTxnLoading(true);
    setDetailTxns([]);
    try {
      const res = await transactionApi.getEmployeeProfile({
        employeeId: row.employeeId,
        employeeName: row.employeeName,
      });
      setDetailTxns(res.data.data?.transactions || []);
    } catch {
      setDetailTxns([]);
    } finally {
      setDetailTxnLoading(false);
    }
  }, [canViewTransactionDetails]);

  const detailThreads = useMemo(
    () => buildReceiverGroups(detailTxns).flatMap((g) => g.threads),
    [detailTxns],
  );

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    const timeoutId = window.setTimeout(() => setDebouncedSearch(search), 250);
    return () => window.clearTimeout(timeoutId);
  }, [search]);

  useEffect(() => {
    if (activeTab === "resigned-employees") loadPersonnelRows();
  }, [activeTab, loadPersonnelRows]);

  useEffect(() => {
    window.addEventListener("embr3:iis-transactions-changed", loadData);
    window.addEventListener("embr3:iis-monitoring-summary-changed", loadData);
    window.addEventListener("embr3:iis-personnel-changed", loadData);
    return () => {
      window.removeEventListener("embr3:iis-transactions-changed", loadData);
      window.removeEventListener(
        "embr3:iis-monitoring-summary-changed",
        loadData,
      );
      window.removeEventListener("embr3:iis-personnel-changed", loadData);
    };
  }, [loadData]);

  const derivedDateColumns = useMemo(() => {
    const dates = new Map();
    rows.forEach((row) => {
      (row.pendingHistory || []).forEach((entry) => {
        if (!entry.date) return;
        const key = new Date(entry.date).toISOString();
        dates.set(key, entry.label || formatMonitoringDate(entry.date));
      });
    });
    return [...dates.entries()]
      .map(([date, label]) => ({ date, label }))
      .sort((left, right) => new Date(left.date) - new Date(right.date))
      .filter(({ date }) =>
        rows.some((row) =>
          (row.pendingHistory || []).some(
            (entry) =>
              entry.date &&
              new Date(entry.date).toISOString() === date,
          ),
        ),
      );
  }, [rows]);
  const dateColumns = serverDateColumns.length ? serverDateColumns : derivedDateColumns;

  useEffect(() => {
    setPagination((prev) => ({ ...prev, current: 1 }));
  }, [debouncedSearch, divisionFilter, employeeTypeFilter, sectionFilter]);

  const filterOptions = useMemo(
    () => serverFilterOptions || ({
      types: [
        ...new Set(rows.map((row) => row.employeeType).filter(Boolean)),
      ].sort(),
      divisions: [
        ...new Set(rows.map((row) => row.division).filter(Boolean)),
      ].sort(),
      sections: [
        ...new Set(rows.map((row) => row.section).filter(Boolean)),
      ].sort(),
    }),
    [rows, serverFilterOptions],
  );

  const filteredRows = useMemo(
    () => rows,
    [rows],
  );

  const stats = useMemo(() => {
    if (serverStats) return serverStats;
    const totalPending = rows.reduce(
      (sum, row) => sum + toNumber(row.latestPendingCount),
      0,
    );
    const avgRows = rows.filter((row) => toNumber(row.averageDaysFromLastActed) > 0);
    const avgDays = avgRows.length
      ? avgRows.reduce(
          (sum, row) => sum + toNumber(row.averageDaysFromLastActed),
          0,
        ) / avgRows.length
      : 0;
    return {
      personnel: rows.length,
      totalPending,
      withPending: rows.filter((row) => toNumber(row.latestPendingCount) > 0)
        .length,
      avgDays: Number(avgDays.toFixed(1)),
    };
  }, [rows, serverStats]);

  // Resigned employees enriched with their monitoring data
  const resignedEnrichedRows = useMemo(() => {
    const byEmbId = {};
    const byName = {};
    rows.forEach((row) => {
      if (row.embId) byEmbId[row.embId] = row;
      byName[normalizeName(row.employeeName)] = row;
    });
    return personnelRows
      .filter((p) => normalizeName(p.status) === 'resigned')
      .map((p) => {
        const mon = byEmbId[p.embId] || byName[normalizeName(p.name)] || null;
        return { ...p, _mon: mon };
      });
  }, [rows, personnelRows]);

  const monitoringExtraColumns = useMemo(() => [
    {
      title: 'Latest Pending',
      key: '_mon_latestPending',
      width: 115,
      align: 'center',
      sorter: (a, b) => toNumber(a._mon?.latestPendingCount) - toNumber(b._mon?.latestPendingCount),
      render: (_, rec) => {
        if (!rec._mon) return <Text type="secondary" style={{ fontSize: 11 }}>No data</Text>;
        const count = toNumber(rec._mon.latestPendingCount);
        return (
          <Badge
            count={count}
            showZero
            overflowCount={Number.MAX_SAFE_INTEGER}
            style={{ backgroundColor: countColor(count) }}
          />
        );
      },
    },
    {
      title: 'Avg. Days',
      key: '_mon_avgDays',
      width: 100,
      align: 'center',
      sorter: (a, b) => toNumber(a._mon?.averageDaysFromLastActed) - toNumber(b._mon?.averageDaysFromLastActed),
      render: (_, rec) => {
        if (!rec._mon) return <Text type="secondary" style={{ fontSize: 11 }}>-</Text>;
        const days = rec._mon.averageDaysFromLastActed;
        return (
          <Tag color={avgDaysColor(toNumber(days))} style={{ fontSize: 13, fontWeight: 700 }}>
            {formatAvgDays(days)}
          </Tag>
        );
      },
    },
  ], []);

  const dateColumnWidth = 80;
  const baseTableWidth = 260 + 120;
  const latestDateIso = dateColumns.length > 0 ? dateColumns[dateColumns.length - 1].date : null;
  const scrollX = baseTableWidth + dateColumns.length * dateColumnWidth + 68;

  const columns = [
    {
      title: 'Personnel',
      key: 'personnel',
      width: 260,
      fixed: 'left',
      sorter: (left, right) => left.employeeName.localeCompare(right.employeeName),
      render: (_, row) => (
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
          <Avatar
            size={30}
            style={{
              background: colorFromName(row.employeeName),
              fontSize: 11,
              flexShrink: 0,
              marginTop: 1,
            }}
          >
            {initials(row.employeeName)}
          </Avatar>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
              <Text strong style={{ fontSize: 12, lineHeight: 1.35, wordBreak: 'break-word' }}>
                {row.employeeName}
              </Text>
              {row.employeeType && (
                <Tag
                  color={/cos/i.test(row.employeeType) ? 'orange' : 'blue'}
                  style={{ fontSize: 9, margin: 0, padding: '0 4px', lineHeight: '16px' }}
                >
                  {row.employeeType}
                </Tag>
              )}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginTop: 2, flexWrap: 'wrap' }}>
              {row.embId ? (
                <Text code style={{ fontSize: 9, padding: '0 3px' }}>
                  {row.embId}
                </Text>
              ) : (
                <Tooltip title={row.matchedPersonnel ? 'No EMB ID recorded' : 'No match found'}>
                  <Tag color="orange" style={{ fontSize: 9, margin: 0, lineHeight: '14px', padding: '0 4px' }}>
                    Unmatched
                  </Tag>
                </Tooltip>
              )}
              {(row.division || row.section) && (
                <Text type="secondary" style={{ fontSize: 10 }}>
                  {[row.division, row.section].filter(Boolean).join(' \u00b7 ')}
                </Text>
              )}
            </div>
          </div>
        </div>
      ),
    },
    ...dateColumns.map((column) => {
      const isLatestCol = column.date === latestDateIso;
      return {
        title: (
          <Tooltip title={`Pending count on ${formatMDY(column.date)}`}>
            <span className={isLatestCol ? 'monitoring-latest-heading' : undefined}>
              {formatMDY(column.date)}
            </span>
          </Tooltip>
        ),
        key: column.date,
        width: dateColumnWidth,
        align: "center",
        className: isLatestCol ? 'monitoring-latest-col' : '',
        sorter: (left, right) => {
          const leftEntry = (left.pendingHistory || []).find(
            (item) => new Date(item.date).toISOString() === column.date,
          );
          const rightEntry = (right.pendingHistory || []).find(
            (item) => new Date(item.date).toISOString() === column.date,
          );
          return toNumber(leftEntry?.count) - toNumber(rightEntry?.count);
        },
        render: (_, row) => {
          const entry = (row.pendingHistory || []).find(
            (item) => new Date(item.date).toISOString() === column.date,
          );
          const count = entry?.count ?? null;
          const isLatest =
            row.latestPendingDate &&
            new Date(row.latestPendingDate).toISOString() === column.date;
          if (count === null)
            return (
              <Text type="secondary" style={{ fontSize: 11 }}>
                -
              </Text>
            );
          return isLatest ? (
            <Badge
              count={toNumber(count)}
              overflowCount={Number.MAX_SAFE_INTEGER}
              showZero
              style={{ backgroundColor: countColor(toNumber(count)), fontSize: 13 }}
            />
          ) : (
            <Text
              strong
              style={{ color: countColor(toNumber(count)), fontSize: 14 }}
            >
              {count}
            </Text>
          );
        },
      };
    }),
    {
      title: (
        <Space size={5}>
          <FieldTimeOutlined />
          Average Days
        </Space>
      ),
      dataIndex: "averageDaysFromLastActed",
      key: "averageDaysFromLastActed",
      width: 120,
      //fixed: "right",
      sorter: (left, right) =>
        toNumber(left.averageDaysFromLastActed) -
        toNumber(right.averageDaysFromLastActed),
      render: (value) => (
        <Tag
          color={avgDaysColor(toNumber(value))}
          style={{ fontSize: 13, fontWeight: 700 }}
        >
          {formatAvgDays(value)}
        </Tag>
      ),
    },
    {
      title: '',
      key: 'action',
      width: 68,
      //fixed: 'right',
      align: 'center',
      render: (_, row) => (
        <Button
          type="text"
          size="small"
          icon={<EyeOutlined />}
          onClick={() => openDetail(row)}
          title="View"
        />
      ),
    },
  ];

  const resetFilters = () => {
    setSearch("");
    setEmployeeTypeFilter([]);
    setDivisionFilter([]);
    setSectionFilter([]);
  };

  return (
    <motion.div
      className="page-container iis-monitoring-page"
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3 }}
    >
      {contextHolder}
      <div className="page-header">
        <div>
          <Title level={4} style={{ margin: 0, fontSize: 16 }}>
            IIS Transaction Monitoring Table
          </Title>
          {/* <Text type="secondary" style={{ fontSize: 12 }}>
            Weekly pending IIS transactions and timeliness summary by personnel
          </Text> */}
        </div>
        <Button
          icon={<ReloadOutlined />}
          loading={loading}
          onClick={() => {
            clearSessionMonitoringCache();
            loadData({ detail: {} });
          }}
        >
          Reload
        </Button>
      </div>

      <Row gutter={[12, 12]} style={{ marginBottom: 12 }}>
        {[
          {
            title: "Personnel",
            value: stats.personnel,
            icon: <TeamOutlined />,
            color: "#1677ff",
          },
          {
            title: "With Pending",
            value: stats.withPending,
            icon: <UserOutlined />,
            color: "#f59e0b",
          },
          {
            title: "Latest Pending",
            value: stats.totalPending,
            icon: <DatabaseOutlined />,
            color: "#10b981",
          },
          {
            title: "Avg. Days",
            value: stats.avgDays,
            suffix: "d",
            icon: <FieldTimeOutlined />,
            color: "#7c3aed",
          },
        ].map((stat, index) => (
          <Col xs={12} lg={6} key={stat.title}>
            <motion.div
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: index * 0.05 }}
            >
              <Card size="small" className="monitoring-stat-card">
                {loading && !rows.length ? (
                  <Skeleton active paragraph={false} />
                ) : (
                  <Statistic
                    title={stat.title}
                    value={stat.value}
                    suffix={stat.suffix}
                    prefix={
                      <span style={{ color: stat.color }}>{stat.icon}</span>
                    }
                  />
                )}
              </Card>
            </motion.div>
          </Col>
        ))}
      </Row>

      <Card size="small" className="monitoring-filter-card">
        <Space wrap align="center">
          <Input
            prefix={<SearchOutlined />}
            placeholder="Search EMB ID, name, division, section"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            allowClear
            style={{ width: 300 }}
          />
          <Select
            mode="multiple"
            allowClear
            placeholder="Emp Type"
            prefix={<FilterOutlined />}
            value={employeeTypeFilter}
            onChange={setEmployeeTypeFilter}
            style={{ minWidth: 150 }}
            options={filterOptions.types.map((type) => ({
              value: type,
              label: type,
            }))}
          />
          <Select
            mode="multiple"
            allowClear
            placeholder="Division"
            value={divisionFilter}
            onChange={setDivisionFilter}
            style={{ minWidth: 220 }}
            options={filterOptions.divisions.map((division) => ({
              value: division,
              label: division,
            }))}
          />
          <Select
            mode="multiple"
            allowClear
            placeholder="Section"
            value={sectionFilter}
            onChange={setSectionFilter}
            style={{ minWidth: 220 }}
            options={buildGroupedSectionOptions(filterOptions.sections)}
          />
          <Button icon={<ReloadOutlined />} onClick={resetFilters}>
            Reset Filters
          </Button>
        </Space>
      </Card>

      <Tabs
        className="monitoring-page-tabs"
        activeKey={activeTab}
        onChange={setActiveTab}
        items={[
          {
            key: 'monitoring-table',
            label: 'Monitoring Table',
            children: (
              <Card className="monitoring-table-card">
                {loading && !rows.length ? (
                  <Skeleton active paragraph={{ rows: 12 }} />
                ) : rows.length === 0 ? (
                  <Empty
                    image={Empty.PRESENTED_IMAGE_SIMPLE}
                    description="Upload summary.xlsx from Upload Extracted Data to populate IIS Monitoring."
                  />
                ) : (
                  <Table
                    className="iis-monitoring-table"
                    dataSource={filteredRows}
                    columns={columns}
                    rowKey="key"
                    size="small"
                    bordered
                    scroll={{ x: scrollX, y: "calc(100vh - 430px)" }}
                    pagination={{
                      ...pagination,
                      total: serverTotal || rows.length,
                      showSizeChanger: true,
                      pageSizeOptions: ["20", "50", "100", "200"],
                      showTotal: (total, range) =>
                        `${range[0]}-${range[1]} of ${total} personnel`,
                      onChange: (current, pageSize) =>
                        setPagination({ current, pageSize }),
                      onShowSizeChange: (_current, pageSize) =>
                        setPagination({ current: 1, pageSize }),
                    }}
                    locale={{ emptyText: "No personnel match the selected filters." }}
                  />
                )}
              </Card>
            ),
          },
          {
            key: 'resigned-employees',
            label: 'Resigned Employees',
            children: <ResignedEmployeesTable rows={resignedEnrichedRows} loading={loading && !personnelRows.length} extraColumns={monitoringExtraColumns} />,
          },
        ]}
      />

      <Modal
        open={!!detailRow}
        onCancel={() => setDetailRow(null)}
        width="min(96vw, 1200px)"
        footer={null}
        destroyOnClose
        className="monitoring-detail-modal"
        title={null}
        centered
      >
        {detailRow && (
          <>
            <div className="monitoring-detail-hero">
              <Avatar
                size={52}
                style={{ background: colorFromName(detailRow.employeeName), fontSize: 18, flexShrink: 0 }}
              >
                {initials(detailRow.employeeName)}
              </Avatar>
              <div style={{ flex: 1, minWidth: 0, paddingLeft: 2 }}>
                <Text strong style={{ fontSize: 13, display: 'block', lineHeight: 1.35 }}>
                  {detailRow.employeeName}
                </Text>
                <Space size={4} wrap style={{ marginTop: 5 }}>
                  {detailRow.embId && (
                    <Text code style={{ fontSize: 10 }}>{detailRow.embId}</Text>
                  )}
                  {detailRow.employeeType && (
                    <Tag
                      color={/cos/i.test(detailRow.employeeType) ? 'orange' : 'blue'}
                      style={{ fontSize: 10, margin: 0 }}
                    >
                      {detailRow.employeeType}
                    </Tag>
                  )}
                  {(detailRow.division || detailRow.section) && (
                    <Text type="secondary" style={{ fontSize: 10 }}>
                      {[detailRow.division, detailRow.section].filter(Boolean).join(' · ')}
                    </Text>
                  )}
                </Space>
              </div>
              <Space direction="vertical" align="end" size={6} style={{ flexShrink: 0 }}>
                <div style={{ textAlign: 'right' }}>
                  <Text type="secondary" style={{ fontSize: 9, display: 'block', marginBottom: 2 }}>Latest Pending</Text>
                  <Badge
                    count={toNumber(detailRow.latestPendingCount)}
                    overflowCount={Number.MAX_SAFE_INTEGER}
                    showZero
                    style={{ backgroundColor: countColor(toNumber(detailRow.latestPendingCount)) }}
                  />
                </div>
                <div style={{ textAlign: 'right' }}>
                  <Text type="secondary" style={{ fontSize: 9, display: 'block', marginBottom: 2 }}>Avg. Days</Text>
                  <Tag
                    color={avgDaysColor(toNumber(detailRow.averageDaysFromLastActed))}
                    style={{ fontWeight: 700, fontSize: 10, margin: 0 }}
                  >
                    {formatAvgDays(detailRow.averageDaysFromLastActed)}
                  </Tag>
                </div>
              </Space>
            </div>
            <Divider style={{ margin: 0 }} />
            <Tabs
              activeKey={detailActiveTab}
              onChange={setDetailActiveTab}
              size="small"
              className="monitoring-detail-tabs"
              items={[
                {
                  key: 'profile',
                  label: (
                    <Space size={4}>
                      <IdcardOutlined />
                      Profile
                    </Space>
                  ),
                  children: (
                    <Descriptions
                      bordered
                      column={1}
                      size="small"
                      labelStyle={{ width: 180, fontWeight: 600, fontSize: 11 }}
                      contentStyle={{ fontSize: 11 }}
                    >
                    <Descriptions.Item label="Employee Name" style={{ fontSize: 11 }}>
                      {detailRow.employeeName}
                    </Descriptions.Item>
                    <Descriptions.Item label="EMB ID No.">
                      {detailRow.embId ? (
                        <Text code style={{ fontSize: 11 }}>{detailRow.embId}</Text>
                      ) : (
                        <Text type="secondary" style={{ fontSize: 11 }}>— Not matched</Text>
                      )}
                    </Descriptions.Item>
                    <Descriptions.Item label="Employee Type">
                      {detailRow.employeeType ? (
                        <Tag color={/cos/i.test(detailRow.employeeType) ? 'orange' : 'blue'} style={{ fontSize: 10 }}>
                          {detailRow.employeeType}
                        </Tag>
                      ) : (
                        <Text type="secondary" style={{ fontSize: 11 }}>—</Text>
                      )}
                    </Descriptions.Item>
                    <Descriptions.Item label="Division">
                      {detailRow.division || <Text type="secondary" style={{ fontSize: 11 }}>—</Text>}
                    </Descriptions.Item>
                    <Descriptions.Item label="Section">
                      {detailRow.section || <Text type="secondary" style={{ fontSize: 11 }}>—</Text>}
                    </Descriptions.Item>
                    <Descriptions.Item label="Latest Pending Count">
                      <Badge
                        count={toNumber(detailRow.latestPendingCount)}
                        overflowCount={Number.MAX_SAFE_INTEGER}
                        showZero
                        style={{ backgroundColor: countColor(toNumber(detailRow.latestPendingCount)) }}
                      />
                    </Descriptions.Item>
                    <Descriptions.Item label="Latest Date">
                      {formatMDY(detailRow.latestPendingDate) || <Text type="secondary" style={{ fontSize: 11 }}>—</Text>}
                    </Descriptions.Item>
                    <Descriptions.Item label="Avg. Days from Last Acted">
                      <Tag
                        color={avgDaysColor(toNumber(detailRow.averageDaysFromLastActed))}
                        style={{ fontWeight: 700, fontSize: 10 }}
                      >
                        {formatAvgDays(detailRow.averageDaysFromLastActed)}
                      </Tag>
                    </Descriptions.Item>
                  </Descriptions>
                  ),
                },
                {
                  key: 'history',
                  label: (
                    <Space size={4}>
                      <ClockCircleOutlined />
                      Pending History
                    </Space>
                  ),
                  children: (
                    <Table
                      size="small"
                      pagination={false}
                      dataSource={(detailRow.pendingHistory || [])
                        .filter((entry) => !entry.date || new Date(entry.date) <= currentTime)
                        .slice()
                        .sort((left, right) => new Date(left.date) - new Date(right.date))
                        .map((entry, index) => ({ ...entry, key: index }))}
                      columns={[
                        {
                          title: 'Date',
                          dataIndex: 'date',
                          render: (value) => {
                            const isLatest =
                              detailRow.latestPendingDate &&
                              new Date(detailRow.latestPendingDate).toISOString() ===
                                new Date(value).toISOString();
                            return (
                              <Text strong={isLatest} style={{ fontSize: 11, color: isLatest ? '#d48806' : undefined }}>
                                {formatMDY(value)}
                              </Text>
                            );
                          },
                        },
                        {
                          title: 'Pending Count',
                          dataIndex: 'count',
                          align: 'center',
                          render: (value, record) => {
                            const isLatest =
                              detailRow.latestPendingDate &&
                              new Date(detailRow.latestPendingDate).toISOString() ===
                                new Date(record.date).toISOString();
                            if (value === null || value === undefined)
                              return <Text type="secondary" style={{ fontSize: 11 }}>—</Text>;
                            return isLatest ? (
                              <Badge
                                count={toNumber(value)}
                                overflowCount={Number.MAX_SAFE_INTEGER}
                                showZero
                                style={{ backgroundColor: countColor(toNumber(value)) }}
                              />
                            ) : (
                              <Text strong style={{ fontSize: 11, color: countColor(toNumber(value)) }}>
                                {value}
                              </Text>
                            );
                          },
                        },
                      ]}
                    />
                  ),
                },
                canViewTransactionDetails && {
                  key: 'transactions',
                  label: (
                    <Space size={4}>
                      <DatabaseOutlined />
                      IIS Transactions
                    </Space>
                  ),
                  children: detailTxnLoading ? (
                    <div style={{ textAlign: 'center', padding: 32 }}>
                      <Spin />
                    </div>
                  ) : detailThreads.length === 0 ? (
                    <Empty
                      image={Empty.PRESENTED_IMAGE_SIMPLE}
                      description="No IIS transactions found for this employee."
                      style={{ fontSize: 11 }}
                    />
                  ) : (
                    <DetailThreadList threads={detailThreads} />
                  ),
                },
              ].filter(Boolean)}
            />
          </>
        )}
      </Modal>
    </motion.div>
  );
}
