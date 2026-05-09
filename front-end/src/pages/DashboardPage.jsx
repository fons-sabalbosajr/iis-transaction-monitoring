import {
  ApartmentOutlined,
  ArrowDownOutlined,
  ArrowUpOutlined,
  BarChartOutlined,
  CalculatorOutlined,
  DatabaseOutlined,
  FieldTimeOutlined,
  FilterOutlined,
  LineChartOutlined,
  ReloadOutlined,
  RiseOutlined,
  SafetyCertificateOutlined,
  TeamOutlined,
} from "@ant-design/icons";
import {
  Alert,
  Avatar,
  Badge,
  Button,
  Card,
  Empty,
  Modal,
  Select,
  Skeleton,
  Space,
  Statistic,
  Table,
  Tag,
  Tooltip,
  Typography,
  message,
} from "antd";
import { motion } from "framer-motion";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { dashboardApi, getApiMessage, monitoringApi } from "../services/api.js";
import {
  DASHBOARD_SETTINGS_CHANGED_EVENT,
  loadDashboardSettings,
  saveKnownSections,
} from "../utils/dashboardSettings.js";
import { normalizeName, parseDateTime } from "../utils/iisTransactions.js";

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
    label: "Environmental Management and Enforcement Division",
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
];

const DIVISION_ALIASES = {
  CPD: [
    "cpd",
    "clearanceandpermittingdivision",
    "communityprogramsdivision",
    "communityprogramdivision",
  ],
  EMED: ["emed", "environmentalmanagementandenforcementdivision"],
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
};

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

const EMPTY_TRANSACTION_SUMMARY = {
  totalTransactions: 0,
  previousTotalTransactions: 0,
  latestUploadCount: 0,
  latestTime: 0,
  trend: [],
  transactionSections: [],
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
const divisionCode = (value = "") => {
  const normalized = compact(value);
  return (
    DIVISIONS.find((division) =>
      DIVISION_ALIASES[division.code].some((alias) =>
        normalized.includes(alias),
      ),
    )?.code || "OTHER"
  );
};
const sectionName = (value) => String(value || "").trim() || "Unassigned";
const getPastHistory = (row) =>
  (Array.isArray(row?.pendingHistory) ? row.pendingHistory : [])
    .filter(
      (entry) =>
        entry?.date &&
        entry.count !== null &&
        entry.count !== undefined &&
        new Date(entry.date).getTime() <= Date.now(),
    )
    .sort((left, right) => new Date(left.date) - new Date(right.date));
const latestUploadTime = (rows) =>
  rows.reduce(
    (latest, row) =>
      Math.max(
        latest,
        safeDateTime(row.uploadedAt) ||
          safeDateTime(row.createdAt) ||
          safeDateTime(row.updatedAt),
      ),
    0,
  );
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
        totalDays: 0,
      });
    const item = sectionMap.get(section);
    item.current += toNumber(row.current ?? row.count);
    item.previous += toNumber(row.previous);
    item.people += 1;
    item.totalDays += toNumber(row.averageDays);
  });
  return [...sectionMap.values()]
    .map((item) => ({
      ...item,
      averageDays: item.people ? item.totalDays / item.people : 0,
    }))
    .sort((left, right) => right.current - left.current);
};

const buildWeeklySummaryTrend = (rows = [], filters = {}) => {
  const buckets = new Map();
  rows.forEach((row) => {
    if (filters.division !== "all" && row.divisionCode !== filters.division)
      return;
    if (filters.section !== "all" && row.section !== filters.section) return;

    row.history.forEach((entry) => {
      const time = safeDateTime(entry.date);
      if (!time || time > Date.now()) return;
      const count = toNumber(entry.count);
      const key = new Date(time).toISOString().slice(0, 10);
      if (!buckets.has(key)) {
        buckets.set(key, {
          key,
          label: formatDate(time),
          shortLabel: formatTrendDate(time),
          count: 0,
          time,
        });
      }
      buckets.get(key).count += count;
    });
  });

  return [...buckets.values()]
    .sort((left, right) => left.time - right.time)
    .filter((point) => point.count > 0);
};

const buildMonthlySectionTrend = (months = [], sections = [], filters = {}) => {
  const targetSections =
    filters.section === "all"
      ? sections.map((item) => item.section)
      : [filters.section];

  const series = targetSections.filter(Boolean).map((section, index) => ({
    section,
    color: CHART_COLORS[index % CHART_COLORS.length],
  }));

  const points = months
    .map((month) => ({
      key: month.key,
      label: month.label,
      shortLabel: month.shortLabel,
      values: Object.fromEntries(
        series.map((item) => [
          item.section,
          toNumber(month.sections?.[item.section]),
        ]),
      ),
    }))
    .filter((point) =>
      series.some((item) => toNumber(point.values[item.section]) > 0),
    );

  return { points, series };
};

let _dashboardCache = null;
let _dashboardRequest = null;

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
      {data.slice(0, 6).map((item, index) => (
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
      {data.slice(0, 6).map((item, index) => (
        <motion.div
          className="avg-days-row"
          key={item.section}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: index * 0.025 }}
        >
          <div className="avg-days-label">
            <Text strong>{item.section}</Text>
            <Text type="secondary">
              {item.employees} employee{item.employees === 1 ? "" : "s"}
            </Text>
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

function TopPendingPersonnel({ data }) {
  const rows = data
    .filter((row) => row.current > 0)
    .sort((left, right) => right.current - left.current)
    .slice(0, 6);
  if (!rows.length)
    return (
      <Empty
        image={Empty.PRESENTED_IMAGE_SIMPLE}
        description="No pending personnel for the selected filters"
      />
    );

  // Determine year range: January 1 of the latest history date's year
  const latestMs = rows.reduce(
    (max, row) =>
      Math.max(max, row.latestDate ? new Date(row.latestDate).getTime() : 0),
    0,
  );
  const latestYear = latestMs
    ? new Date(latestMs).getFullYear()
    : new Date().getFullYear();
  const januaryStart = new Date(latestYear, 0, 1).getTime();

  // Collect unique date keys (YYYY-MM-DD) from January to now across all top rows
  const allDateKeys = [
    ...new Set(
      rows.flatMap((row) =>
        row.history
          .filter((entry) => {
            const t = new Date(entry.date).getTime();
            return t >= januaryStart && t <= Date.now();
          })
          .map((entry) => new Date(entry.date).toISOString().slice(0, 10)),
      ),
    ),
  ].sort();

  // Fast lookup: rowKey → dateKey → count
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
      const count = historyMap.get(row.key)?.get(dateKey);
      if (count === undefined || count === null)
        return <Text type="secondary">—</Text>;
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

  return (
    <Table
      className="dashboard-top-personnel-table iis-monitoring-table"
      dataSource={rows}
      pagination={false}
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
        {
          title: "Section",
          dataIndex: "section",
          key: "section",
          fixed: "left",
          width: 110,
        },
        ...dateColumns,
        {
          title: "Avg Days",
          dataIndex: "averageDays",
          key: "averageDays",
          align: "center",
          width: 96,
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
        Avg. time from filing to final action. Lower means faster processing.
      </Text>
      <Text className="general-avg-gauge-count">
        From {formatNumber(count)} IIS account{count === 1 ? "" : "s"}
      </Text>
    </div>
  );
}

function MonthlySectionTrendChart({ data, defaultSection = "all" }) {
  // null means "follow the default setting"; set to a value when user picks manually
  const [override, setOverride] = useState(null);

  // Reset manual override whenever the saved default changes (settings saved mid-session)
  const prevDefaultRef = useRef(defaultSection);
  useEffect(() => {
    if (defaultSection !== prevDefaultRef.current) {
      prevDefaultRef.current = defaultSection;
      setOverride(null);
    }
  }, [defaultSection]);

  // Reactively resolve the active section: prefer manual override, else use the saved default.
  // Falls back to "all" if the target section isn't present in the current data.
  const focusSection = useMemo(() => {
    const candidate = override !== null ? override : defaultSection;
    if (!candidate || candidate === "all") return "all";
    return data.series.some((s) => s.section === candidate) ? candidate : "all";
  }, [override, defaultSection, data.series]);

  const displayedSeries =
    focusSection === "all"
      ? data.series
      : data.series.filter((s) => s.section === focusSection);

  if (!data.points.length || !data.series.length)
    return (
      <Empty
        image={Empty.PRESENTED_IMAGE_SIMPLE}
        description="No monthly section trend yet"
      />
    );

  const width = 720;
  const height = 112;
  const padX = 30;
  const padY = 24;
  const max = Math.max(
    ...data.points.flatMap((point) =>
      displayedSeries.map((item) => toNumber(point.values[item.section])),
    ),
    1,
  );
  const xStep =
    data.points.length > 1 ? (width - padX * 2) / (data.points.length - 1) : 0;

  return (
    <div className="monthly-section-trend">
      <div className="monthly-section-trend-controls">
        <div className="monthly-section-legend">
          {displayedSeries.map((item) => (
            <span key={item.section}>
              <i style={{ background: item.color }} />
              {item.section}
            </span>
          ))}
        </div>
        <Select
          size="small"
          value={focusSection}
          onChange={setOverride}
          style={{ minWidth: 170, flexShrink: 0 }}
          options={[
            { value: "all", label: "All Sections" },
            ...data.series.map((item) => ({
              value: item.section,
              label: item.section,
            })),
          ]}
        />
      </div>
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
        {displayedSeries.map((item, seriesIndex) => {
          const points = data.points.map((point, index) => {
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
                points={points
                  .map((point) => `${point.x},${point.y}`)
                  .join(" ")}
                fill="none"
                stroke={item.color}
                className="monthly-section-line"
                initial={{ pathLength: 0, opacity: 0 }}
                animate={{ pathLength: 1, opacity: 1 }}
                transition={{ duration: 0.75, delay: seriesIndex * 0.08 }}
              />
              {points.map((point) => (
                <g key={`${item.section}-${point.key}`}>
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
        {data.points.map((point, index) => (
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
    </div>
  );
}

function TrendLineChart({ data, scopeLabel }) {
  if (!data.length)
    return (
      <Empty
        image={Empty.PRESENTED_IMAGE_SIMPLE}
        description="No transaction trend yet"
      />
    );
  const width = 720;
  const height = 122;
  const padX = 30;
  const padY = 28;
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
        {points.map((point) => (
          <g key={point.key}>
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
          Weekly summary count
        </span>
        {showCumulative && (
          <span>
            <i className="legend-cumulative" />
            Cumulative total
          </span>
        )}
        <span>
          Scope: <strong>{scopeLabel}</strong>
        </span>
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

export default function DashboardPage() {
  const navigate = useNavigate();
  const [dashboardSettings, setDashboardSettings] = useState(() =>
    loadDashboardSettings(),
  );
  useEffect(() => {
    const handler = (e) =>
      setDashboardSettings(e.detail || loadDashboardSettings());
    window.addEventListener(DASHBOARD_SETTINGS_CHANGED_EVENT, handler);
    return () =>
      window.removeEventListener(DASHBOARD_SETTINGS_CHANGED_EVENT, handler);
  }, []);

  const [messageApi, contextHolder] = message.useMessage();
  const [dashboardData, setDashboardData] = useState(
    () =>
      _dashboardCache || {
        monitoringRows: [],
        transactionSummary: EMPTY_TRANSACTION_SUMMARY,
      },
  );
  const [loading, setLoading] = useState(!_dashboardCache);
  const [error, setError] = useState("");
  const [detail, setDetail] = useState(null);
  const [filters, setFilters] = useState({
    division: "all",
    section: "all",
    risk: "all",
  });

  const setFilter = (key, value) =>
    setFilters((current) => ({ ...current, [key]: value }));

  const loadDashboard = useCallback(
    async ({ forceRefresh = false, silent = false } = {}) => {
      const hasCache = Boolean(_dashboardCache);
      if (!forceRefresh && hasCache) {
        setDashboardData(_dashboardCache);
        setLoading(false);
      } else if (!silent) {
        setLoading(true);
      }

      setError("");
      try {
        if (!_dashboardRequest || forceRefresh) {
          _dashboardRequest = Promise.allSettled([
            monitoringApi.getAll(),
            dashboardApi.getAnalytics(),
          ]).finally(() => {
            _dashboardRequest = null;
          });
        }

        const [monitoringResult, transactionSummaryResult] =
          await _dashboardRequest;
        if (
          monitoringResult.status === "rejected" &&
          transactionSummaryResult.status === "rejected" &&
          !hasCache
        ) {
          throw monitoringResult.reason || transactionSummaryResult.reason;
        }

        const nextData = {
          monitoringRows:
            monitoringResult.status === "fulfilled"
              ? monitoringResult.value.data.data || []
              : _dashboardCache?.monitoringRows || [],
          transactionSummary:
            transactionSummaryResult.status === "fulfilled"
              ? {
                  ...EMPTY_TRANSACTION_SUMMARY,
                  ...(transactionSummaryResult.value.data || {}),
                }
              : _dashboardCache?.transactionSummary ||
                EMPTY_TRANSACTION_SUMMARY,
        };

        _dashboardCache = nextData;
        setDashboardData(nextData);

        if (
          (monitoringResult.status === "rejected" ||
            transactionSummaryResult.status === "rejected") &&
          !silent
        ) {
          messageApi.warning(
            "Showing partial dashboard analytics while one data source is unavailable.",
          );
        }
      } catch (err) {
        const msg = getApiMessage(err, "Failed to load dashboard analytics.");
        if (_dashboardCache) {
          setDashboardData(_dashboardCache);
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
    [messageApi],
  );

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  useEffect(() => {
    const refresh = () => {
      _dashboardCache = null;
      loadDashboard({ forceRefresh: true, silent: true });
    };
    const refreshIfVisible = () => {
      if (!document.hidden) loadDashboard({ forceRefresh: true, silent: true });
    };
    const intervalId = window.setInterval(refreshIfVisible, 30000);
    window.addEventListener("embr3:iis-monitoring-summary-changed", refresh);
    window.addEventListener("embr3:iis-transactions-changed", refresh);
    document.addEventListener("visibilitychange", refreshIfVisible);
    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener(
        "embr3:iis-monitoring-summary-changed",
        refresh,
      );
      window.removeEventListener("embr3:iis-transactions-changed", refresh);
      document.removeEventListener("visibilitychange", refreshIfVisible);
    };
  }, [loadDashboard]);

  const analytics = useMemo(() => {
    const allMonitoringDetails = dashboardData.monitoringRows.map((row) => {
      const history = getPastHistory(row);
      const latest = history[history.length - 1] || null;
      const previous = history[history.length - 2] || null;
      return {
        key: row.summaryKey || row._id || row.employeeName,
        employeeName: row.employeeName || "Unassigned employee",
        division: row.division || "Unassigned",
        divisionCode: divisionCode(row.division),
        section: sectionName(row.section),
        current: toNumber(latest?.count ?? row.latestPendingCount),
        previous: toNumber(previous?.count),
        averageDays: toNumber(row.averageDaysFromLastActed),
        latestDate: latest?.date || row.latestPendingDate,
        history,
      };
    });

    const sectionOptions = [
      ...new Set(
        [
          ...allMonitoringDetails.map((row) => row.section),
          ...(
            (dashboardData.transactionSummary || EMPTY_TRANSACTION_SUMMARY)
              .transactionSections || []
          ).map((row) => row.section),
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
    });

    const avgMap = new Map();
    monitoringDetails.forEach((row) => {
      if (!avgMap.has(row.section))
        avgMap.set(row.section, {
          section: row.section,
          total: 0,
          employees: 0,
        });
      const entry = avgMap.get(row.section);
      entry.total += row.averageDays;
      entry.employees += 1;
    });
    const averageDays = [...avgMap.values()]
      .map((item) => ({
        ...item,
        average: item.employees ? item.total / item.employees : 0,
      }))
      .sort((left, right) => right.average - left.average)
      .slice(0, 12);
    const grandAverageRows = allMonitoringDetails.filter(
      (row) => row.averageDays > 0,
    );
    const grandAverageDays = grandAverageRows.length
      ? grandAverageRows.reduce((sum, row) => sum + row.averageDays, 0) /
        grandAverageRows.length
      : 0;

    const transactionSummary =
      dashboardData.transactionSummary || EMPTY_TRANSACTION_SUMMARY;
    const transactionSections = (transactionSummary.transactionSections || [])
      .filter(
        (row) => filters.section === "all" || row.section === filters.section,
      )
      .sort((left, right) => right.count - left.count);
    const trend = buildWeeklySummaryTrend(allMonitoringDetails, filters);
    const monthlySectionTrend = buildMonthlySectionTrend(
      transactionSummary.trend || [],
      transactionSections,
      filters,
    );
    const trendScopeLabel = [
      filters.division === "all" ? "All divisions" : filters.division,
      filters.section === "all" ? null : filters.section,
    ]
      .filter(Boolean)
      .join(" / ");
    const latestTransactionSectionTime = transactionSections.reduce(
      (latest, row) => Math.max(latest, toNumber(row.latest)),
      0,
    );
    const latestTime = Math.max(
      latestUploadTime(dashboardData.monitoringRows),
      toNumber(transactionSummary.latestTime),
    );
    const latestCountDate = allMonitoringDetails.reduce(
      (latest, row) =>
        Math.max(
          latest,
          row.latestDate ? new Date(row.latestDate).getTime() : 0,
        ),
      0,
    );

    return {
      allMonitoringDetails,
      monitoringDetails,
      divisionTiles,
      averageDays,
      grandAverageDays,
      grandAverageCount: grandAverageRows.length,
      filterOptions: { sections: sectionOptions },
      trend,
      monthlySectionTrend,
      trendScopeLabel,
      transactionSections,
      latestTransactionSectionTime,
      latestTime,
      latestCountDate,
      totalTransactions: transactionSummary.totalTransactions || 0,
      previousTotalTransactions:
        transactionSummary.previousTotalTransactions || 0,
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
          { title: "Section", dataIndex: "section", key: "section" },
          {
            title: "Transactions",
            dataIndex: "count",
            key: "count",
            align: "right",
            render: formatNumber,
          },
          {
            title: "Latest Activity",
            dataIndex: "latest",
            key: "latest",
            render: (value) => formatDate(value),
          },
        ]
      : [
          {
            title: "Personnel",
            dataIndex: "employeeName",
            key: "employeeName",
          },
          { title: "Section", dataIndex: "section", key: "section" },
          {
            title: "Current",
            dataIndex: "current",
            key: "current",
            align: "right",
            render: formatNumber,
          },
          {
            title: "Previous",
            dataIndex: "previous",
            key: "previous",
            align: "right",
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

  return (
    <>
      {contextHolder}
      <div className="dashboard-onepage">
        <motion.div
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
          <div className="dashboard-filter-card">
            <Space size={6}>
              <FilterOutlined />
              <Text strong>Filters</Text>
            </Space>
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
                ...(analytics.filterOptions?.sections || []).map((section) => ({
                  value: section,
                  label: section,
                })),
              ]}
            />
            <Select
              size="small"
              value={filters.risk}
              onChange={(value) => setFilter("risk", value)}
              options={RISK_OPTIONS}
            />
          </div>
          <Button
            icon={<ReloadOutlined />}
            loading={loading}
            onClick={() => loadDashboard({ forceRefresh: true })}
          >
            Refresh
          </Button>
        </motion.div>

        {error && (
          <Alert
            type="error"
            showIcon
            message={error}
            style={{ marginBottom: 12 }}
          />
        )}

        <div className="dashboard-tile-grid dashboard-tile-grid-compact">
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
                  summary: {
                    current: analytics.totalTransactions,
                    previous: analytics.previousTotalTransactions,
                    previousLabel: "Previous Total",
                  },
                })
              }
            >
              <div className="metric-card-header">
                <span className="metric-icon">
                  <DatabaseOutlined />
                </span>
                <ChangeTag
                  current={analytics.totalTransactions}
                  previous={analytics.previousTotalTransactions}
                />
              </div>
              {loading && !analytics.totalTransactions ? (
                <Skeleton active paragraph={false} />
              ) : (
                <Statistic
                  title="Total IIS Transactions"
                  value={analytics.totalTransactions}
                />
              )}
              <Text type="secondary">
                Previous total:{" "}
                {formatNumber(analytics.previousTotalTransactions)}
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
                    <Text strong>{tile.label}</Text>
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
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.24 }}
          >
            <Card
              hoverable
              className="metric-card dashboard-kpi-card general-avg-tile"
            >
              <GeneralAvgDaysGauge
                value={analytics.grandAverageDays}
                count={analytics.grandAverageCount}
              />
            </Card>
          </motion.div>
        </div>

        <div className="dashboard-analysis-grid">
          <Card
            className="dashboard-card dashboard-chart-card compact-chart-card dashboard-latest-section-card"
            title={
              <Space>
                <BarChartOutlined /> Latest IIS Transactions per Section
              </Space>
            }
            extra={
              <Text type="secondary">
                Latest: {formatDate(analytics.latestTransactionSectionTime)}
              </Text>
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
          >
            {loading && !analytics.averageDays.length ? (
              <Skeleton active paragraph={{ rows: 6 }} />
            ) : (
              <AvgDaysChart data={analytics.averageDays} />
            )}
          </Card>
          <Card
            className="dashboard-card compact-chart-card dashboard-trends-card"
            title={
              <Space>
                <LineChartOutlined /> Weekly IIS Transactions Trend
              </Space>
            }
            extra={<Text type="secondary">{analytics.trendScopeLabel}</Text>}
          >
            {loading && !analytics.trend.some((point) => point.count) ? (
              <Skeleton active paragraph={{ rows: 3 }} />
            ) : (
              <TrendLineChart
                data={analytics.trend}
                scopeLabel={analytics.trendScopeLabel}
              />
            )}
          </Card>
          <Card
            className="dashboard-card compact-chart-card dashboard-section-trend-card"
            title={
              <Space>
                <LineChartOutlined /> Monthly Trends by Section
              </Space>
            }
          >
            <MonthlySectionTrendChart
              data={analytics.monthlySectionTrend}
              defaultSection={dashboardSettings.defaultTrendSection}
            />
          </Card>
          <Card
            className="dashboard-card compact-chart-card dashboard-top-personnel-card"
            title={
              <Space>
                <TeamOutlined /> Top Pending Personnel
              </Space>
            }
            extra={
              <Button
                size="small"
                type="link"
                style={{ fontSize: 11, padding: 0 }}
                onClick={() => navigate("/iis-monitoring")}
              >
                See More →
              </Button>
            }
          >
            <TopPendingPersonnel data={analytics.monitoringDetails} />
          </Card>
        </div>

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
            <RiskDistributionChart data={analytics.monitoringDetails} />
          </Card>
          <Card
            className="dashboard-card dashboard-marquee-card compact-chart-card"
            title={
              <Space>
                <RiseOutlined /> IIS Transaction Count per Section
              </Space>
            }
          >
            {analytics.transactionSections.length ? (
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
      </div>

      <Modal
        title={null}
        open={Boolean(detail)}
        onCancel={() => setDetail(null)}
        footer={<Button onClick={() => setDetail(null)}>Close</Button>}
        width={900}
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
            <div className="dashboard-detail-stats">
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
            </div>
            <div className="dashboard-detail-section-only">
              <Card size="small" title="Section Analytics">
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
            </div>
            <Table
              size="small"
              rowKey={(row) => row.key || row.employeeName || row.section}
              dataSource={detail.rows || []}
              columns={detailColumns}
              pagination={{ pageSize: 8, showSizeChanger: true }}
              scroll={{ x: 760 }}
              className="dashboard-detail-table"
            />
          </>
        )}
      </Modal>
    </>
  );
}
