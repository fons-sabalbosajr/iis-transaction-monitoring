import {
  ApartmentOutlined,
  ArrowDownOutlined,
  ArrowUpOutlined,
  BarChartOutlined,
  CalculatorOutlined,
  CaretRightOutlined,
  DatabaseOutlined,
  DownloadOutlined,
  ExpandAltOutlined,
  EyeOutlined,
  FieldTimeOutlined,
  FileTextOutlined,
  FilterOutlined,
  LineChartOutlined,
  LogoutOutlined,
  MailOutlined,
  PauseOutlined,
  ReloadOutlined,
  RiseOutlined,
  SafetyCertificateOutlined,
  StarOutlined,
  TeamOutlined,
  WarningOutlined,
} from "@ant-design/icons";
import {
  Alert,
  Avatar,
  Badge,
  Button,
  Card,
  Col,
  Empty,
  Input,
  Modal,
  Progress,
  Row,
  Select,
  Skeleton,
  Space,
  Statistic,
  Table,
  Tag,
  Tooltip,
  Tour,
  Typography,
  message,
} from "antd";
import { AnimatePresence, motion } from "framer-motion";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { dashboardApi, getApiMessage } from "../services/api.js";
import { useAuth } from "../context/useAuth.js";
import {
  DASHBOARD_SETTINGS_CHANGED_EVENT,
  loadDashboardSettings,
  saveKnownSections,
} from "../utils/dashboardSettings.js";
import { normalizeName, parseDateTime } from "../utils/iisTransactions.js";
import { secureSessionStorage, secureStorage } from "../utils/secureStorage.js";
import { IIS_DATA_INVALIDATED_AT_KEY } from "../utils/iisClientCache.js";

const { Text } = Typography;

const DIVISIONS = [
  {
    code: "CPD",
    label: "Clearance and Permitting Division",
    color: "#1677ff",
    icon: <TeamOutlined />,
  },
  {
    code: "EMED",
    label: "Environmental Monitoring and Enforcement Division",
    color: "#0f766e",
    icon: <SafetyCertificateOutlined />,
  },
  {
    code: "FAD",
    label: "Finance and Administrative Division",
    color: "#b7791f",
    icon: <CalculatorOutlined />,
  },
  {
    code: "ORD",
    label: "Office of the Regional Director",
    color: "#7c3aed",
    icon: <ApartmentOutlined />,
  },
  {
    code: "SPECIALIZED TEAM",
    label: "Specialized Team",
    color: "#e11d48",
    icon: <StarOutlined />,
  },
  {
    code: "OTHER",
    label: "Other / Unassigned",
    color: "#64748b",
    icon: <DatabaseOutlined />,
  },
];

const DIVISION_ALIASES = {
  CPD: [
    "cpd",
    "clearanceandpermittingdivision",
    "communityprogramsdivision",
    "communityprogramdivision",
  ],
  EMED: [
    "emed",
    "environmentalmanagementandenforcementdivision",
    "environmentalmonitoringandenforcementdivision",
  ],
  FAD: [
    "fad",
    "financeandadministrativedivision",
    "financeadministrativedivision",
  ],
  ORD: [
    "ord",
    "officeoftheregionaldirector",
    "officeregionaldirector",
    "operationsresearchdivision",
  ],
  "SPECIALIZED TEAM": [
    "specializedteam",
    "genderanddevelopmentsection",
    "specializedteams",
  ],
};

const parseEnvJson = (rawValue, fallback = {}) => {
  const raw = String(rawValue || "").trim().replace(/^['"]|['"]$/g, "");
  if (!raw) return fallback;
  try {
    return { ...fallback, ...JSON.parse(raw.replace(/,\s*([}\]])/g, "$1")) };
  } catch {
    return fallback;
  }
};

const DIVISION_NAME_MAP = parseEnvJson(import.meta.env.VITE_DIVISION_ACRONYMS, {});

const CHART_COLORS = [
  "#1677ff",
  "#0f766e",
  "#b7791f",
  "#7c3aed",
  "#e11d48",
  "#0369a1",
  "#15803d",
  "#c2410c",
];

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

const DEFAULT_SECTION_DIVISION_MAP = {
  CHWPS: "CPD",
  AWPS: "CPD",
  EIAS: "CPD",
  EIA: "CPD",
  AMTSS: "EMED",
  WAQMS: "EMED",
  ESWM: "EMED",
  CHWMS: "EMED",
  ACCOUNTING: "FAD",
  BUDGET: "FAD",
  CASHIER: "FAD",
  FINANCE: "FAD",
  PERSONNEL: "FAD",
  PGSU: "FAD",
  RECORDS: "FAD",
  EEIU: "ORD",
  ORD: "ORD",
  PISMU: "ORD",
  MBCU: "ORD",
  PEMU: "ORD",
  LABORATORY: "ORD",
  LEGAL: "ORD",
  COA: "SPECIALIZED TEAM",
  GAD: "SPECIALIZED TEAM",
};

const SECTION_ACRONYMS = parseEnvJson(import.meta.env.VITE_SECTION_OR_UNIT_ACRONYMS, {});
const SECTION_DIVISION_MAP = parseEnvJson(import.meta.env.VITE_SECTION_DIVISION_MAP, DEFAULT_SECTION_DIVISION_MAP);

/**
 * Returns grouped Select options for sections, organized by division.
 * Sections not in SECTION_DIVISION_MAP appear under "Other".
 */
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
  if (ungrouped.length) result.push({ label: "Other", options: ungrouped });
  return result;
};

/**
 * Normalizes a section name using VITE_SECTION_OR_UNIT_ACRONYMS.
 * Converts full names to their acronyms so they match data_viz_unit columns.
 */
const normalizeSection = (name) => {
  const trimmed = String(name || "").trim();
  return (
    SECTION_ACRONYMS[trimmed] || SECTION_ACRONYM_FALLBACKS[trimmed] || trimmed
  );
};

const EMPTY_TRANSACTION_SUMMARY = {
  totalTransactions: 0,
  previousTotalTransactions: 0,
  latestUploadCount: 0,
  latestTime: 0,
  trend: [],
  unitTrend: [],
  transactionSections: [],
  transactionTypes: [],
};

const RISK_OPTIONS = [
  { value: "all", label: "All Pending Levels" },
  { value: "none", label: "No Pending" },
  { value: "low", label: "Low: 1-5" },
  { value: "medium", label: "Medium: 6-20" },
  { value: "high", label: "High: 21+" },
];

const compact = (value = "") => normalizeName(value).replace(/\s+/g, "");
const toNumber = (value) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
};
const getAverageStatus = (value) => {
  const days = toNumber(value);
  if (days <= 7) return { label: "Fast", color: "success" };
  if (days <= 30) return { label: "Moderate", color: "warning" };
  return { label: "Slow", color: "error" };
};
const formatNumber = (value) => new Intl.NumberFormat().format(toNumber(value));
const formatDate = (value) => {
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return "No upload yet";
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "2-digit",
    year: "numeric",
  });
};
const safeDateTime = (value) => {
  const parsed = parseDateTime(value);
  if (parsed) return parsed;
  const fallback = value ? new Date(value).getTime() : 0;
  return Number.isNaN(fallback) ? 0 : fallback;
};
const normalizeMonitoringSnapshotDate = (value) => {
  const time = safeDateTime(value);
  if (!time) return value;
  const date = new Date(time);
  if (date.getUTCDay() === 5) {
    return new Date(time - 86400000).toISOString();
  }
  return new Date(time).toISOString();
};
const divisionCode = (value = "", section = "") => {
  const trimmed = String(value || "").trim();
  const normalizedSection = normalizeSection(section);
  const sectionDivision = SECTION_DIVISION_MAP[normalizedSection] || SECTION_DIVISION_MAP[sectionName(section)];
  if (sectionDivision) return sectionDivision;
  if (!trimmed || /^unassigned$/i.test(trimmed)) return sectionDivision || "OTHER";
  // 1. Direct full-name lookup via VITE_DIVISION_ACRONYMS env map
  if (DIVISION_NAME_MAP[trimmed]) return DIVISION_NAME_MAP[trimmed];
  // 2. Compact alias lookup (handles abbreviations / partial names)
  const normalized = compact(trimmed);
  return (
    DIVISIONS.find((division) =>
      DIVISION_ALIASES[division.code]?.some((alias) =>
        normalized.includes(alias),
      ),
    )?.code || sectionDivision || "OTHER"
  );
};
const sectionName = (value) => String(value || "").trim() || "Unassigned";
const sectionKey = (value = "") => compact(sectionName(value));
const resolveSectionName = (sections = [], target = "") => {
  const key = sectionKey(target);
  if (!key) return "";
  return sections.find((section) => sectionKey(section) === key) || target;
};
const getPastHistory = (row) =>
  (Array.isArray(row?.pendingHistory) ? row.pendingHistory : [])
    .filter(
      (entry) =>
        entry?.date &&
        new Date(entry.date).getTime() <= Date.now(),
    )
    .map((entry) => ({ ...entry, date: normalizeMonitoringSnapshotDate(entry.date) }))
    .sort((left, right) => new Date(left.date) - new Date(right.date));
const fillGrandAverageHistory = (history = []) => {
  const nextKnownAverage = new Array(history.length).fill(0);
  let fallbackAverage = 0;

  for (let index = history.length - 1; index >= 0; index -= 1) {
    const point = history[index];
    const averageDays = toNumber(point?.averageDays);
    if (averageDays > 0) fallbackAverage = averageDays;
    nextKnownAverage[index] = fallbackAverage;
  }

  fallbackAverage = 0;
  return history.map((point, index) => {
    const totalPending = toNumber(point?.totalPending);
    const averageDays = toNumber(point?.averageDays);
    if (!totalPending || averageDays > 0) {
      if (averageDays > 0) fallbackAverage = averageDays;
      return {
        ...point,
        averageStatus: getAverageStatus(averageDays),
      };
    }

    const recoveredAverage = fallbackAverage || nextKnownAverage[index] || 0;
    if (recoveredAverage > 0) fallbackAverage = recoveredAverage;
    return {
      ...point,
      averageDays: recoveredAverage,
      averageStatus: getAverageStatus(recoveredAverage),
    };
  });
};
const previousGrandAverageSnapshot = (history = []) =>
  history.find((point, index) => {
    if (index === 0) return false;
    return toNumber(point?.totalPending) > 0 && toNumber(point?.averageDays) > 0;
  }) || history[1] || null;
const initials = (value = "") =>
  String(value)
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("") || "NA";
const colorFromName = (value = "") => {
  const score = [...String(value)].reduce(
    (sum, char) => sum + char.charCodeAt(0),
    0,
  );
  return CHART_COLORS[score % CHART_COLORS.length];
};
const formatTrendDate = (value) => {
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString(undefined, { month: "short", day: "2-digit" });
};
const getRiskBand = (count) => {
  const total = toNumber(count);
  if (total <= 0) return "none";
  if (total <= 5) return "low";
  if (total <= 20) return "medium";
  return "high";
};
// Kept for the commented-out risk column further down; re-enable together.
// eslint-disable-next-line no-unused-vars
const getRiskColor = (count) => {
  const band = getRiskBand(count);
  if (band === "high") return "#e11d48";
  if (band === "medium") return "#f59e0b";
  if (band === "low") return "#10b981";
  return "#94a3b8";
};
const riskLabel = (risk) =>
  RISK_OPTIONS.find((item) => item.value === risk)?.label ||
  "All Pending Levels";
const getChangeMeta = (current, previous) => {
  const diff = toNumber(current) - toNumber(previous);
  if (diff > 0)
    return {
      diff,
      color: "gold",
      icon: <ArrowUpOutlined />,
      className: "is-up",
    };
  if (diff < 0)
    return {
      diff,
      color: "green",
      icon: <ArrowDownOutlined />,
      className: "is-down",
    };
  return { diff, color: "default", icon: null, className: "is-flat" };
};

function ChangeTag({ current, previous }) {
  const meta = getChangeMeta(current, previous);
  return (
    <Tag
      color={meta.color}
      className={`dashboard-change-tag ${meta.className}`}
    >
      {meta.icon && (
        <motion.span
          animate={{ y: meta.diff > 0 ? [-1, -4, -1] : [1, 4, 1] }}
          transition={{ repeat: Infinity, duration: 1.4 }}
        >
          {meta.icon}
        </motion.span>
      )}
      {meta.diff >= 0 ? "+" : ""}
      {formatNumber(meta.diff)}
    </Tag>
  );
}

/**
 * Roll per-employee averages up to a group average.
 *
 * Each employee's `averageDays` is an average over THEIR pending transactions,
 * so combining them has to weight by that count. A plain mean of the averages
 * lets one employee holding a single 568-day transaction count for as much as a
 * colleague carrying 577 — which reported EIAS at 194 days when the real figure
 * across its transactions is 61.5, and understated Legal at 34.6 against a true
 * 44.2. The weight (`averageWeight`, the pending count) was already computed for
 * exactly this and was only ever used as a filter.
 *
 * @param {number} weightedTotal Σ(averageDays × pending)
 * @param {number} weight        Σ(pending)
 */
const weightedAverageDays = (weightedTotal, weight) =>
  weight > 0 ? weightedTotal / weight : 0;

const buildSectionSummary = (rows = []) => {
  const sectionMap = new Map();
  rows.forEach((row) => {
    const section = sectionName(row.section);
    if (!sectionMap.has(section))
      sectionMap.set(section, {
        key: section,
        section,
        current: 0,
        previous: 0,
        people: 0,
        weightedDays: 0,
        weight: 0,
      });
    const item = sectionMap.get(section);
    const pending = toNumber(row.current ?? row.count);
    item.current += pending;
    item.previous += toNumber(row.previous);
    item.people += 1;
    item.weightedDays += toNumber(row.averageDays) * pending;
    item.weight += pending;
  });
  return [...sectionMap.values()]
    .map((item) => ({
      ...item,
      averageDays: weightedAverageDays(item.weightedDays, item.weight),
    }))
    .sort((left, right) => right.current - left.current);
};

const getTrendMonthKey = (point = {}) => {
  const rawKey = String(point.key || "").trim();
  const keyMatch = rawKey.match(/^(\d{4})-(\d{2})(?:-\d{2})?$/);
  if (keyMatch) return `${keyMatch[1]}-${keyMatch[2]}`;

  const time = safeDateTime(point.date || point.label || point.shortLabel);
  if (!time) return rawKey.slice(0, 7);
  return new Date(time).toISOString().slice(0, 7);
};

const formatTrendMonth = (monthKey) => {
  const date = new Date(`${monthKey}-01T00:00:00Z`);
  if (Number.isNaN(date.getTime()))
    return { label: monthKey, shortLabel: monthKey };
  return {
    label: date.toLocaleDateString(undefined, {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    }),
    shortLabel: date.toLocaleDateString(undefined, {
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    }),
  };
};

const mergeTrendByMonth = (trend = []) => {
  const monthMap = new Map();
  trend.forEach((point) => {
    const key = getTrendMonthKey(point);
    if (!key) return;

    if (!monthMap.has(key)) {
      monthMap.set(key, { key, ...formatTrendMonth(key), sections: {} });
    }

    const month = monthMap.get(key);
    Object.entries(point.sections || {}).forEach(([section, count]) => {
      const sectionLabel = sectionName(normalizeSection(section));
      month.sections[sectionLabel] =
        (month.sections[sectionLabel] || 0) + toNumber(count);
    });
  });

  return [...monthMap.values()].sort((left, right) =>
    left.key.localeCompare(right.key),
  );
};

const buildMonthlySectionTrend = (months = [], sections = [], filters = {}) => {
  const monthlyPoints = mergeTrendByMonth(months);
  const sectionNames = new Map();
  const addSection = (section) => {
    const name = sectionName(section);
    const key = sectionKey(name);
    if (key && !sectionNames.has(key)) sectionNames.set(key, name);
  };
  sections.forEach((item) => addSection(item.section));
  monthlyPoints.forEach((month) => {
    Object.keys(month.sections || {}).forEach(addSection);
  });

  const availableSections = [...sectionNames.values()];
  const targetSections =
    filters.section === "all"
      ? availableSections
      : [resolveSectionName(availableSections, filters.section)];

  const rawSeries = targetSections.filter(Boolean).map((section, index) => ({
    section,
    color: CHART_COLORS[index % CHART_COLORS.length],
  }));

  const rawPoints = monthlyPoints.map((month) => ({
    key: month.key,
    label: month.label,
    shortLabel: month.shortLabel,
    values: Object.fromEntries(
      rawSeries.map((item) => [
        item.section,
        toNumber(
          Object.entries(month.sections || {}).find(
            ([section]) => sectionKey(section) === sectionKey(item.section),
          )?.[1],
        ),
      ]),
    ),
  }));

  const series = rawSeries
    .filter((item) =>
      rawPoints.some((point) => toNumber(point.values[item.section]) > 0),
    )
    .map((item, index) => ({
      ...item,
      color: CHART_COLORS[index % CHART_COLORS.length],
    }));

  const points = rawPoints
    .map((point) => ({
      ...point,
      values: Object.fromEntries(
        series.map((item) => [item.section, point.values[item.section]]),
      ),
    }))
    .filter((point) =>
      series.some((item) => toNumber(point.values[item.section]) > 0),
    )
    .sort((a, b) => a.key.localeCompare(b.key));

  return { points, series };
};

const shiftMonthKey = (monthKey, offset) => {
  const date = new Date(`${monthKey}-01T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return monthKey;
  date.setUTCMonth(date.getUTCMonth() + offset);
  return date.toISOString().slice(0, 7);
};

let _dashboardCache = {};
let _dashboardRequest = {};
const DASHBOARD_REFRESH_MS = 60000;
const DASHBOARD_CLIENT_CACHE_TTL_MS = 2 * 60 * 1000;
const DASHBOARD_CACHE_KEY = "embr3.dashboard.cache.v10";
const DASHBOARD_PUBLIC_CACHE_KEY = "embr3.dashboard.public.cache.v10";
let _dashboardCacheTime = {};

const dashboardModeKey = (publicMode) => (publicMode ? "public" : "private");
const dashboardCacheStorageKey = (publicMode) =>
  publicMode ? DASHBOARD_PUBLIC_CACHE_KEY : DASHBOARD_CACHE_KEY;

const loadSessionDashboardCache = (publicMode = false) => {
  const modeKey = dashboardModeKey(publicMode);
  if (_dashboardCache[modeKey]) return _dashboardCache[modeKey];
  try {
    const parsed = secureSessionStorage.getItemSync(dashboardCacheStorageKey(publicMode));
    if (!parsed) return null;
    const data = parsed?.data && parsed?.cachedAt ? parsed.data : parsed;
    _dashboardCache[modeKey] = data;
    _dashboardCacheTime[modeKey] = parsed?.cachedAt || Date.now();
    return _dashboardCache[modeKey];
  } catch {
    return null;
  }
};

const saveSessionDashboardCache = (data, publicMode = false) => {
  const modeKey = dashboardModeKey(publicMode);
  _dashboardCache[modeKey] = data;
  _dashboardCacheTime[modeKey] = Date.now();
  try {
    secureSessionStorage.setItemSync(dashboardCacheStorageKey(publicMode), { cachedAt: _dashboardCacheTime[modeKey], data });
  } catch {
    // Cache persistence is best-effort only.
  }
};

const hasFreshDashboardCache = (publicMode = false) => {
  const modeKey = dashboardModeKey(publicMode);
  let invalidatedAt = 0;
  try {
    invalidatedAt = Number(secureSessionStorage.getItemSync(IIS_DATA_INVALIDATED_AT_KEY)) || 0;
  } catch {
    // Best-effort: fall back to treating cache as non-invalidated.
  }
  return Boolean(
    _dashboardCache[modeKey] &&
      _dashboardCacheTime[modeKey] &&
      Date.now() - _dashboardCacheTime[modeKey] < DASHBOARD_CLIENT_CACHE_TTL_MS &&
      _dashboardCacheTime[modeKey] >= invalidatedAt,
  );
};

const getPublicVisitorId = () => {
  const key = "embr3.dashboard.public.visitorId";
  try {
    const existing = secureStorage.getItemSync(key);
    if (existing) return existing;
    const generated = `visitor-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    secureStorage.setItemSync(key, generated);
    return generated;
  } catch {
    return `visitor-${Date.now().toString(36)}`;
  }
};

const escapeCsv = (value) => `"${String(value ?? "").replace(/"/g, '""')}"`;

const downloadCsv = (rows, filename) => {
  const headers = [...new Set(rows.flatMap((row) => Object.keys(row)))];
  const csv = [
    headers.join(","),
    ...rows.map((row) =>
      headers.map((header) => escapeCsv(row[header])).join(","),
    ),
  ].join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
};

function SectionCountChart({ data }) {
  if (!data.length)
    return (
      <Empty
        image={Empty.PRESENTED_IMAGE_SIMPLE}
        description="No section summary yet"
      />
    );
  const max = Math.max(...data.map((item) => item.count), 1);

  return (
    <div className="section-count-chart">
      {data.map((item, index) => (
        <motion.div
          className="section-count-row"
          key={item.section}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: index * 0.025 }}
        >
          <div className="section-count-label">
            <Text strong>{item.section}</Text>
          </div>
          <div
            className="section-count-track"
            aria-label={`${item.section} ${item.count}`}
          >
            <Tooltip
              title={`${item.section}: ${formatNumber(item.count)} transaction${item.count === 1 ? "" : "s"}`}
            >
              <span
                style={{ width: `${Math.max(5, (item.count / max) * 100)}%` }}
              />
            </Tooltip>
          </div>
          <Text className="section-count-value">
            {formatNumber(item.count)}
          </Text>
        </motion.div>
      ))}
    </div>
  );
}

function AvgDaysChart({ data }) {
  if (!data.length)
    return (
      <Empty
        image={Empty.PRESENTED_IMAGE_SIMPLE}
        description="No average days summary yet"
      />
    );
  const max = Math.max(...data.map((item) => item.average), 1);

  return (
    <div className="avg-days-chart">
      {data.map((item, index) => (
        <motion.div
          className="avg-days-row"
          key={item.section}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: index * 0.025 }}
        >
          <div className="avg-days-label">
            <Text strong>{item.section}</Text>
          </div>
          <div className="avg-days-track">
            <span
              style={{ width: `${Math.max(5, (item.average / max) * 100)}%` }}
            />
          </div>
          <Text className="avg-days-value">{item.average.toFixed(1)}d</Text>
        </motion.div>
      ))}
    </div>
  );
}

function DocumentTypeChart({ data }) {
  if (!data.length)
    return (
      <Empty
        image={Empty.PRESENTED_IMAGE_SIMPLE}
        description="No document type summary yet"
      />
    );
  const max = Math.max(...data.map((item) => item.count), 1);

  return (
    <div className="document-type-chart">
      {data.map((item, index) => (
        <motion.div
          className="document-type-row"
          key={item.type}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: index * 0.025 }}
        >
          <div className="document-type-label">
            <Tooltip title={item.type}>
              <Text strong>{item.type}</Text>
            </Tooltip>
          </div>
          <div
            className="document-type-track"
            aria-label={`${item.type} ${item.count}`}
          >
            <Tooltip
              title={`${item.type}: ${formatNumber(item.count)} transaction${item.count === 1 ? "" : "s"}`}
            >
              <span
                style={{ width: `${Math.max(5, (item.count / max) * 100)}%` }}
              />
            </Tooltip>
          </div>
          <Text className="document-type-value">{formatNumber(item.count)}</Text>
        </motion.div>
      ))}
    </div>
  );
}

function RiskDistributionChart({ data }) {
  const items = [
    { key: "none", label: "No Pending", color: "#94a3b8" },
    { key: "low", label: "Low", color: "#10b981" },
    { key: "medium", label: "Medium", color: "#f59e0b" },
    { key: "high", label: "High", color: "#e11d48" },
  ].map((item) => ({
    ...item,
    count: data.filter((row) => getRiskBand(row.current) === item.key).length,
  }));
  const total = Math.max(
    items.reduce((sum, item) => sum + item.count, 0),
    1,
  );

  return (
    <div className="risk-distribution-chart">
      <div className="risk-distribution-bar">
        {items.map(
          (item) =>
            item.count > 0 && (
              <Tooltip
                key={item.key}
                title={`${item.label}: ${formatNumber(item.count)} personnel`}
              >
                <span
                  style={{
                    width: `${(item.count / total) * 100}%`,
                    background: item.color,
                  }}
                />
              </Tooltip>
            ),
        )}
      </div>
      <div className="risk-legend">
        {items.map((item) => (
          <span key={item.key}>
            <i style={{ background: item.color }} />
            {item.label}
            <strong>{formatNumber(item.count)}</strong>
          </span>
        ))}
      </div>
    </div>
  );
}

function PendingPersonnelTable({
  data,
  limit = 6,
  pagination = false,
  loading = false,
  emptyDescription = "No pending personnel for the selected filters",
}) {
  const rows = data
    .filter((row) => row.current > 0)
    .sort((left, right) => right.current - left.current)
    .slice(0, limit || undefined);

  if (!rows.length && !loading) {
    return (
      <Empty
        image={Empty.PRESENTED_IMAGE_SIMPLE}
        description={emptyDescription}
      />
    );
  }

  const extractionStart = Date.UTC(2026, 0, 1);
  const allDateKeys = [
    ...new Set(
      data.flatMap((row) =>
        row.history
          .filter((entry) => {
            const time = new Date(entry.date).getTime();
            return time >= extractionStart && time <= Date.now();
          })
          .map((entry) => new Date(entry.date).toISOString().slice(0, 10)),
      ),
    ),
  ].sort();

  const historyMap = new Map(
    rows.map((row) => [
      row.key,
      new Map(
        row.history.map((entry) => [
          new Date(entry.date).toISOString().slice(0, 10),
          entry.count,
        ]),
      ),
    ]),
  );

  const dateColumns = allDateKeys.map((dateKey) => ({
    title: formatTrendDate(new Date(dateKey)),
    key: dateKey,
    align: "center",
    width: 68,
    render: (_, row) => {
      const count = historyMap.get(row.key)?.get(dateKey) ?? 0;
      return (
        <Badge
          count={formatNumber(count)}
          overflowCount={Number.MAX_SAFE_INTEGER}
          style={{
            backgroundColor:
              toNumber(count) > 20
                ? "#e11d48"
                : toNumber(count) > 5
                  ? "#f59e0b"
                  : "#10b981",
          }}
        />
      );
    },
  }));

  const loadingOverlay = loading ? (
    <div className="dashboard-top-personnel-loading" aria-live="polite">
      <div className="dashboard-top-personnel-loading-badge">
        <span className="dashboard-top-personnel-loading-dot" />
        Refreshing pending personnel history
      </div>
    </div>
  ) : null;

  if (loading && !data.length) {
    return (
      <div className="dashboard-top-personnel-skeleton" aria-hidden="true">
        {Array.from({ length: Math.max(4, limit || 6) }).map((_, index) => (
          <div className="dashboard-top-personnel-skeleton-row" key={`pending-skeleton-${index}`}>
            <div className="dashboard-top-personnel-skeleton-personnel">
              <Skeleton.Avatar active size={28} shape="circle" />
              <div className="dashboard-top-personnel-skeleton-copy">
                <Skeleton.Input active size="small" style={{ width: 132 }} />
                <Skeleton.Input active size="small" style={{ width: 92 }} />
              </div>
            </div>
            <div className="dashboard-top-personnel-skeleton-metrics">
              {Array.from({ length: 5 }).map((_, metricIndex) => (
                <Skeleton.Button
                  active
                  block
                  key={`pending-skeleton-metric-${index}-${metricIndex}`}
                  size="small"
                  style={{ width: 66 }}
                />
              ))}
            </div>
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="dashboard-top-personnel-table-wrap">
      {loadingOverlay}
      <Table
        className="dashboard-top-personnel-table iis-monitoring-table"
        dataSource={rows}
        pagination={pagination}
        rowKey="key"
        size="small"
        bordered
        scroll={{ x: "max-content" }}
        columns={[
          {
            title: "Personnel",
            key: "personnel",
            fixed: "left",
            width: 190,
            render: (_, row) => (
              <div className="dashboard-personnel-cell">
                <Avatar
                  size={26}
                  style={{ background: colorFromName(row.employeeName) }}
                >
                  {initials(row.employeeName)}
                </Avatar>
                <div>
                  <Text strong>{row.employeeName}</Text>
                  <Text type="secondary">{row.division}</Text>
                </div>
              </div>
            ),
          },
          // {
          //   title: "Current",
          //   dataIndex: "current",
          //   key: "current",
          //   align: "center",
          //   fixed: "left",
          //   width: 82,
          //   render: (value) => (
          //     <Badge
          //       count={formatNumber(value)}
          //       overflowCount={Number.MAX_SAFE_INTEGER}
          //       style={{ backgroundColor: getRiskColor(value) }}
          //     />
          //   ),
          //   sorter: (a, b) => toNumber(a.current) - toNumber(b.current),
          // },
          // {
          //   title: "Previous",
          //   dataIndex: "previous",
          //   key: "previous",
          //   align: "center",
          //   fixed: "left",
          //   width: 84,
          //   render: (value) => formatNumber(value),
          //   sorter: (a, b) => toNumber(a.previous) - toNumber(b.previous),
          // },
          {
            title: "Trend",
            key: "trend",
            fixed: "left",
            width: 70,
            render: (_, row) => (
              <ChangeTag current={row.current} previous={row.previous} />
            ),
          },
          ...dateColumns,
          {
            title: "Avg Days",
            dataIndex: "averageDays",
            key: "averageDays",
            align: "center",
            width: 80,
            sorter: (a, b) => toNumber(a.averageDays) - toNumber(b.averageDays),
            render: (value) => {
              const days = toNumber(value);
              const color =
                days <= 7 ? "#10b981" : days <= 30 ? "#f59e0b" : "#e11d48";
              const bg =
                days <= 7
                  ? "rgba(16,185,129,0.12)"
                  : days <= 30
                    ? "rgba(245,158,11,0.12)"
                    : "rgba(225,29,72,0.12)";
              const pct = Math.min(100, (days / 60) * 100);
              return (
                <div className="personnel-avg-days-cell">
                  <span
                    className="personnel-avg-days-value"
                    style={{ color, background: bg }}
                  >
                    {days.toFixed(1)}d
                  </span>
                  <div className="personnel-avg-days-track">
                    <span style={{ width: `${pct}%`, background: color }} />
                  </div>
                </div>
              );
            },
          },
        ]}
      />
    </div>
  );
}

function buildPendingPersonnelCsvRows(rows) {
  const dateKeys = [
    ...new Set(
      rows.flatMap((row) =>
        row.history.map((entry) =>
          new Date(entry.date).toISOString().slice(0, 10),
        ),
      ),
    ),
  ].sort();

  return rows.map((row) => {
    const historyMap = new Map(
      row.history.map((entry) => [
        new Date(entry.date).toISOString().slice(0, 10),
        entry.count,
      ]),
    );
    return {
      "Employee Name": row.employeeName,
      Division: row.division,
      Section: row.section,
      "Risk Level": riskLabel(getRiskBand(row.current)),
      "Current Pending IIS": row.current,
      "Previous Pending IIS": row.previous,
      Change: row.current - row.previous,
      "Latest Pending Date": formatDate(row.latestDate),
      "Avg Days Acted Upon": row.averageDays.toFixed(2),
      ...Object.fromEntries(
        dateKeys.map((dateKey) => [
          `Pending ${formatTrendDate(new Date(dateKey))}`,
          historyMap.get(dateKey) ?? 0,
        ]),
      ),
    };
  });
}

function PendingPersonnelModal({ data, open, onClose }) {
  const [search, setSearch] = useState("");
  const [division, setDivision] = useState("all");
  const [section, setSection] = useState("all");
  const [risk, setRisk] = useState("all");

  const pendingRows = useMemo(
    () =>
      data
        .filter((row) => row.current > 0)
        .sort((left, right) => right.current - left.current),
    [data],
  );

  const divisionOptions = useMemo(
    () => [
      { value: "all", label: "All Divisions" },
      ...DIVISIONS.filter((item) =>
        pendingRows.some((row) => row.divisionCode === item.code),
      ).map((item) => ({ value: item.code, label: item.code })),
    ],
    [pendingRows],
  );

  const sectionOptions = useMemo(
    () => [
      { value: "all", label: "All Sections" },
      ...[...new Set(pendingRows.map((row) => row.section).filter(Boolean))]
        .sort()
        .map((item) => ({ value: item, label: item })),
    ],
    [pendingRows],
  );

  const riskOptions = useMemo(
    () => [
      { value: "all", label: "All Pending Levels" },
      ...RISK_OPTIONS.filter(
        (item) =>
          item.value !== "all" &&
          item.value !== "none" &&
          pendingRows.some((row) => getRiskBand(row.current) === item.value),
      ),
    ],
    [pendingRows],
  );

  const filteredRows = useMemo(() => {
    const query = search.trim().toLowerCase();
    return pendingRows.filter((row) => {
      if (division !== "all" && row.divisionCode !== division) return false;
      if (section !== "all" && row.section !== section) return false;
      if (risk !== "all" && getRiskBand(row.current) !== risk) return false;
      if (!query) return true;
      return [row.employeeName, row.division, row.section]
        .join(" ")
        .toLowerCase()
        .includes(query);
    });
  }, [division, pendingRows, risk, search, section]);

  const handleExport = () => {
    if (!filteredRows.length) return;
    downloadCsv(
      buildPendingPersonnelCsvRows(filteredRows),
      `iis-pending-personnel-${new Date().toISOString().replace(/[:.]/g, "-")}.csv`,
    );
  };

  const resetFilters = () => {
    setSearch("");
    setDivision("all");
    setSection("all");
    setRisk("all");
  };

  return (
    <Modal
      title="All Pending Personnel"
      open={open}
      onCancel={onClose}
      footer={<Button onClick={onClose}>Close</Button>}
      width={1600}
      className="pending-personnel-modal responsive-data-modal"
      destroyOnHidden
    >
      <div className="pending-personnel-toolbar">
        <Input.Search
          allowClear
          className="pp-search"
          placeholder="Search by name, division, or section..."
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <Select
          className="pp-select"
          value={division}
          options={divisionOptions}
          onChange={setDivision}
          placeholder="Division"
        />
        <Select
          className="pp-select"
          value={section}
          options={sectionOptions}
          onChange={setSection}
          placeholder="Section"
          showSearch
        />
        <Select
          className="pp-select"
          value={risk}
          options={riskOptions}
          onChange={setRisk}
          placeholder="Risk Level"
        />
        <div className="pp-actions">
          <Button icon={<ReloadOutlined />} onClick={resetFilters}>
            Reset
          </Button>
          <Button
            disabled={!filteredRows.length}
            icon={<DownloadOutlined />}
            onClick={handleExport}
            type="primary"
          >
            Export CSV
          </Button>
        </div>
      </div>
      <div className="pending-personnel-summary-row">
        <Text type="secondary">
          Showing {formatNumber(filteredRows.length)} of{" "}
          {formatNumber(pendingRows.length)} pending personnel
        </Text>
      </div>
      <PendingPersonnelTable
        data={filteredRows}
        emptyDescription="No pending personnel match the selected filters"
        limit={0}
        pagination={{
          defaultPageSize: 10,
          pageSizeOptions: ["10", "20", "50", "100"],
          showSizeChanger: true,
          showTotal: (total, range) => `${range[0]}-${range[1]} of ${total}`,
        }}
      />
    </Modal>
  );
}

function AvgDaysInline({ value, count, loading, onClick }) {
  const days = toNumber(value);
  const bg = days <= 7 ? "#10b981" : days <= 30 ? "#f59e0b" : "#e11d48";
  const statusLabel = days <= 7 ? "Fast" : days <= 30 ? "Moderate" : "Slow";
  if (loading && !count) return null;
  return (
    <Tooltip
      title={`Grand avg. days acted upon — from ${formatNumber(count)} IIS account${count === 1 ? "" : "s"}`}
    >
      <button
        type="button"
        className="avg-days-inline"
        onClick={onClick}
        style={{
          background: bg,
          borderLeft: "none",
          borderRadius: 6,
          padding: "3px 8px",
          gap: 5,
        }}
      >
        <FieldTimeOutlined style={{ color: "#fff", fontSize: 13 }} />
        <strong style={{ color: "#fff", fontSize: 13 }}>
          {days.toFixed(1)}d
        </strong>
        <span
          className="avg-days-inline-label"
          style={{ color: "#fff", background: "rgba(0,0,0,0.18)" }}
        >
          {statusLabel}
        </span>
      </button>
    </Tooltip>
  );
}

function GeneralAvgDaysGauge({ value, count }) {
  const maxDays = 60;
  const pct = Math.min(100, (toNumber(value) / maxDays) * 100);
  const color = value <= 7 ? "#10b981" : value <= 30 ? "#f59e0b" : "#e11d48";
  const statusLabel = value <= 7 ? "Fast" : value <= 30 ? "Moderate" : "Slow";
  const statusBg =
    value <= 7
      ? "rgba(16,185,129,0.13)"
      : value <= 30
        ? "rgba(245,158,11,0.13)"
        : "rgba(225,29,72,0.13)";

  return (
    <div className="general-avg-gauge">
      <div className="general-avg-gauge-header">
        <Text className="general-avg-gauge-label">Avg. Days Acted Upon</Text>
        <span
          className="general-avg-gauge-badge"
          style={{ color, background: statusBg }}
        >
          {statusLabel}
        </span>
      </div>
      <div className="general-avg-gauge-value-row">
        <strong style={{ color }}>{toNumber(value).toFixed(1)}</strong>
        <span className="general-avg-gauge-unit">days</span>
      </div>
      <div className="general-avg-gauge-track-wrap">
        <div className="general-avg-gauge-track">
          <span
            className="general-avg-gauge-zone"
            style={{ flex: 7, background: "#10b981" }}
          />
          <span
            className="general-avg-gauge-zone"
            style={{ flex: 23, background: "#f59e0b" }}
          />
          <span
            className="general-avg-gauge-zone"
            style={{ flex: 30, background: "#e11d48" }}
          />
          <motion.span
            className="general-avg-gauge-marker"
            style={{ background: color }}
            initial={{ left: "0%" }}
            animate={{ left: `calc(${pct}% - 5px)` }}
            transition={{ duration: 1.1, ease: "easeOut" }}
          />
        </div>
        <div className="general-avg-gauge-zones-label">
          <span style={{ color: "#10b981" }}>Fast ≤7d</span>
          <span style={{ color: "#f59e0b" }}>Mod. ≤30d</span>
          <span style={{ color: "#e11d48" }}>Slow 30d+</span>
        </div>
      </div>
      <Text className="general-avg-gauge-desc">
        Average of current personnel days from last acted. Lower means faster
        movement.
      </Text>
      <Text className="general-avg-gauge-count">
        From {formatNumber(count)} IIS account{count === 1 ? "" : "s"}
      </Text>
    </div>
  );
}

const SECTION_CYCLE_MS = 10000;

function MonthlySectionTrendChart({
  data,
  defaultSection = "all",
  sectionTotals = [],
}) {
  const [override, setOverride] = useState(null);
  const [autoIdx, setAutoIdx] = useState(0);
  const [isAutoPlaying, setIsAutoPlaying] = useState(true);
  const autoTimerRef = useRef(null);

  // Reset to auto-play when the saved default changes
  const prevDefaultRef = useRef(defaultSection);
  useEffect(() => {
    if (defaultSection !== prevDefaultRef.current) {
      prevDefaultRef.current = defaultSection;
      setOverride(null);
      setIsAutoPlaying(true);
      setAutoIdx(0);
    }
  }, [defaultSection]);

  const cyclableSections = data.series.map((s) => s.section);

  // Clamp autoIdx when series shrinks
  useEffect(() => {
    if (cyclableSections.length > 0) {
      setAutoIdx((prev) => (prev >= cyclableSections.length ? 0 : prev));
    }
  }, [cyclableSections.length]);

  // Auto-cycle interval
  useEffect(() => {
    clearInterval(autoTimerRef.current);
    if (!isAutoPlaying || cyclableSections.length <= 1) return;
    autoTimerRef.current = setInterval(() => {
      setAutoIdx((prev) => (prev + 1) % cyclableSections.length);
    }, SECTION_CYCLE_MS);
    return () => clearInterval(autoTimerRef.current);
  }, [isAutoPlaying, cyclableSections.length]);

  // Which section to show
  const focusSection = useMemo(() => {
    if (isAutoPlaying && cyclableSections.length > 0) {
      return cyclableSections[Math.min(autoIdx, cyclableSections.length - 1)];
    }
    const candidate = override !== null ? override : defaultSection;
    if (!candidate || candidate === "all") return cyclableSections[0] || "all";
    const match = data.series.find(
      (s) => sectionKey(s.section) === sectionKey(candidate),
    );
    return match ? match.section : cyclableSections[0] || "all";
  }, [
    isAutoPlaying,
    autoIdx,
    cyclableSections,
    override,
    defaultSection,
    data.series,
  ]);

  const handleUserSelect = (val) => {
    if (!val || val === "all") {
      setOverride(null);
      setIsAutoPlaying(true);
      setAutoIdx(0);
    } else {
      setOverride(val);
      setIsAutoPlaying(false);
    }
  };

  const togglePlay = () => {
    if (isAutoPlaying) {
      setIsAutoPlaying(false);
    } else {
      setOverride(null);
      setIsAutoPlaying(true);
      setAutoIdx(0);
    }
  };

  const dropdownValue = isAutoPlaying
    ? cyclableSections[Math.min(autoIdx, cyclableSections.length - 1)] || "all"
    : override || "all";

  const displayedSeries = data.series.filter(
    (s) => sectionKey(s.section) === sectionKey(focusSection),
  );

  const shownPoints = data.points.filter((point) =>
    displayedSeries.some((s) => toNumber(point.values[s.section]) > 0),
  );
  const chartPoints =
    shownPoints.length === 1
      ? [
          {
            key: shiftMonthKey(shownPoints[0].key, -1),
            ...formatTrendMonth(shiftMonthKey(shownPoints[0].key, -1)),
            values: Object.fromEntries(
              displayedSeries.map((s) => [s.section, 0]),
            ),
          },
          shownPoints[0],
          {
            key: shiftMonthKey(shownPoints[0].key, 1),
            ...formatTrendMonth(shiftMonthKey(shownPoints[0].key, 1)),
            values: Object.fromEntries(
              displayedSeries.map((s) => [s.section, 0]),
            ),
          },
        ]
      : shownPoints;

  if (!data.series.length)
    return (
      <Empty
        image={Empty.PRESENTED_IMAGE_SIMPLE}
        description="No monthly section trend yet"
      />
    );

  const width = 720;
  const height = 160;
  const padX = 30;
  const padY = 32;
  const max = chartPoints.length
    ? Math.max(
        ...chartPoints.flatMap((point) =>
          displayedSeries.map((item) => toNumber(point.values[item.section])),
        ),
        1,
      )
    : 1;
  const xStep =
    chartPoints.length > 1 ? (width - padX * 2) / (chartPoints.length - 1) : 0;

  const currentSeriesItem = displayedSeries[0];
  const currentTotal = currentSeriesItem
    ? sectionTotals.find(
        (s) => sectionKey(s.section) === sectionKey(currentSeriesItem.section),
      )?.count
    : null;

  return (
    <div className="monthly-section-trend">
      <div className="monthly-section-trend-controls">
        <div className="monthly-section-legend">
          {currentSeriesItem && (
            <motion.span
              key={currentSeriesItem.section}
              initial={{ opacity: 0, x: -8 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ duration: 0.3 }}
            >
              <i style={{ background: currentSeriesItem.color }} />
              {currentSeriesItem.section}
              {currentTotal != null && (
                <strong style={{ marginLeft: 3 }}>
                  ({formatNumber(currentTotal)} total)
                </strong>
              )}
            </motion.span>
          )}
        </div>
        <Space size={4}>
          {cyclableSections.length > 1 && (
            <Tooltip
              title={isAutoPlaying ? "Pause auto-cycle" : "Resume auto-cycle"}
            >
              <Button
                size="small"
                type="text"
                icon={
                  isAutoPlaying ? <PauseOutlined /> : <CaretRightOutlined />
                }
                onClick={togglePlay}
                style={{ fontSize: 11 }}
              />
            </Tooltip>
          )}
          <Select
            size="small"
            value={dropdownValue}
            onChange={handleUserSelect}
            style={{ minWidth: 180, flexShrink: 0 }}
            showSearch
            filterOption={(input, option) =>
              String(option?.label ?? "")
                .toLowerCase()
                .includes(input.toLowerCase())
            }
            options={[
              {
                value: "all",
                label: isAutoPlaying ? "⟳ Auto-cycling…" : "Auto-cycle All",
              },
              ...data.series
                .map((s) => s.section)
                .sort()
                .map((s) => ({ value: s, label: s })),
            ]}
          />
        </Space>
      </div>

      {cyclableSections.length > 1 && (
        <div className="section-auto-dots">
          {cyclableSections.map((sec, i) => (
            <button
              key={sec}
              className={`section-auto-dot${
                sectionKey(sec) === sectionKey(focusSection) ? " active" : ""
              }`}
              onClick={() => handleUserSelect(sec)}
              title={sec}
              style={{
                background:
                  sectionKey(sec) === sectionKey(focusSection)
                    ? data.series[i]?.color
                    : undefined,
              }}
            />
          ))}
        </div>
      )}

      <AnimatePresence mode="wait">
        <motion.div
          key={focusSection}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -8 }}
          transition={{ duration: 0.3 }}
        >
          {chartPoints.length === 0 ? (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={`No data for ${focusSection}`}
              style={{ margin: "12px 0" }}
            />
          ) : (
            <svg
              className="trend-chart monthly-section-chart"
              viewBox={`0 0 ${width} ${height}`}
              role="img"
              aria-label="Monthly section trend"
            >
              {[0, 0.5, 1].map((tick) => (
                <line
                  key={tick}
                  x1={padX}
                  x2={width - padX}
                  y1={padY + tick * (height - padY * 2)}
                  y2={padY + tick * (height - padY * 2)}
                  className="trend-grid-line"
                />
              ))}
              {displayedSeries.map((item) => {
                const points = chartPoints.map((point, index) => {
                  const x = padX + index * xStep;
                  const y =
                    height -
                    padY -
                    (toNumber(point.values[item.section]) / max) *
                      (height - padY * 2);
                  return {
                    ...point,
                    x,
                    y,
                    count: toNumber(point.values[item.section]),
                  };
                });
                return (
                  <g key={item.section}>
                    <motion.polyline
                      points={points.map((p) => `${p.x},${p.y}`).join(" ")}
                      fill="none"
                      stroke={item.color}
                      className="monthly-section-line"
                      initial={{ pathLength: 0, opacity: 0 }}
                      animate={{ pathLength: 1, opacity: 1 }}
                      transition={{ duration: 0.6 }}
                    />
                    {points.map((point, pidx) => (
                      <g key={`${item.section}-${point.key}`}>
                        {pidx === points.length - 1 && (
                          <circle
                            cx={point.x}
                            cy={point.y}
                            r="3"
                            fill={item.color}
                            style={{ pointerEvents: "none" }}
                          >
                            <animate
                              attributeName="r"
                              from="3"
                              to="13"
                              dur="1.8s"
                              repeatCount="indefinite"
                            />
                            <animate
                              attributeName="opacity"
                              from="0.55"
                              to="0"
                              dur="1.8s"
                              repeatCount="indefinite"
                            />
                          </circle>
                        )}
                        {point.count > 0 && (
                          <text
                            x={point.x}
                            y={point.y - 7}
                            textAnchor="middle"
                            className="trend-data-label"
                            fill={item.color}
                          >
                            {formatNumber(point.count)}
                          </text>
                        )}
                        <circle
                          cx={point.x}
                          cy={point.y}
                          r="3"
                          fill="#fff"
                          stroke={item.color}
                          strokeWidth="2"
                        >
                          <title>{`${item.section} ${point.label}: ${formatNumber(point.count)}`}</title>
                        </circle>
                      </g>
                    ))}
                  </g>
                );
              })}
              {chartPoints.map((point, index) => (
                <text
                  key={point.key}
                  x={padX + index * xStep}
                  y={height - 5}
                  textAnchor="middle"
                  className="trend-label"
                >
                  {point.shortLabel}
                </text>
              ))}
            </svg>
          )}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

function TrendLineChart({ data }) {
  if (!data.length)
    return (
      <Empty
        image={Empty.PRESENTED_IMAGE_SIMPLE}
        description="No transaction trend yet"
      />
    );
  const width = 720;
  const height = 178;
  const padX = 30;
  const padY = 32;
  const showCumulative = data.some(
    (point) =>
      point.cumulative !== undefined &&
      point.cumulative !== null &&
      toNumber(point.cumulative) !== toNumber(point.count),
  );
  const max = Math.max(
    ...data.flatMap((point) => [
      point.count,
      showCumulative ? point.cumulative || 0 : 0,
    ]),
    1,
  );
  const xStep = data.length > 1 ? (width - padX * 2) / (data.length - 1) : 0;
  const points = data.map((point, index) => {
    const x = padX + index * xStep;
    const y = height - padY - (point.count / max) * (height - padY * 2);
    return { ...point, x, y };
  });
  const line = points.map((point) => `${point.x},${point.y}`).join(" ");
  const cumulativePoints = points.map((point) => {
    const y =
      height - padY - ((point.cumulative || 0) / max) * (height - padY * 2);
    return { ...point, y };
  });
  const cumulativeLine = cumulativePoints
    .map((point) => `${point.x},${point.y}`)
    .join(" ");
  const area = `${padX},${height - padY} ${line} ${width - padX},${height - padY}`;
  const peak = data.reduce(
    (best, point) => (point.count > (best?.count || 0) ? point : best),
    data[0],
  );

  return (
    <div className="trend-chart-wrap">
      <svg
        className="trend-chart"
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label="Total IIS transaction trend"
      >
        <defs>
          <linearGradient id="trendFill" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="#1677ff" stopOpacity="0.18" />
            <stop offset="100%" stopColor="#1677ff" stopOpacity="0" />
          </linearGradient>
        </defs>
        {[0, 0.25, 0.5, 0.75, 1].map((tick) => (
          <line
            key={tick}
            x1={padX}
            x2={width - padX}
            y1={padY + tick * (height - padY * 2)}
            y2={padY + tick * (height - padY * 2)}
            className="trend-grid-line"
          />
        ))}
        <polygon points={area} fill="url(#trendFill)" />
        {showCumulative && (
          <motion.polyline
            points={cumulativeLine}
            fill="none"
            className="trend-line trend-line-cumulative"
            initial={{ pathLength: 0, opacity: 0 }}
            animate={{ pathLength: 1, opacity: 1 }}
            transition={{ duration: 0.8 }}
          />
        )}
        <motion.polyline
          points={line}
          fill="none"
          className="trend-line"
          initial={{ pathLength: 0, opacity: 0 }}
          animate={{ pathLength: 1, opacity: 1 }}
          transition={{ duration: 0.8, delay: 0.1 }}
        />
        {points.map((point, idx) => (
          <g key={point.key}>
            {idx === points.length - 1 && (
              <circle
                cx={point.x}
                cy={point.y}
                r="4"
                className="trend-dot-pulse"
              >
                <animate
                  attributeName="r"
                  from="4"
                  to="18"
                  dur="1.8s"
                  repeatCount="indefinite"
                />
                <animate
                  attributeName="opacity"
                  from="0.55"
                  to="0"
                  dur="1.8s"
                  repeatCount="indefinite"
                />
              </circle>
            )}
            <text
              x={point.x}
              y={point.y - 8}
              textAnchor="middle"
              className="trend-data-label"
            >
              {formatNumber(point.count)}
            </text>
            <circle cx={point.x} cy={point.y} r="4" className="trend-dot">
              <title>{`${point.label}: ${formatNumber(point.count)}`}</title>
            </circle>
            <text
              x={point.x}
              y={height - 6}
              textAnchor="middle"
              className="trend-label"
            >
              {point.shortLabel}
            </text>
          </g>
        ))}
      </svg>
      <div className="trend-chart-legend">
        <span>
          <i className="legend-monthly" />
          Monthly total IIS transactions
        </span>
        {showCumulative && (
          <span>
            <i className="legend-cumulative" />
            Cumulative total
          </span>
        )}
        <span>
          Latest: <strong>{formatNumber(data[data.length - 1]?.count)}</strong>
        </span>
        <span>
          Peak:{" "}
          <strong>
            {peak?.shortLabel || "-"} ({formatNumber(peak?.count)})
          </strong>
        </span>
      </div>
    </div>
  );
}

function DashboardSkeleton({ progress = 0, publicMode = false, error, onRetry, onLogout }) {
  return (
    <div className="dashboard-onepage dashboard-skeleton" aria-busy="true" aria-live="polite">
      <Progress
        percent={Math.min(100, Math.max(0, Math.round(progress)))}
        showInfo={false}
        size="small"
        strokeColor="#1677ff"
        status={error ? "exception" : "active"}
        style={{ marginBottom: 12 }}
      />
      {error ? (
        <Alert
          type="error"
          showIcon
          message="Could not load the dashboard"
          description={error}
          style={{ marginBottom: 16 }}
          action={
            <Space>
              <Button size="small" onClick={onRetry}>Retry</Button>
              {!publicMode && onLogout ? (
                <Button size="small" danger icon={<LogoutOutlined />} onClick={onLogout}>
                  Log out
                </Button>
              ) : null}
            </Space>
          }
        />
      ) : null}
      <Card className="dashboard-title-card" style={{ marginBottom: 16 }}>
        <Skeleton active title={{ width: 280 }} paragraph={{ rows: 1, width: [180] }} />
      </Card>
      <Text type="secondary" className="dashboard-skeleton-label">
        <DatabaseOutlined /> Loading summary cards…
      </Text>
      <Row gutter={[12, 12]} style={{ marginTop: 6, marginBottom: 16 }}>
        {[1, 2, 3, 4].map((key) => (
          <Col xs={12} sm={12} md={6} key={key}>
            <Card size="small">
              <Skeleton active title={{ width: 90 }} paragraph={{ rows: 2, width: ["60%", "40%"] }} />
            </Card>
          </Col>
        ))}
      </Row>
      <Text type="secondary" className="dashboard-skeleton-label">
        <BarChartOutlined /> Loading charts &amp; trends…
      </Text>
      <Row gutter={[12, 12]} style={{ marginTop: 6, marginBottom: 16 }}>
        <Col xs={24} lg={14}>
          <Card>
            <Skeleton.Node active style={{ width: "100%", height: 260 }}>
              <BarChartOutlined style={{ fontSize: 40, color: "#bfbfbf" }} />
            </Skeleton.Node>
          </Card>
        </Col>
        <Col xs={24} lg={10}>
          <Card>
            <Skeleton active paragraph={{ rows: 6 }} />
          </Card>
        </Col>
      </Row>
      <Text type="secondary" className="dashboard-skeleton-label">
        <TeamOutlined /> Loading top pending personnel…
      </Text>
      <Card style={{ marginTop: 6 }}>
        <Skeleton active title={{ width: 220 }} paragraph={{ rows: 8 }} />
      </Card>
    </div>
  );
}


export default function DashboardPage({ publicMode = false }) {
  const navigate = useNavigate();
  const { user, logout } = useAuth();
  const dashboardRunRef = useRef(0);
  const visitorIdRef = useRef(publicMode ? getPublicVisitorId() : "");
  const [dashboardSettings, setDashboardSettings] = useState(() =>
    loadDashboardSettings(),
  );
  // When the user logs in, apply their server-saved preferences so the setting
  // persists across logout/login and across different browsers/devices.
  useEffect(() => {
    const serverSection =
      user?.preferences?.dashboardSettings?.defaultTrendSection;
    if (serverSection !== undefined && serverSection !== null) {
      setDashboardSettings((prev) => {
        if (prev.defaultTrendSection === serverSection) return prev;
        const next = { ...prev, defaultTrendSection: serverSection };
        return next;
      });
    }
  }, [user?.preferences?.dashboardSettings?.defaultTrendSection]);
  useEffect(() => {
    const handler = (e) =>
      setDashboardSettings(e.detail || loadDashboardSettings());
    window.addEventListener(DASHBOARD_SETTINGS_CHANGED_EVENT, handler);
    return () =>
      window.removeEventListener(DASHBOARD_SETTINGS_CHANGED_EVENT, handler);
  }, []);

  const [messageApi, contextHolder] = message.useMessage();
  const cachedDashboard = loadSessionDashboardCache(publicMode);
  const [dashboardData, setDashboardData] = useState(
    () =>
      cachedDashboard || {
        monitoringRows: [],
        personnelRows: [],
        transactionSummary: EMPTY_TRANSACTION_SUMMARY,
      },
  );
  const [loading, setLoading] = useState(!cachedDashboard);
  const [startupLoading, setStartupLoading] = useState(!cachedDashboard);
  const [loadProgress, setLoadProgress] = useState(cachedDashboard ? 100 : 8);
  const [error, setError] = useState("");
  const [detail, setDetail] = useState(null);
  const [chartModal, setChartModal] = useState(null);
  const [avgDaysModalOpen, setAvgDaysModalOpen] = useState(false);
  const [pendingPersonnelOpen, setPendingPersonnelOpen] = useState(false);
  const [tourOpen, setTourOpen] = useState(false);
  const [filters, setFilters] = useState({
    division: "all",
    section: "all",
    risk: "all",
  });
  // Progressive reveal: paint KPI cards first (stage 0), then charts (stage 1),
  // then the heavier bottom components (stage 2) on subsequent frames so the
  // page becomes interactive sooner instead of committing everything at once.
  const [revealStage, setRevealStage] = useState(cachedDashboard ? 2 : 0);

  const setFilter = (key, value) =>
    setFilters((current) => ({ ...current, [key]: value }));

  const loadDashboard = useCallback(
    async ({ forceRefresh = false, silent = false } = {}) => {
      const runId = dashboardRunRef.current + 1;
      dashboardRunRef.current = runId;
      const modeKey = dashboardModeKey(publicMode);
      const hasCache = Boolean(_dashboardCache[modeKey]);
      if (!forceRefresh && hasFreshDashboardCache(publicMode)) {
        setDashboardData(_dashboardCache[modeKey]);
        setStartupLoading(false);
        setLoadProgress(100);
        setLoading(false);
        return;
      } else if (!silent) {
        setLoading(true);
      }
      if (!forceRefresh && hasCache && silent) {
        setDashboardData(_dashboardCache[modeKey]);
      }

      setError("");
      try {
        if (!_dashboardRequest[modeKey] || forceRefresh) {
          _dashboardRequest[modeKey] = publicMode
            ? dashboardApi.getPublicData(visitorIdRef.current).finally(() => {
                _dashboardRequest[modeKey] = null;
              })
            : dashboardApi.getData(forceRefresh).finally(() => {
                _dashboardRequest[modeKey] = null;
              });
        }

        if (publicMode) {
          const publicResult = await _dashboardRequest[modeKey];
          const publicData = publicResult.data.data || {};
          const nextData = {
            monitoringRows: publicData.monitoringRows || [],
            personnelRows: [],
            transactionSummary: {
              ...EMPTY_TRANSACTION_SUMMARY,
              ...(publicData.transactionSummary || {}),
            },
          };

          if (runId !== dashboardRunRef.current) return;
          saveSessionDashboardCache(nextData, publicMode);
          setDashboardData(nextData);
          setLoadProgress(100);
          setStartupLoading(false);
          return;
        }

        const dashboardResult = await _dashboardRequest[modeKey];
        const privateData = dashboardResult.data || {};
        const nextData = {
          monitoringRows: privateData.monitoringRows || [],
          personnelRows: [],
          transactionSummary: {
            ...EMPTY_TRANSACTION_SUMMARY,
            ...(privateData.transactionSummary || {}),
          },
        };

        if (runId !== dashboardRunRef.current) return;
        saveSessionDashboardCache(nextData, publicMode);
        setDashboardData(nextData);
        setLoadProgress(100);
        setStartupLoading(false);
      } catch (err) {
        const msg = getApiMessage(err, "Failed to load dashboard analytics.");
        if (_dashboardCache[modeKey]) {
          setDashboardData(_dashboardCache[modeKey]);
          setStartupLoading(false);
          setLoadProgress(100);
          if (!silent)
            messageApi.warning(
              "Showing cached dashboard analytics while the server refresh is unavailable.",
            );
        } else {
          setError(msg);
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [messageApi, publicMode],
  );

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  useEffect(() => {
    if (!startupLoading || !loading || error) return undefined;
    const intervalId = window.setInterval(() => {
      setLoadProgress((current) => {
        if (current >= 94) return current;
        const next = current + (current < 40 ? 7 : current < 70 ? 4 : 2);
        return Math.min(next, 94);
      });
    }, 450);
    return () => window.clearInterval(intervalId);
  }, [error, loading, startupLoading]);

  // Stagger the heavy sections in after the cards paint.
  useEffect(() => {
    if (startupLoading) {
      setRevealStage(0);
      return undefined;
    }
    const t1 = window.setTimeout(() => setRevealStage((s) => Math.max(s, 1)), 80);
    const t2 = window.setTimeout(() => setRevealStage((s) => Math.max(s, 2)), 240);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [startupLoading]);

  useEffect(() => {
    const refresh = () => {
      loadDashboard({ forceRefresh: true, silent: true });
    };
    const refreshIfVisible = () => {
      if (!document.hidden) loadDashboard({ silent: true });
    };
    const intervalId = window.setInterval(
      refreshIfVisible,
      DASHBOARD_REFRESH_MS,
    );
    window.addEventListener("embr3:iis-monitoring-summary-changed", refresh);
    window.addEventListener("embr3:iis-transactions-changed", refresh);
    window.addEventListener("focus", refreshIfVisible);
    window.addEventListener("online", refreshIfVisible);
    document.addEventListener("visibilitychange", refreshIfVisible);
    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener(
        "embr3:iis-monitoring-summary-changed",
        refresh,
      );
      window.removeEventListener("embr3:iis-transactions-changed", refresh);
      window.removeEventListener("focus", refreshIfVisible);
      window.removeEventListener("online", refreshIfVisible);
      document.removeEventListener("visibilitychange", refreshIfVisible);
    };
  }, [loadDashboard]);

  const analytics = useMemo(() => {
    const rawMonitoringDetails = dashboardData.monitoringRows.map((row) => {
      const history = getPastHistory(row);
      const countedHistory = history.filter((entry) => entry.count !== null && entry.count !== undefined);
      const latest = countedHistory[countedHistory.length - 1] || null;
      const previous = countedHistory[countedHistory.length - 2] || null;
      const section = sectionName(normalizeSection(row.section));
      const current = toNumber(latest?.count ?? row.latestPendingCount);
      return {
        key: row.summaryKey || row._id || row.employeeName,
        employeeName: row.employeeName || "Unassigned employee",
        division: row.division || "Unassigned",
        divisionCode: divisionCode(row.division, section),
        section,
        current,
        previous: toNumber(previous?.count),
        averageDays: toNumber(row.averageDaysFromLastActed),
        averageWeight: current,
        latestDate: latest?.date || row.latestPendingDate,
        history,
      };
    });
    const detailMap = new Map();
    rawMonitoringDetails.forEach((row) => {
      const key = row.key || normalizeName(row.employeeName);
      if (!detailMap.has(key)) {
        detailMap.set(key, { ...row, key, history: [], current: 0, previous: 0 });
      }
      const target = detailMap.get(key);
      target.employeeName = target.employeeName || row.employeeName;
      target.division = target.division && target.division !== "Unassigned" ? target.division : row.division;
      target.divisionCode = target.divisionCode && target.divisionCode !== "OTHER" ? target.divisionCode : row.divisionCode;
      target.section = target.section && target.section !== "Unassigned" ? target.section : row.section;
      target.averageDays = Math.max(toNumber(target.averageDays), toNumber(row.averageDays));
      target.history.push(...row.history);
    });
    const allMonitoringDetails = [...detailMap.values()].map((row) => {
      const historyByDate = new Map();
      row.history.forEach((entry) => {
        if (!entry?.date) return;
        const key = new Date(entry.date).toISOString().slice(0, 10);
        const existing = historyByDate.get(key);
        const count = entry.count === null || entry.count === undefined ? null : toNumber(entry.count);
        if (existing && count !== null && toNumber(existing.count) >= count) return;
        const nextEntry = { ...entry, count };
        historyByDate.set(key, nextEntry);
      });
      const history = [...historyByDate.values()]
        .sort((left, right) => new Date(left.date) - new Date(right.date));
      const countedHistory = history.filter((entry) => entry.count !== null && entry.count !== undefined);
      const latest = countedHistory[countedHistory.length - 1] || null;
      const previous = countedHistory[countedHistory.length - 2] || null;
      const current = toNumber(latest?.count);
      return {
        ...row,
        current,
        previous: toNumber(previous?.count),
        averageWeight: current,
        latestDate: latest?.date || row.latestDate,
        history,
      };
    });

    const transactionSummary =
      dashboardData.transactionSummary || EMPTY_TRANSACTION_SUMMARY;
    const unitTrend = transactionSummary.unitTrend || [];
    const monthlyTrendSections = unitTrend.flatMap((point) =>
      Object.keys(point.sections || {}),
    );
    // Normalize transactionSections (full names → acronyms) and merge duplicates.
    // These now arrive on the same per-upload-date basis as the headline total, and
    // carry the previous upload's count where one was recorded, so the per-section
    // delta is preserved through the merge instead of being dropped.
    const sectionTotals = new Map();
    (transactionSummary.transactionSections || []).forEach((row) => {
      const key = normalizeSection(row.section);
      if (!sectionTotals.has(key)) {
        sectionTotals.set(key, { ...row, key, section: key });
      } else {
        const entry = sectionTotals.get(key);
        entry.count = (entry.count || 0) + (row.count || 0);
        entry.previous = (entry.previous || 0) + (row.previous || 0);
        entry.difference = (entry.difference || 0) + (row.difference || 0);
        if ((row.latest || 0) > (entry.latest || 0)) entry.latest = row.latest;
      }
    });
    const normalizedTransactionSections = [...sectionTotals.values()];

    // Per-division transaction breakdown, on the same upload-date basis. Distinct
    // from `divisionTiles`, which counts PENDING work per division from the
    // monitoring rows — this counts the transactions the upload itself carried.
    const transactionDivisions = (transactionSummary.transactionDivisions || [])
      .map((row) => ({
        ...row,
        key: row.division || row.key,
        division: row.division || row.key,
      }))
      .filter((row) => toNumber(row.count) > 0)
      .sort((left, right) => right.count - left.count);
    const sectionDeltaAvailable = Boolean(transactionSummary.sectionDeltaAvailable);
    const uploadDateSeries = transactionSummary.uploadDateSeries || [];

    const sectionOptions = [
      ...new Set(
        [
          ...allMonitoringDetails.map((row) => row.section),
          ...normalizedTransactionSections.map((row) => row.section),
          ...monthlyTrendSections.map((section) => sectionName(normalizeSection(section))),
        ].filter(Boolean),
      ),
    ].sort();

    const monitoringDetails = allMonitoringDetails.filter((row) => {
      if (filters.division !== "all" && row.divisionCode !== filters.division)
        return false;
      if (filters.section !== "all" && row.section !== filters.section)
        return false;
      if (filters.risk !== "all" && getRiskBand(row.current) !== filters.risk)
        return false;
      return true;
    });

    const divisionTiles = DIVISIONS.map((division) => {
      const rows = monitoringDetails.filter(
        (row) => row.divisionCode === division.code,
      );
      const current = rows.reduce((sum, row) => sum + row.current, 0);
      const previous = rows.reduce((sum, row) => sum + row.previous, 0);
      return { ...division, current, previous, rows };
    }).filter((division) => division.current > 0);

    // Per-section average days, weighted by each employee's pending count so a
    // section's figure is the average across its transactions rather than across
    // its people. `pending` is carried through so the chart/table can show the
    // weight behind each bar.
    const avgMap = new Map();
    monitoringDetails.forEach((row) => {
      if (row.current <= 0) return;
      if (!avgMap.has(row.section))
        avgMap.set(row.section, {
          section: row.section,
          weightedDays: 0,
          pending: 0,
          accounts: 0,
          employees: 0,
        });
      const entry = avgMap.get(row.section);
      entry.weightedDays += row.averageDays * row.current;
      entry.pending += row.current;
      entry.accounts += 1;
      entry.employees += 1;
    });
    const averageDays = [...avgMap.values()]
      .map((item) => ({
        ...item,
        average: weightedAverageDays(item.weightedDays, item.pending),
      }))
      .sort((left, right) => right.average - left.average);
    const grandAverageRows = allMonitoringDetails.filter(
      (row) => row.averageWeight > 0,
    );
    const grandAverageCount = grandAverageRows.length;
    const grandAverageDays = weightedAverageDays(
      grandAverageRows.reduce(
        (sum, row) => sum + row.averageDays * row.averageWeight,
        0,
      ),
      grandAverageRows.reduce((sum, row) => sum + row.averageWeight, 0),
    );
    const historyDateMap = new Map();
    allMonitoringDetails.forEach((row) => {
      const employeeKey =
        row.key ||
        normalizeName(`${row.employeeName}:${row.section}:${row.division}`);
      row.history.forEach((entry) => {
        if (!entry?.date) return;
        const key = new Date(entry.date).toISOString().slice(0, 10);
        if (!historyDateMap.has(key)) {
          historyDateMap.set(key, {
            key,
            date: entry.date,
            employees: new Map(),
          });
        }
        const point = historyDateMap.get(key);
        const count = toNumber(entry.count);
        const existing = point.employees.get(employeeKey);
        if (!existing || count > existing.count) {
          point.employees.set(employeeKey, {
            count,
            averageDays: toNumber(row.averageDays),
          });
        }
      });
    });
    const grandAverageHistory = fillGrandAverageHistory([...historyDateMap.values()]
      .map((point) => {
        const employees = [...point.employees.values()];
        const pendingEmployees = employees.filter(
          (employee) => employee.count > 0,
        );
        const totalPending = pendingEmployees.reduce(
          (sum, employee) => sum + employee.count,
          0,
        );
        // Weighted by each employee's pending count on that date, so the trend
        // line tracks the average across transactions and stays comparable with
        // the headline figure.
        const averageRows = pendingEmployees.filter(
          (employee) => employee.averageDays > 0,
        );
        const averageDays = weightedAverageDays(
          averageRows.reduce(
            (sum, employee) => sum + employee.averageDays * employee.count,
            0,
          ),
          averageRows.reduce((sum, employee) => sum + employee.count, 0),
        );
        return {
          key: point.key,
          date: point.date,
          totalPending,
          personnel: pendingEmployees.length,
          averageDays,
          averageStatus: getAverageStatus(averageDays),
        };
      })
      .sort((left, right) => new Date(right.date) - new Date(left.date)));
    const currentGrandSnapshot = grandAverageHistory[0] || null;
    const previousGrandSnapshot = previousGrandAverageSnapshot(grandAverageHistory);

    const transactionSections = normalizedTransactionSections
      .filter(
        (row) => filters.section === "all" || row.section === filters.section,
      )
      .sort((left, right) => right.count - left.count);
    const hasActiveFilters =
      filters.division !== "all" ||
      filters.section !== "all" ||
      filters.risk !== "all";
    const filteredSectionKeys = new Set(
      monitoringDetails.map((row) => sectionKey(row.section)),
    );
    const transactionTypes = (transactionSummary.transactionTypes || [])
      .map((row) => {
        const sectionCounts = row.sections || {};
        const filteredCount = Object.entries(sectionCounts).reduce(
          (sum, [section, count]) =>
            filteredSectionKeys.has(sectionKey(section))
              ? sum + toNumber(count)
              : sum,
          0,
        );
        return {
          key: row.key || row.type || "Unspecified",
          type: row.type || row.key || "Unspecified",
          count: hasActiveFilters ? filteredCount : toNumber(row.count),
          latest: row.latest || 0,
          sections: sectionCounts,
        };
      })
      .filter((row) => row.count > 0)
      .sort((left, right) => right.count - left.count);

    const trend = (transactionSummary.trend || []).reduce((acc, month) => {
      const count = toNumber(month.count);
      acc.push({
        key: month.key,
        label: month.label,
        shortLabel: month.shortLabel,
        count,
        cumulative: toNumber(month.cumulative || count),
        time: new Date(month.key + "-01").getTime(),
      });
      return acc;
    }, []);
    const monthlySectionTrend = buildMonthlySectionTrend(
      unitTrend,
      normalizedTransactionSections,
      { section: "all" },
    );
    const latestCountDate = allMonitoringDetails.reduce(
      (latest, row) =>
        Math.max(
          latest,
          row.latestDate ? new Date(row.latestDate).getTime() : 0,
        ),
      0,
    );
    const latestTransactionSectionTime =
      toNumber(transactionSummary.latestDataTime) ||
      transactionSections.reduce(
        (latest, row) => Math.max(latest, toNumber(row.latest)),
        0,
      );
    const latestTime = Math.max(
      toNumber(transactionSummary.latestDataTime),
      toNumber(transactionSummary.latestTime),
      latestCountDate,
    );

    return {
      allMonitoringDetails,
      monitoringDetails,
      divisionTiles,
      averageDays,
      grandAverageDays,
      grandAverageCount,
      grandAverageHistory,
      currentGrandSnapshot,
      previousGrandSnapshot,
      filterOptions: { sections: sectionOptions },
      trend,
      monthlySectionTrend,
      transactionSections,
      transactionDivisions,
      sectionDeltaAvailable,
      uploadDateSeries,
      transactionTypes,
      latestTransactionSectionTime,
      latestTime,
      latestCountDate,
      totalTransactions: transactionSummary.totalTransactions || 0,
      previousTotalTransactions:
        transactionSummary.previousTotalTransactions || 0,
      // "Total IIS Transactions": distinct transactions the latest upload date
      // landed, against the same measure for the previous upload date.
      generalTotalCurrent:
        transactionSummary.generalTotal?.current ??
        (transactionSummary.totalTransactions || 0),
      generalTotalPrevious:
        transactionSummary.generalTotal?.previous ??
        (transactionSummary.previousTotalTransactions || 0),
      generalTotalCurrentDate: transactionSummary.generalTotal?.currentDateKey || null,
      generalTotalPreviousDate: transactionSummary.generalTotal?.previousDateKey || null,
      latestUploadCount: transactionSummary.latestUploadCount || 0,
    };
  }, [dashboardData, filters]);

  // Persist known sections to localStorage so the Settings dropdown can read them
  useEffect(() => {
    saveKnownSections(analytics.filterOptions.sections);
  }, [analytics.filterOptions.sections]);

  const detailColumns =
    detail?.type === "transactions"
      ? [
          {
            title: "Section",
            dataIndex: "section",
            key: "section",
            sorter: (a, b) =>
              String(a.section || "").localeCompare(String(b.section || "")),
          },
          {
            title: "Transactions",
            dataIndex: "count",
            key: "count",
            align: "right",
            defaultSortOrder: "descend",
            sorter: (a, b) => toNumber(a.count) - toNumber(b.count),
            render: formatNumber,
          },
          // Only shown when the previous upload actually has a recorded
          // breakdown. Before per-upload snapshots existed those rows were
          // re-stamped away, so a "previous" figure would be invented.
          ...(analytics.sectionDeltaAvailable
            ? [
                {
                  title: "Previous Upload",
                  dataIndex: "previous",
                  key: "previous",
                  align: "right",
                  sorter: (a, b) => toNumber(a.previous) - toNumber(b.previous),
                  render: formatNumber,
                },
                {
                  title: "Change",
                  dataIndex: "difference",
                  key: "difference",
                  align: "right",
                  sorter: (a, b) =>
                    toNumber(a.difference) - toNumber(b.difference),
                  render: (value) => {
                    const diff = toNumber(value);
                    if (!diff) return <Tag>0</Tag>;
                    return (
                      <Tag color={diff > 0 ? "red" : "green"}>
                        {diff > 0 ? "+" : ""}
                        {formatNumber(diff)}
                      </Tag>
                    );
                  },
                },
              ]
            : []),
          {
            title: "Latest Activity",
            dataIndex: "latest",
            key: "latest",
            sorter: (a, b) => safeDateTime(a.latest) - safeDateTime(b.latest),
            render: (value) => formatDate(value),
          },
        ]
      : [
          {
            title: "Personnel",
            dataIndex: "employeeName",
            key: "employeeName",
            sorter: (a, b) =>
              String(a.employeeName || "").localeCompare(
                String(b.employeeName || ""),
              ),
          },
          {
            title: "Section",
            dataIndex: "section",
            key: "section",
            sorter: (a, b) =>
              String(a.section || "").localeCompare(String(b.section || "")),
          },
          {
            title: "Current",
            dataIndex: "current",
            key: "current",
            align: "right",
            sorter: (a, b) => toNumber(a.current) - toNumber(b.current),
            render: formatNumber,
          },
          {
            title: "Previous",
            dataIndex: "previous",
            key: "previous",
            align: "right",
            sorter: (a, b) => toNumber(a.previous) - toNumber(b.previous),
            render: formatNumber,
          },
          {
            title: "Change",
            key: "change",
            align: "right",
            render: (_, row) => (
              <Tag color={row.current - row.previous >= 0 ? "gold" : "green"}>
                {row.current - row.previous >= 0 ? "+" : ""}
                {formatNumber(row.current - row.previous)}
              </Tag>
            ),
          },
          {
            title: "Avg. Days",
            dataIndex: "averageDays",
            key: "averageDays",
            align: "right",
            defaultSortOrder: "descend",
            sorter: (a, b) => toNumber(a.averageDays) - toNumber(b.averageDays),
            render: (value) => `${toNumber(value).toFixed(1)}d`,
          },
        ];
  const detailSectionSummary = buildSectionSummary(detail?.rows || []);
  const SECTION_COLORS = [
    "#1677ff",
    "#0f766e",
    "#b7791f",
    "#7c3aed",
    "#e11d48",
    "#0369a1",
    "#15803d",
    "#c2410c",
  ];

  const logDashboardAction = useCallback(
    (action, details, meta = {}) => {
      const payload = publicMode
        ? {
            action: `dashboard.public.${action}`,
            details,
            visitorId: visitorIdRef.current,
            meta,
          }
        : { action: `dashboard.${action}`, details, meta };
      const request = publicMode
        ? dashboardApi.logPublicAction(payload)
        : dashboardApi.logAction(payload);
      request.catch(() => {});
    },
    [publicMode],
  );

  const buildDashboardCsvRows = () => [
    {
      category: "Summary",
      item: "Total IIS Transactions",
      value: analytics.generalTotalCurrent,
      previous: analytics.generalTotalPrevious,
      latest: formatDate(analytics.latestTime || analytics.latestCountDate),
    },
    {
      category: "Summary",
      item: "Grand Avg. Days Acted Upon",
      value: analytics.grandAverageDays.toFixed(2),
      previous: "",
      latest: formatDate(analytics.latestCountDate),
    },
    ...analytics.divisionTiles.map((tile) => ({
      category: "Division Pending IIS",
      item: tile.label,
      value: tile.current,
      previous: tile.previous,
      latest: formatDate(analytics.latestCountDate),
    })),
    ...analytics.transactionSections.map((row) => ({
      category: "Transactions by Section",
      item: row.section,
      value: row.count,
      previous: "",
      latest: formatDate(row.latest),
    })),
    ...analytics.transactionTypes.map((row) => ({
      category: "Transactions by Document Type",
      item: row.type,
      value: row.count,
      previous: "",
      latest: formatDate(row.latest),
    })),
    ...analytics.averageDays.map((row) => ({
      category: "Average Days by Section",
      item: row.section,
      value: row.average.toFixed(2),
      previous: "",
      latest: formatDate(analytics.latestCountDate),
    })),
    ...analytics.trend.map((row) => ({
      category: "Monthly Trend",
      item: row.label,
      value: row.count,
      previous: row.cumulative,
      latest: row.key,
    })),
  ];

  const buildPersonnelSummaryCsvRows = () =>
    [...analytics.allMonitoringDetails]
      .sort((a, b) => b.current - a.current)
      .map((row) => ({
        "Employee Name": row.employeeName,
        Division: row.division,
        Section: row.section,
        "IIS Count (Current)": row.current,
        "IIS Count (Previous)": row.previous,
        Change: row.current - row.previous,
        "Avg Days Acted Upon": row.averageDays.toFixed(2),
      }));

  const handleExportCsv = () => {
    const rows = publicMode
      ? buildPersonnelSummaryCsvRows()
      : buildDashboardCsvRows();
    if (!rows.length) {
      messageApi.warning("No dashboard data is available for export yet.");
      return;
    }
    const filename = publicMode
      ? `iis-personnel-summary-${new Date().toISOString().replace(/[:.]/g, "-")}.csv`
      : `iis-dashboard-${new Date().toISOString().replace(/[:.]/g, "-")}.csv`;
    downloadCsv(rows, filename);
    logDashboardAction(
      "export_csv",
      publicMode
        ? "Public dashboard personnel CSV exported"
        : "Dashboard CSV exported",
      { rowCount: rows.length },
    );
    messageApi.success("CSV exported.");
  };

  const handleShareEmail = () => {
    // Build an absolute URL under the app base path so the shared link works
    // regardless of where the app is mounted (e.g. /iis-transaction-monitoring-system).
    const basePath = import.meta.env.BASE_URL.replace(/\/$/, '');
    const publicUrl = `${window.location.origin}${basePath}/public-dashboard`;
    const subject = encodeURIComponent("EMBR3 IIS Monitoring Dashboard");
    const body = encodeURIComponent(
      `Please review the public IIS monitoring dashboard: ${publicUrl}`,
    );
    logDashboardAction(
      "share_email",
      publicMode
        ? "Public dashboard email share opened"
        : "Dashboard email share opened",
      { targetUrl: publicUrl },
    );
    window.location.href = `mailto:?subject=${subject}&body=${body}`;
  };

  const openDashboardTour = useCallback(() => {
    logDashboardAction(
      "tour_start",
      publicMode ? "Public dashboard tour started" : "Dashboard tour started",
    );
    setTourOpen(true);
  }, [logDashboardAction, publicMode]);

  useEffect(() => {
    if (!publicMode || loading) return;
    try {
      const key = "embr3.dashboard.public.tourSeen";
      if (secureStorage.getItemSync(key)) return;
      secureStorage.setItemSync(key, "1");
      window.setTimeout(() => openDashboardTour(), 350);
    } catch {
      window.setTimeout(() => setTourOpen(true), 350);
    }
  }, [loading, openDashboardTour, publicMode]);

  const tourSteps = [
    {
      title: "Dashboard Snapshot",
      description:
        "The latest public IIS monitoring totals and update date are shown here.",
      target: () => document.querySelector('[data-dashboard-tour="header"]'),
    },
    {
      title: "Filters",
      description:
        "Narrow the public dashboard by division, section, or pending level.",
      target: () => document.querySelector('[data-dashboard-tour="filters"]'),
    },
    {
      title: "KPI Cards",
      description:
        "Open each card to inspect the summarized section details behind the number.",
      target: () => document.querySelector('[data-dashboard-tour="kpis"]'),
    },
    {
      title: "Charts",
      description:
        "Use the chart expand buttons to view larger tables and trend details.",
      target: () => document.querySelector('[data-dashboard-tour="charts"]'),
    },
    {
      title: "Share and Export",
      description:
        "Share the public link by email or export the current dashboard dataset as CSV.",
      target: () => document.querySelector('[data-dashboard-tour="actions"]'),
    },
  ].filter(Boolean);

  const dashboardHealthItems = useMemo(() => {
    const items = [];
    if (error) {
      items.push({
        key: "load-error",
        type: "error",
        title: "Dashboard data refresh failed",
        detail: error,
      });
    }

    const history = analytics.grandAverageHistory || [];
    for (let index = 0; index < Math.min(history.length - 1, 8); index += 1) {
      const current = history[index];
      const previous = history[index + 1];
      const currentTotal = toNumber(current?.totalPending);
      const previousTotal = toNumber(previous?.totalPending);
      if (!currentTotal || !previousTotal) continue;
      const delta = currentTotal - previousTotal;
      const ratio = currentTotal / Math.max(previousTotal, 1);
      const isSpike = ratio >= 1.8 && Math.abs(delta) >= 1000;
      const isDrop = ratio <= 0.45 && Math.abs(delta) >= 1000;
      if (!isSpike && !isDrop) continue;
      items.push({
        key: `snapshot-${current.key || current.date}`,
        type: "warning",
        title: isSpike ? "Snapshot spike detected" : "Snapshot drop detected",
        detail: `${formatDate(current.date)} changed by ${delta > 0 ? "+" : ""}${formatNumber(delta)} pending IIS compared with ${formatDate(previous.date)}.`,
      });
      break;
    }

    return items;
  }, [analytics.grandAverageHistory, error]);

  if (startupLoading) {
    return (
      <>
        {contextHolder}
        <DashboardSkeleton
          progress={loadProgress}
          publicMode={publicMode}
          error={error}
          onRetry={() => loadDashboard({ forceRefresh: true })}
          onLogout={logout}
        />
      </>
    );
  }

  return (
    <>
      {contextHolder}
      <div className="dashboard-onepage">
        <motion.div
          data-dashboard-tour="header"
          className="dashboard-title-card"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35 }}
        >
          <div>
            <Text className="dashboard-title-eyebrow">
              EMBR3 IIS Monitoring System
            </Text>
            <h1>IIS Transaction Monitoring Dashboard</h1>
            <Text type="secondary">
              As of {formatDate(analytics.latestCountDate)}
            </Text>
          </div>
          <div className="dashboard-filter-card" data-dashboard-tour="filters">
            <Space size={6}>
              <FilterOutlined />
              <Text strong>Filters</Text>
            </Space>
            <AvgDaysInline
              value={analytics.grandAverageDays}
              count={analytics.grandAverageCount}
              loading={loading}
              onClick={() => setAvgDaysModalOpen(true)}
            />
            <Select
              size="small"
              value={filters.division}
              onChange={(value) => setFilter("division", value)}
              options={[
                { value: "all", label: "All Divisions" },
                ...DIVISIONS.map((division) => ({
                  value: division.code,
                  label: division.label,
                })),
              ]}
            />
            <Select
              size="small"
              value={filters.section}
              onChange={(value) => setFilter("section", value)}
              options={[
                { value: "all", label: "All Sections" },
                ...buildGroupedSectionOptions(
                  analytics.filterOptions?.sections || [],
                ),
              ]}
            />
            <Select
              size="small"
              value={filters.risk}
              onChange={(value) => setFilter("risk", value)}
              options={RISK_OPTIONS}
            />
          </div>
          <Space
            size={6}
            wrap
            className="dashboard-header-action-bar"
            data-dashboard-tour="actions"
          >
            <Tooltip title="Share public dashboard link via email">
              <Button icon={<MailOutlined />} onClick={handleShareEmail} />
            </Tooltip>
            <Tooltip title="Export dashboard data as CSV">
              <Button icon={<DownloadOutlined />} onClick={handleExportCsv} />
            </Tooltip>
            <Button
              icon={<ReloadOutlined />}
              loading={loading}
              onClick={() => loadDashboard({ forceRefresh: true })}
            />
          </Space>
        </motion.div>

        {dashboardHealthItems.length > 0 && (
          <Card
            size="small"
            className="dashboard-health-card"
            title={
              <Space size={6}>
                <WarningOutlined />
                <span>Dashboard Data Watch</span>
              </Space>
            }
          >
            <div className="dashboard-health-list">
              {dashboardHealthItems.map((item) => (
                <Alert
                  key={item.key}
                  type={item.type}
                  showIcon
                  message={item.title}
                  description={item.detail}
                />
              ))}
            </div>
          </Card>
        )}

        <div
          className="dashboard-tile-grid dashboard-tile-grid-compact"
          data-dashboard-tour="kpis"
        >
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
          >
            <Card
              hoverable
              className="metric-card dashboard-kpi-card total-kpi"
              onClick={() =>
                setDetail({
                  type: "transactions",
                  title: "Total IIS Transactions",
                  subtitle: `As of ${formatDate(analytics.latestCountDate)}`,
                  color: "#1677ff",
                  icon: <DatabaseOutlined />,
                  rows: analytics.transactionSections,
                  divisions: analytics.transactionDivisions,
                  summary: {
                    current: analytics.generalTotalCurrent,
                    previous: analytics.generalTotalPrevious,
                    previousLabel: analytics.generalTotalPreviousDate
                      ? `Previous Upload (${formatDate(analytics.generalTotalPreviousDate)})`
                      : "Previous Total",
                  },
                })
              }
            >
              <div className="metric-card-header">
                <span className="metric-icon">
                  <DatabaseOutlined />
                </span>
                <ChangeTag
                  current={analytics.generalTotalCurrent}
                  previous={analytics.generalTotalPrevious}
                />
              </div>
              {loading && !analytics.generalTotalCurrent ? (
                <Skeleton active paragraph={false} />
              ) : (
                <Statistic
                  title="Total IIS Transactions"
                  value={analytics.generalTotalCurrent}
                />
              )}
              <Text type="secondary">
                {analytics.generalTotalPreviousDate
                  ? `Previous upload (${formatDate(analytics.generalTotalPreviousDate)}): ${formatNumber(analytics.generalTotalPrevious)}`
                  : `Previous total: ${formatNumber(analytics.generalTotalPrevious)}`}
              </Text>
            </Card>
          </motion.div>

          {analytics.divisionTiles.map((tile, index) => (
            <motion.div
              key={tile.code}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: (index + 1) * 0.04 }}
            >
              <Card
                hoverable
                className="metric-card dashboard-kpi-card division-kpi-card"
                style={{ "--tile-color": tile.color }}
                onClick={() =>
                  setDetail({
                    type: "division",
                    title: `${tile.label} Pending IIS`,
                    subtitle: `As of ${formatDate(analytics.latestCountDate)}`,
                    color: tile.color,
                    icon: tile.icon,
                    rows: tile.rows,
                    summary: {
                      current: tile.current,
                      previous: tile.previous,
                      previousLabel: "Previous Count",
                    },
                  })
                }
              >
                <div className="metric-card-header">
                  <div className="division-tile-heading">
                    <span className="metric-icon division-metric-icon">
                      {tile.icon}
                    </span>
                    <Text strong>{tile.code}</Text>
                  </div>
                  <ChangeTag current={tile.current} previous={tile.previous} />
                </div>
                {loading && !tile.current ? (
                  <Skeleton active paragraph={false} />
                ) : (
                  <Statistic title="Current Pending IIS" value={tile.current} />
                )}
                <Text type="secondary">
                  Previous count: {formatNumber(tile.previous)}
                </Text>
              </Card>
            </motion.div>
          ))}
        </div>

        {revealStage < 1 ? (
          <Card className="dashboard-card" style={{ marginBottom: 16 }}>
            <Text type="secondary" className="dashboard-skeleton-label">
              <BarChartOutlined /> Loading charts &amp; trends…
            </Text>
            <Skeleton active paragraph={{ rows: 8 }} />
          </Card>
        ) : (
        <div className="dashboard-analysis-grid" data-dashboard-tour="charts">
          <Card
            className="dashboard-card dashboard-chart-card compact-chart-card dashboard-latest-section-card"
            title={
              <Space>
                <BarChartOutlined /> Latest IIS Transactions per Section
              </Space>
            }
            extra={
              <Space size={4}>
                <Text type="secondary" style={{ fontSize: 11 }}>
                  {formatDate(analytics.latestTransactionSectionTime)}
                </Text>
                <Tooltip title="View full details">
                  <Button
                    size="small"
                    type="text"
                    icon={<ExpandAltOutlined />}
                    onClick={() => setChartModal("sectionCount")}
                  />
                </Tooltip>
              </Space>
            }
          >
            {loading && !analytics.transactionSections.length ? (
              <Skeleton active paragraph={{ rows: 6 }} />
            ) : (
              <SectionCountChart data={analytics.transactionSections} />
            )}
          </Card>
          <Card
            className="dashboard-card dashboard-chart-card compact-chart-card dashboard-average-card"
            title={
              <Space>
                <FieldTimeOutlined /> Average Days by Section
              </Space>
            }
            extra={
              <Tooltip title="View full details">
                <Button
                  size="small"
                  type="text"
                  icon={<ExpandAltOutlined />}
                  onClick={() => setChartModal("avgDays")}
                />
              </Tooltip>
            }
          >
            {loading && !analytics.averageDays.length ? (
              <Skeleton active paragraph={{ rows: 6 }} />
            ) : (
              <AvgDaysChart data={analytics.averageDays} />
            )}
          </Card>
          <Card
            className="dashboard-card dashboard-chart-card compact-chart-card dashboard-document-type-card"
            title={
              <Space>
                <FileTextOutlined /> IIS Transactions per Document Type
              </Space>
            }
            extra={
              <Tooltip title="View full details">
                <Button
                  size="small"
                  type="text"
                  icon={<ExpandAltOutlined />}
                  onClick={() => setChartModal("documentTypes")}
                />
              </Tooltip>
            }
          >
            {loading && !analytics.transactionTypes.length ? (
              <Skeleton active paragraph={{ rows: 6 }} />
            ) : (
              <DocumentTypeChart data={analytics.transactionTypes} />
            )}
          </Card>
          <Card
            className="dashboard-card compact-chart-card dashboard-trends-card"
            title={
              <Space>
                <LineChartOutlined /> Monthly IIS Transactions Trend
              </Space>
            }
            extra={
              <Space size={4}>
                {analytics.latestTime ? (
                  <Text type="secondary" style={{ fontSize: 11 }}>
                    As of {formatDate(analytics.latestTime)}
                  </Text>
                ) : null}
                <Tooltip title="View full details">
                  <Button
                    size="small"
                    type="text"
                    icon={<ExpandAltOutlined />}
                    onClick={() => setChartModal("monthlyTrend")}
                  />
                </Tooltip>
              </Space>
            }
          >
            {loading && !analytics.trend.some((point) => point.count) ? (
              <Skeleton active paragraph={{ rows: 3 }} />
            ) : (
              <TrendLineChart data={analytics.trend} />
            )}
          </Card>
          <Card
            className="dashboard-card compact-chart-card dashboard-section-trend-card"
            title={
              <Space>
                <LineChartOutlined /> IIS Transaction Trends by Section
              </Space>
            }
            extra={
              <Space size={4}>
                {analytics.latestTime ? (
                  <Text type="secondary" style={{ fontSize: 11 }}>
                    As of {formatDate(analytics.latestTime)}
                  </Text>
                ) : null}
                <Tooltip title="View full details">
                  <Button
                    size="small"
                    type="text"
                    icon={<ExpandAltOutlined />}
                    onClick={() => setChartModal("sectionTrend")}
                  />
                </Tooltip>
              </Space>
            }
          >
            {loading && !analytics.monthlySectionTrend.series?.length ? (
              <Skeleton active paragraph={{ rows: 4 }} />
            ) : (
              <MonthlySectionTrendChart
                data={analytics.monthlySectionTrend}
                defaultSection={dashboardSettings.defaultTrendSection}
                sectionTotals={analytics.transactionSections}
              />
            )}
          </Card>
          <Card
            className="dashboard-card compact-chart-card dashboard-top-personnel-card"
            title={
              <Space>
                <TeamOutlined /> Top Pending Personnel
              </Space>
            }
            extra={
              <Space size={6}>
                {publicMode ? (
                  <Tag color="blue" style={{ margin: 0 }}>
                    Public Summary
                  </Tag>
                ) : (
                  <Button
                    size="small"
                    type="link"
                    style={{ fontSize: 11, padding: 0 }}
                    onClick={() => navigate("/iis-monitoring")}
                  >
                    See More →
                  </Button>
                )}
                <Tooltip title="View all pending personnel">
                  <Button
                    aria-label="View all pending personnel"
                    disabled={
                      !analytics.monitoringDetails.some(
                        (row) => row.current > 0,
                      )
                    }
                    icon={<EyeOutlined />}
                    onClick={() => setPendingPersonnelOpen(true)}
                    size="small"
                    type="text"
                  />
                </Tooltip>
              </Space>
            }
          >
            {loading && !analytics.monitoringDetails.length ? (
              <Skeleton active paragraph={{ rows: 5 }} />
            ) : (
              <PendingPersonnelTable
                data={analytics.monitoringDetails}
                loading={loading}
              />
            )}
          </Card>
        </div>
        )}

        {revealStage < 2 ? (
          <Card className="dashboard-card">
            <Text type="secondary" className="dashboard-skeleton-label">
              <SafetyCertificateOutlined /> Loading distribution &amp; insights…
            </Text>
            <Skeleton active paragraph={{ rows: 4 }} />
          </Card>
        ) : (
        <div className="dashboard-bottom-row">
          <Card
            className="dashboard-card compact-chart-card dashboard-risk-card"
            title={
              <Space>
                <SafetyCertificateOutlined /> Pending Risk Distribution
              </Space>
            }
            extra={<Text type="secondary">{riskLabel(filters.risk)}</Text>}
          >
            {loading && !analytics.monitoringDetails.length ? (
              <Skeleton active paragraph={{ rows: 3 }} />
            ) : (
              <RiskDistributionChart data={analytics.monitoringDetails} />
            )}
          </Card>
          <Card
            className="dashboard-card dashboard-marquee-card compact-chart-card"
            title={
              <Space>
                <RiseOutlined /> IIS Transaction Count per Section
              </Space>
            }
          >
            {loading && !analytics.transactionSections.length ? (
              <Skeleton active paragraph={{ rows: 2 }} />
            ) : analytics.transactionSections.length ? (
              <div
                className="section-marquee"
                aria-label="IIS transaction count per section"
              >
                <div className="section-marquee-track">
                  {[
                    ...analytics.transactionSections,
                    ...analytics.transactionSections,
                  ].map((item, index) => (
                    <span
                      className="section-marquee-item"
                      key={`${item.section}-${index}`}
                    >
                      <strong>{item.section}</strong>
                      <em>{formatNumber(item.count)}</em>
                    </span>
                  ))}
                </div>
              </div>
            ) : (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description="No section counts yet"
              />
            )}
          </Card>
        </div>
        )}
      </div>

      <PendingPersonnelModal
        data={analytics.monitoringDetails}
        open={pendingPersonnelOpen}
        onClose={() => setPendingPersonnelOpen(false)}
      />

      <Modal
        title={null}
        open={avgDaysModalOpen}
        onCancel={() => setAvgDaysModalOpen(false)}
        footer={
          <Button onClick={() => setAvgDaysModalOpen(false)}>Close</Button>
        }
        width="min(1000px, 95vw)"
        className="dashboard-detail-modal avg-days-history-modal"
      >
        <div
          className="dashboard-detail-hero"
          style={{ "--detail-color": "#7c3aed" }}
        >
          <span className="dashboard-detail-icon">
            <FieldTimeOutlined />
          </span>
          <div>
            <Text className="dashboard-title-eyebrow">
              Grand Average Details
            </Text>
            <h2>Grand Avg. Days Acted Upon</h2>
            <Text type="secondary">
              {formatNumber(analytics.grandAverageCount)} personnel included
            </Text>
          </div>
        </div>
        <div className="dashboard-detail-stats">
          <div>
            <Text type="secondary">Current Avg.</Text>
            <strong>{analytics.grandAverageDays.toFixed(1)}d</strong>
            <Tag color={getAverageStatus(analytics.grandAverageDays).color}>
              {getAverageStatus(analytics.grandAverageDays).label}
            </Tag>
          </div>
          <div>
            <Text type="secondary">Previous Avg.</Text>
            <strong>
              {toNumber(analytics.previousGrandSnapshot?.averageDays).toFixed(
                1,
              )}
              d
            </strong>
            <Tag
              color={
                analytics.previousGrandSnapshot?.averageStatus?.color ||
                "default"
              }
            >
              {analytics.previousGrandSnapshot?.averageStatus?.label ||
                "No Data"}
            </Tag>
          </div>
          <div>
            <Text type="secondary">Latest Pending</Text>
            <strong>
              {formatNumber(analytics.currentGrandSnapshot?.totalPending || 0)}
            </strong>
          </div>
          <div>
            <Text type="secondary">Previous Pending</Text>
            <strong>
              {formatNumber(analytics.previousGrandSnapshot?.totalPending || 0)}
            </strong>
          </div>
        </div>
        <div className="dashboard-detail-section-only">
          <Table
            size="small"
            dataSource={analytics.grandAverageHistory}
            rowKey="key"
            columns={[
              {
                title: "Snapshot",
                dataIndex: "date",
                key: "date",
                defaultSortOrder: "descend",
                sorter: (a, b) => new Date(a.date) - new Date(b.date),
                render: (value) => formatDate(value),
              },
              {
                title: "Total Pending",
                dataIndex: "totalPending",
                key: "totalPending",
                align: "right",
                sorter: (a, b) =>
                  toNumber(a.totalPending) - toNumber(b.totalPending),
                render: formatNumber,
              },
              {
                title: "Avg. Days",
                dataIndex: "averageDays",
                key: "averageDays",
                align: "right",
                sorter: (a, b) =>
                  toNumber(a.averageDays) - toNumber(b.averageDays),
                render: (value, row) => (
                  <Space size={6}>
                    <span>{toNumber(value).toFixed(1)}d</span>
                    <Tag color={row.averageStatus?.color || "default"}>
                      {row.averageStatus?.label || "No Data"}
                    </Tag>
                  </Space>
                ),
              },
              {
                title: "Personnel With Pending",
                dataIndex: "personnel",
                key: "personnel",
                align: "right",
                sorter: (a, b) => toNumber(a.personnel) - toNumber(b.personnel),
                render: formatNumber,
              },
            ]}
            pagination={{
              pageSize: 8,
              showSizeChanger: true,
              pageSizeOptions: ["8", "15", "30", "50"],
            }}
            scroll={{ x: 720 }}
          />
        </div>
      </Modal>

      <Modal
        title={null}
        open={Boolean(detail)}
        onCancel={() => setDetail(null)}
        footer={<Button onClick={() => setDetail(null)}>Close</Button>}
        width="min(900px, 95vw)"
        className="dashboard-detail-modal"
      >
        {detail && (
          <>
            <div
              className="dashboard-detail-hero"
              style={{ "--detail-color": detail.color }}
            >
              <span className="dashboard-detail-icon">{detail.icon}</span>
              <div>
                <Text className="dashboard-title-eyebrow">Summary Details</Text>
                <h2>{detail.title}</h2>
                <Text type="secondary">{detail.subtitle}</Text>
              </div>
            </div>
            {/* <div className="dashboard-detail-stats">
              <div>
                <Text type="secondary">Current</Text>
                <strong>{formatNumber(detail.summary?.current)}</strong>
              </div>
              <div>
                <Text type="secondary">
                  {detail.summary?.previousLabel || "Previous"}
                </Text>
                <strong>{formatNumber(detail.summary?.previous)}</strong>
              </div>
              <div>
                <Text type="secondary">Records</Text>
                <strong>{formatNumber(detail.rows?.length || 0)}</strong>
              </div>
            </div> */}
            <div className="dashboard-detail-section-only">
              <Card size="small" title="Section Analytics" style={{ marginTop: 12 }}>
                {detailSectionSummary.length ? (
                  <div className="detail-section-list detail-section-list-colored">
                    {detailSectionSummary.slice(0, 6).map((item, index) => (
                      <div
                        key={item.section}
                        style={{
                          "--section-color":
                            SECTION_COLORS[index % SECTION_COLORS.length],
                        }}
                      >
                        <span className="detail-section-dot" />
                        <Text strong className="detail-section-name">
                          {item.section}
                        </Text>
                        <Space size={8} wrap>
                          {detail.type === "transactions" ? (
                            <Tag
                              color="blue"
                              className="detail-section-metric-tag"
                            >
                              Transactions {formatNumber(item.current)}
                            </Tag>
                          ) : (
                            <>
                              <Tag
                                color="blue"
                                className="detail-section-metric-tag"
                              >
                                Current {formatNumber(item.current)}
                              </Tag>
                              <Tag
                                color="gold"
                                className="detail-section-metric-tag"
                              >
                                Previous {formatNumber(item.previous)}
                              </Tag>
                              {item.people > 0 && (
                                <Tag
                                  color="purple"
                                  className="detail-section-metric-tag"
                                >
                                  Avg {item.averageDays.toFixed(1)}d
                                </Tag>
                              )}
                            </>
                          )}
                        </Space>
                      </div>
                    ))}
                  </div>
                ) : (
                  <Empty
                    image={Empty.PRESENTED_IMAGE_SIMPLE}
                    description="No section detail"
                  />
                )}
              </Card>

              {/* Per-division breakdown, on the same upload-date basis as the
                  headline total, so both lists sum to the same figure. */}
              {detail.type === "transactions" && detail.divisions?.length > 0 && (
                <Card size="small" title="Division Analytics" style={{ marginTop: 12 }}>
                  <div className="detail-section-list detail-section-list-colored">
                    {detail.divisions.map((item, index) => (
                      <div
                        key={item.key || item.division}
                        style={{
                          "--section-color":
                            SECTION_COLORS[index % SECTION_COLORS.length],
                        }}
                      >
                        <span className="detail-section-dot" />
                        <Text strong className="detail-section-name">
                          {item.division}
                        </Text>
                        <Space size={8} wrap>
                          <Tag color="blue" className="detail-section-metric-tag">
                            Transactions {formatNumber(item.count)}
                          </Tag>
                          {analytics.sectionDeltaAvailable &&
                            toNumber(item.difference) !== 0 && (
                              <Tag
                                color={
                                  toNumber(item.difference) > 0 ? "red" : "green"
                                }
                                className="detail-section-metric-tag"
                              >
                                {toNumber(item.difference) > 0 ? "+" : ""}
                                {formatNumber(toNumber(item.difference))}
                              </Tag>
                            )}
                        </Space>
                      </div>
                    ))}
                  </div>
                </Card>
              )}
            </div>
            <Table
              size="small"
              rowKey={(row) => row.key || row.employeeName || row.section}
              dataSource={detail.rows || []}
              columns={detailColumns}
              pagination={{
                pageSize: 8,
                showSizeChanger: true,
                pageSizeOptions: ["8", "15", "30", "50"],
                showTotal: (total, range) =>
                  `${range[0]}-${range[1]} of ${total}`,
              }}
              scroll={{ x: 760 }}
              className="dashboard-detail-table"
            />
          </>
        )}
      </Modal>

      {/* ── Chart Detail Modal ──────────────────────────────────── */}
      <Modal
        title={null}
        open={Boolean(chartModal)}
        onCancel={() => setChartModal(null)}
        footer={<Button onClick={() => setChartModal(null)}>Close</Button>}
        width="min(1100px, 95vw)"
        className="chart-detail-modal"
        destroyOnHidden
      >
        {chartModal === "sectionCount" && (
          <div>
            <div className="chart-modal-header">
              <Space>
                <BarChartOutlined />
                <strong>Latest IIS Transactions per Section</strong>
              </Space>
              <Text type="secondary" style={{ fontSize: 11 }}>
                Latest upload:{" "}
                {formatDate(analytics.latestTransactionSectionTime)}
              </Text>
            </div>
            <SectionCountChart data={analytics.transactionSections} />
            <Table
              size="small"
              dataSource={analytics.transactionSections}
              rowKey={(row) => row.key || row.section}
              columns={[
                {
                  title: "Section / Unit",
                  dataIndex: "section",
                  key: "section",
                  sorter: (a, b) => a.section.localeCompare(b.section),
                },
                {
                  title: "Transactions",
                  dataIndex: "count",
                  key: "count",
                  align: "right",
                  defaultSortOrder: "descend",
                  sorter: (a, b) => a.count - b.count,
                  render: formatNumber,
                },
                {
                  title: "Latest Activity",
                  dataIndex: "latest",
                  key: "latest",
                  render: (v) => formatDate(v) || "—",
                },
              ]}
              pagination={{
                pageSize: 15,
                showSizeChanger: true,
                pageSizeOptions: ["15", "30", "50", "100"],
                showTotal: (total, range) =>
                  `${range[0]}-${range[1]} of ${total}`,
              }}
              style={{ marginTop: 14 }}
            />
          </div>
        )}

        {chartModal === "avgDays" && (
          <div>
            <div className="chart-modal-header">
              <Space>
                <FieldTimeOutlined />
                <strong>Average Days by Section</strong>
              </Space>
            </div>
            <AvgDaysChart data={analytics.averageDays} />
            <Table
              size="small"
              dataSource={analytics.averageDays}
              rowKey="section"
              columns={[
                {
                  title: "Section / Unit",
                  dataIndex: "section",
                  key: "section",
                  sorter: (a, b) => a.section.localeCompare(b.section),
                },
                {
                  title: "Avg Days",
                  key: "average",
                  align: "right",
                  defaultSortOrder: "descend",
                  sorter: (a, b) => a.average - b.average,
                  render: (_, row) => `${row.average.toFixed(2)}d`,
                },
                {
                  title: "Personnel",
                  dataIndex: "accounts",
                  key: "accounts",
                  align: "right",
                  render: formatNumber,
                },
                {
                  // The weight behind the average. It replaces the old "Total
                  // Days Accumulated" (a sum of per-employee averages), which
                  // was only meaningful while the average was unweighted and
                  // explained nothing about how it was reached.
                  title: "Pending Transactions",
                  dataIndex: "pending",
                  key: "pending",
                  align: "right",
                  sorter: (a, b) => toNumber(a.pending) - toNumber(b.pending),
                  render: formatNumber,
                },
              ]}
              pagination={{
                pageSize: 15,
                showSizeChanger: true,
                pageSizeOptions: ["15", "30", "50", "100"],
                showTotal: (total, range) =>
                  `${range[0]}-${range[1]} of ${total}`,
              }}
              style={{ marginTop: 14 }}
            />
          </div>
        )}

        {chartModal === "documentTypes" && (
          <div>
            <div className="chart-modal-header">
              <Space>
                <FileTextOutlined />
                <strong>IIS Transactions per Document Type</strong>
              </Space>
              {analytics.latestTransactionSectionTime ? (
                <Text type="secondary" style={{ fontSize: 11 }}>
                  As of {formatDate(analytics.latestTransactionSectionTime)}
                </Text>
              ) : null}
            </div>
            <div className="document-type-modal-chart-scroll">
              <DocumentTypeChart data={analytics.transactionTypes} />
            </div>
            <Table
              size="small"
              dataSource={analytics.transactionTypes}
              rowKey={(row) => row.key || row.type}
              columns={[
                {
                  title: "Document Type",
                  dataIndex: "type",
                  key: "type",
                  sorter: (a, b) => a.type.localeCompare(b.type),
                },
                {
                  title: "Transactions",
                  dataIndex: "count",
                  key: "count",
                  align: "right",
                  defaultSortOrder: "descend",
                  sorter: (a, b) => toNumber(a.count) - toNumber(b.count),
                  render: formatNumber,
                },
                {
                  title: "Latest Activity",
                  dataIndex: "latest",
                  key: "latest",
                  render: (value) => formatDate(value),
                },
              ]}
              pagination={{
                pageSize: 15,
                showSizeChanger: true,
                pageSizeOptions: ["15", "30", "50", "100"],
                showTotal: (total, range) =>
                  `${range[0]}-${range[1]} of ${total}`,
              }}
              scroll={{ x: 640 }}
              style={{ marginTop: 14 }}
            />
          </div>
        )}

        {chartModal === "monthlyTrend" && (
          <div>
            <div className="chart-modal-header">
              <Space>
                <LineChartOutlined />
                <strong>Monthly IIS Transactions Trend</strong>
              </Space>
              {analytics.latestTime ? (
                <Text type="secondary" style={{ fontSize: 11 }}>
                  As of {formatDate(analytics.latestTime)}
                </Text>
              ) : null}
            </div>
            <TrendLineChart data={analytics.trend} />
            <Table
              size="small"
              dataSource={analytics.trend}
              rowKey="key"
              columns={[
                { title: "Month", dataIndex: "label", key: "label" },
                {
                  title: "Transactions",
                  dataIndex: "count",
                  key: "count",
                  align: "right",
                  render: formatNumber,
                },
                {
                  title: "Cumulative",
                  dataIndex: "cumulative",
                  key: "cumulative",
                  align: "right",
                  render: formatNumber,
                },
              ]}
              pagination={false}
              style={{ marginTop: 14 }}
            />
          </div>
        )}

        {chartModal === "sectionTrend" && (
          <div>
            <div className="chart-modal-header">
              <Space>
                <LineChartOutlined />
                <strong>IIS Transaction Trends by Section</strong>
              </Space>
              {analytics.latestTime ? (
                <Text type="secondary" style={{ fontSize: 11 }}>
                  As of {formatDate(analytics.latestTime)}
                </Text>
              ) : null}
            </div>
            <div className="section-trend-modal-chart-scroll">
              <MonthlySectionTrendChart
                data={analytics.monthlySectionTrend}
                defaultSection={dashboardSettings.defaultTrendSection}
                sectionTotals={analytics.transactionSections}
              />
            </div>
            <Table
              size="small"
              dataSource={analytics.monthlySectionTrend.points}
              rowKey="key"
              columns={[
                {
                  title: "Date",
                  key: "date",
                  fixed: "left",
                  width: 110,
                  render: (_, row) => row.label || row.shortLabel || row.key,
                },
                ...analytics.monthlySectionTrend.series.map((s) => ({
                  title: s.section,
                  key: s.section,
                  align: "right",
                  render: (_, row) => {
                    const val = toNumber(row.values?.[s.section]);
                    return val > 0 ? (
                      formatNumber(val)
                    ) : (
                      <Text type="secondary">—</Text>
                    );
                  },
                })),
              ]}
              pagination={{
                pageSize: 15,
                showSizeChanger: true,
                pageSizeOptions: ["15", "30", "50", "100"],
                showTotal: (total, range) =>
                  `${range[0]}-${range[1]} of ${total}`,
              }}
              scroll={{ x: "max-content" }}
              style={{ marginTop: 14 }}
            />
          </div>
        )}
      </Modal>

      <Tour
        open={tourOpen}
        onClose={() => setTourOpen(false)}
        steps={tourSteps}
      />
    </>
  );
}
