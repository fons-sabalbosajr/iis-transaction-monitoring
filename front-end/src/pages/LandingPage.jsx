import {
  AlertOutlined,
  ApartmentOutlined,
  ArrowRightOutlined,
  ArrowUpOutlined,
  BarChartOutlined,
  BugOutlined,
  BulbFilled,
  BulbOutlined,
  CheckCircleFilled,
  ClockCircleOutlined,
  DashboardOutlined,
  DatabaseOutlined,
  EnvironmentOutlined,
  EyeOutlined,
  FieldTimeOutlined,
  FundProjectionScreenOutlined,
  GlobalOutlined,
  IdcardOutlined,
  InfoCircleOutlined,
  LockOutlined,
  LoginOutlined,
  MenuOutlined,
  MessageOutlined,
  NodeIndexOutlined,
  PartitionOutlined,
  PhoneOutlined,
  PieChartOutlined,
  RiseOutlined,
  SafetyCertificateOutlined,
  SwapOutlined,
  TeamOutlined
} from '@ant-design/icons';
import {
  Button,
  Card,
  Col,
  ConfigProvider,
  Drawer,
  FloatButton,
  Grid,
  Layout,
  Progress,
  Row,
  Space,
  Switch,
  Tag,
  Tooltip,
  Typography,
  theme as antTheme
} from 'antd';
import { motion } from 'framer-motion';
import { useCallback, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import bgEmb from '../assets/bgemb.webp';
import emblogo from '../assets/emblogo.svg';
import VeraFlameIcon from '../components/vera/VeraFlameIcon.jsx';
import { secureStorage } from '../utils/secureStorage.js';
import './landing.css';

const { Header, Content, Footer } = Layout;
const { Title, Paragraph, Text } = Typography;
const { useBreakpoint } = Grid;

// Route is relative to the app basename (/iis-transaction-monitoring-system),
// which React Router prepends automatically.
const PUBLIC_ROUTE = '/public-dashboard';

// Only a non-sensitive UI preference is stored, through the app's encrypted
// storage utility (AES-GCM / XOR-IV). No auth or operational data is stored.
const THEME_STORAGE_KEY = 'landing.themeMode';
const readStoredTheme = () => {
  try {
    return secureStorage.getItemSync(THEME_STORAGE_KEY) === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
};

/* ── Corporate palette (matches the app's primary + teal/green accents) ── */
const BRAND = {
  primary: '#1677ff',
  ink: '#0d1b2a',
  teal: '#155e75',
  green: '#0f766e',
  mint: '#10b981'
};

const NAV_LINKS = [
  { key: 'features', label: 'Features' },
  { key: 'dashboards', label: 'Dashboards' },
  { key: 'vera', label: 'VERA' },
  { key: 'workflow', label: 'Workflow' }
];

/* ─────────────────────────────────────────────────────────────────────────
   DUMMY / SAMPLE VALUES ONLY.
   This is a PUBLIC page — it never fetches from the database or calls admin
   APIs. Every figure below is a static, positive-looking placeholder used for
   presentation only. It must not reflect real operational data.
   ───────────────────────────────────────────────────────────────────────── */
const HERO_STATS = [
  { label: 'Transactions monitored', value: '12,480+' },
  { label: 'Acted-upon rate', value: '98.7%' },
  { label: 'Avg. processing time', value: '1.8 days' },
  { label: 'System availability', value: '99.9%' }
];

/* ── System feature cards ─────────────────────────────────────────────── */
const FEATURES = [
  {
    icon: <SwapOutlined />,
    title: 'Transaction Monitoring',
    desc: 'Track every IIS transaction from intake to resolution with live aging, status and receiver assignment.'
  },
  {
    icon: <TeamOutlined />,
    title: 'Employee Performance Tracking',
    desc: 'Measure processing time and workload per employee, matched against HR-PMS records.'
  },
  {
    icon: <PieChartOutlined />,
    title: 'Pending & Acted-Upon Analytics',
    desc: 'Break down pending versus acted-upon records with grand average days acted upon.'
  },
  {
    icon: <BugOutlined />,
    title: 'IIS Glitches Detection',
    desc: 'Automatically surface stale, mismatched, and extreme-aging records that inflate averages.'
  },
  {
    icon: <GlobalOutlined />,
    title: 'Public Dashboard Reporting',
    desc: 'A clean, read-only public view of regional monitoring metrics for transparency.'
  },
  {
    icon: <IdcardOutlined />,
    title: 'HR-PMS Employee Status',
    desc: 'Integrate active, resigned and reassigned employee status directly into monitoring.'
  },
  {
    icon: <ApartmentOutlined />,
    title: 'Receiver Transactions Monitoring',
    desc: 'Group and monitor transactions by receiving personnel, section and division.'
  },
  {
    icon: <DashboardOutlined />,
    title: 'Dashboard Metrics & Reports',
    desc: 'Consolidated KPIs, charts and exportable reports for management decisions.'
  }
];

/* ── Uniform dashboard preview cards (dummy excellent values) ─────────── */
const DASHBOARD_PREVIEWS = [
  { icon: <FundProjectionScreenOutlined />, title: 'Main Monitoring Dashboard', metric: '12,480', label: 'Transactions', status: 'Excellent', tag: 'green', bar: '#10b981', progress: 98 },
  { icon: <CheckCircleFilled />, title: 'Acted-Upon Records', metric: '98.7%', label: 'Completion Rate', status: 'Optimized', tag: 'cyan', bar: '#0891b2', progress: 99 },
  { icon: <ClockCircleOutlined />, title: 'Pending Monitoring', metric: '1.3%', label: 'Pending Rate', status: 'Low', tag: 'blue', bar: '#1677ff', progress: 96 },
  { icon: <AlertOutlined />, title: 'IIS Glitches', metric: '99.2%', label: 'Resolution Rate', status: 'Stable', tag: 'green', bar: '#16a34a', progress: 99 },
  { icon: <GlobalOutlined />, title: 'Public Dashboard', metric: '100%', label: 'Visibility Score', status: 'Active', tag: 'geekblue', bar: '#155e75', progress: 100 },
  { icon: <FieldTimeOutlined />, title: 'Receiver Monitoring', metric: '1.8 days', label: 'Average Processing', status: 'Fast', tag: 'purple', bar: '#7c3aed', progress: 97 }
];

/* ── VERA capabilities ────────────────────────────────────────────────────
   Unlike the metrics above, these are NOT placeholders — every line describes
   behaviour the assistant actually ships with. Keep it that way: this section
   sets an expectation a visitor will test the moment they sign in.
   ───────────────────────────────────────────────────────────────────────── */
const VERA_FEATURES = [
  {
    icon: <MessageOutlined />,
    title: 'Ask in plain language',
    desc: 'What "average days from last acted" means, why an employee is flagged, how to upload the weekly extract — answered from a curated help library, not guesswork.'
  },
  {
    icon: <EyeOutlined />,
    title: 'Reads the page with you',
    desc: 'VERA can see the table already on your screen, so it totals, ranks and compares exactly what you are looking at — filters included.'
  },
  {
    icon: <NodeIndexOutlined />,
    title: 'Finds unmatched receivers',
    desc: 'It reads the live records, ranks the HR-PMS employees each unlinked IIS name could be, and shows the confidence behind every candidate.'
  },
  {
    icon: <SafetyCertificateOutlined />,
    title: 'You approve every change',
    desc: 'VERA proposes a fix and tells you which are safe; a person clicks Apply. It never edits a record on its own, and every application is logged.'
  },
  {
    icon: <LockOutlined />,
    title: 'Private by design',
    desc: 'It never reveals credentials or server settings — to anyone — and only ever shows a user records their own access policy already permits.'
  },
  {
    icon: <LoginOutlined />,
    title: 'Help before you sign in',
    desc: 'Locked out is exactly when help is hardest to reach, so VERA is on the sign-in page too — guiding recovery without ever looking up an account.'
  }
];

/* ── Workflow steps (dummy/static labels) ─────────────────────────────── */
const WORKFLOW = [
  { icon: <DatabaseOutlined />, title: 'IIS Records' },
  { icon: <ApartmentOutlined />, title: 'Receiver Assignment' },
  { icon: <IdcardOutlined />, title: 'Employee Matching' },
  { icon: <SwapOutlined />, title: 'Transaction Monitoring' },
  { icon: <BarChartOutlined />, title: 'Dashboard Analytics' },
  { icon: <GlobalOutlined />, title: 'Public Reporting' }
];

/* ── Fade-in-on-scroll wrapper. `fill` makes the wrapper stretch to the
   full Col height so cards in a row line up to equal heights. ─────────── */
const Reveal = ({ children, delay = 0, className = '', id, fill = false }) => (
  <motion.div
    id={id}
    className={`${className}${fill ? ' lp-fill' : ''}`.trim()}
    initial={{ opacity: 0, y: 28 }}
    whileInView={{ opacity: 1, y: 0 }}
    viewport={{ once: true, margin: '-60px' }}
    transition={{ duration: 0.5, delay, ease: 'easeOut' }}
  >
    {children}
  </motion.div>
);

export default function LandingPage() {
  const navigate = useNavigate();
  const screens = useBreakpoint();
  const isMobile = !screens.md;
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [themeMode, setThemeMode] = useState(readStoredTheme);
  const isDark = themeMode === 'dark';

  const toggleTheme = useCallback(() => {
    setThemeMode((prev) => {
      const next = prev === 'dark' ? 'light' : 'dark';
      try { secureStorage.setItemSync(THEME_STORAGE_KEY, next); } catch { /* storage best-effort */ }
      return next;
    });
  }, []);

  const goPublic = useCallback(() => navigate(PUBLIC_ROUTE), [navigate]);

  const scrollTo = useCallback((id) => {
    setDrawerOpen(false);
    const el = document.getElementById(id);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);

  const learnMore = useCallback(() => scrollTo('features'), [scrollTo]);

  const navMenu = (
    <div className="lp-nav-links">
      {NAV_LINKS.map((l) => (
        <button key={l.key} type="button" className="lp-nav-link" onClick={() => scrollTo(l.key)}>
          {l.label}
        </button>
      ))}
    </div>
  );

  return (
    <ConfigProvider
      theme={{
        algorithm: isDark ? antTheme.darkAlgorithm : antTheme.defaultAlgorithm,
        token: { colorPrimary: BRAND.primary, borderRadius: 8, fontFamily: "'Poppins', system-ui, sans-serif" }
      }}
    >
      <Layout className={`lp-shell${isDark ? ' lp-dark' : ''}`}>
        {/* ── Navigation (public-safe: no admin login) ────────────── */}
        <Header className="lp-header">
          <button type="button" className="lp-brand" onClick={() => scrollTo('top')}>
            <img src={emblogo} alt="DENR EMB Region III" className="lp-brand-logo" />
            <span className="lp-brand-text">
              <strong>DENR-EMBR3</strong>
              <small>IIS Transaction Monitoring System</small>
            </span>
          </button>

          {!isMobile && navMenu}

          <div className="lp-header-actions">
            {!isMobile && (
              <Button type="text" icon={<InfoCircleOutlined />} onClick={learnMore} className="lp-header-ghost">
                Learn More
              </Button>
            )}
            <Tooltip title={isDark ? 'Switch to light mode' : 'Switch to dark mode'}>
              <Switch
                className="lp-theme-switch"
                checked={isDark}
                onChange={toggleTheme}
                checkedChildren={<BulbFilled />}
                unCheckedChildren={<BulbOutlined />}
                aria-label="Toggle dark mode"
              />
            </Tooltip>
            <Button type="primary" icon={<GlobalOutlined />} onClick={goPublic}>
              View Public Dashboard
            </Button>
            {isMobile && (
              <Button type="text" icon={<MenuOutlined />} onClick={() => setDrawerOpen(true)} aria-label="Open menu" />
            )}
          </div>
        </Header>

        <Drawer
          title="Menu"
          placement="right"
          open={drawerOpen}
          onClose={() => setDrawerOpen(false)}
          width={260}
        >
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            {NAV_LINKS.map((l) => (
              <Button key={l.key} block type="text" onClick={() => scrollTo(l.key)} style={{ textAlign: 'left' }}>
                {l.label}
              </Button>
            ))}
            <Button block icon={<InfoCircleOutlined />} onClick={learnMore}>Learn More</Button>
            <Button block type="primary" icon={<GlobalOutlined />} onClick={goPublic}>View Public Dashboard</Button>
            <div className="lp-drawer-theme">
              <span>{isDark ? 'Dark mode' : 'Light mode'}</span>
              <Switch
                checked={isDark}
                onChange={toggleTheme}
                checkedChildren={<BulbFilled />}
                unCheckedChildren={<BulbOutlined />}
                aria-label="Toggle dark mode"
              />
            </div>
          </Space>
        </Drawer>

        <Content>
          {/* ── Hero ──────────────────────────────────────────────── */}
          <section id="top" className="lp-hero" style={{ backgroundImage: `url(${bgEmb})` }}>
            <div className="lp-hero-overlay" />
            <div className="lp-hero-grid" />
            {/* Lightweight animated gradient orbs (CSS only) */}
            <span className="lp-orb lp-orb-1" />
            <span className="lp-orb lp-orb-2" />
            <span className="lp-orb lp-orb-3" />

            <div className="lp-hero-inner">
              <motion.div
                className="lp-hero-copy"
                initial={{ opacity: 0, y: 30 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.6, ease: 'easeOut' }}
              >
                <Tag className="lp-hero-eyebrow" icon={<SafetyCertificateOutlined />}>
                  DENR · Environmental Management Bureau · Region III
                </Tag>
                <h1 className="lp-hero-title">IIS Transaction Monitoring System</h1>
                <p className="lp-hero-desc">
                  A centralized platform that monitors IIS transactions, employee processing, transaction aging,
                  pending and acted-upon records, IIS glitches, and dashboard analytics — giving management a single,
                  transparent view of regional transaction performance.
                </p>
                <Space size={12} wrap>
                  <Button type="primary" size="large" icon={<GlobalOutlined />} onClick={goPublic}>
                    View Public Dashboard
                  </Button>
                  <Button size="large" icon={<InfoCircleOutlined />} onClick={learnMore} className="lp-hero-secondary">
                    Learn More
                  </Button>
                </Space>

                <div className="lp-hero-stats">
                  {HERO_STATS.map((s) => (
                    <div key={s.label} className="lp-hero-stat">
                      <strong>{s.value}</strong>
                      <span>{s.label}</span>
                    </div>
                  ))}
                </div>
              </motion.div>

              {/* ── Floating dashboard mockup (dummy values) ──────── */}
              <motion.div
                className="lp-hero-mock"
                initial={{ opacity: 0, y: 40, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                transition={{ duration: 0.7, delay: 0.15, ease: 'easeOut' }}
              >
                <div className="lp-mockwin lp-float">
                  <div className="lp-mockwin-bar">
                    <i /><i /><i />
                    <em>IIS Transaction Monitoring System</em>
                    <span className="lp-mockwin-live">● DEMO</span>
                  </div>
                  <div className="lp-mockwin-body">
                    <div className="lp-mtiles">
                      <div className="lp-mtile">
                        <small>Total Transactions</small>
                        <strong>12,480</strong>
                        <u className="up"><RiseOutlined /> 4.2%</u>
                      </div>
                      <div className="lp-mtile">
                        <small>Acted-Upon Rate</small>
                        <strong>98.7%</strong>
                        <u className="up"><CheckCircleFilled /> Excellent</u>
                      </div>
                    </div>

                    <div className="lp-mbars">
                      <div className="lp-mbar">
                        <span>Acted-upon</span>
                        <i><b style={{ width: '98.7%', background: 'linear-gradient(90deg,#10b981,#22c55e)' }} /></i>
                        <u>98.7%</u>
                      </div>
                      <div className="lp-mbar">
                        <span>On-time</span>
                        <i><b style={{ width: '96%', background: 'linear-gradient(90deg,#38bdf8,#0891b2)' }} /></i>
                        <u>96%</u>
                      </div>
                      <div className="lp-mbar">
                        <span>Glitch resolved</span>
                        <i><b style={{ width: '99.2%', background: 'linear-gradient(90deg,#22c55e,#16a34a)' }} /></i>
                        <u>99.2%</u>
                      </div>
                    </div>

                    <div className="lp-mbadges">
                      <span className="lp-mbadge green"><ApartmentOutlined /> Receiver Monitoring</span>
                      <span className="lp-mbadge blue"><TeamOutlined /> Employee Status</span>
                      <span className="lp-mbadge teal"><GlobalOutlined /> Public</span>
                    </div>
                  </div>
                </div>

                {/* Overlapping floating chips for depth */}
                <div className="lp-chip lp-chip-avg lp-float-slow">
                  <span className="lp-chip-ic"><FieldTimeOutlined /></span>
                  <div><small>Avg. Days Acted</small><strong>1.8</strong></div>
                </div>
                <div className="lp-chip lp-chip-glitch lp-float-slower">
                  <span className="lp-chip-ic"><SafetyCertificateOutlined /></span>
                  <div><small>System Uptime</small><strong>99.9%</strong></div>
                </div>
              </motion.div>
            </div>
          </section>

          {/* ── Features ──────────────────────────────────────────── */}
          <section id="features" className="lp-section">
            <Reveal className="lp-section-head">
              <Tag color="blue" className="lp-kicker">System Features</Tag>
              <Title level={2} className="lp-section-title">Everything the monitoring team needs</Title>
              <Paragraph className="lp-section-sub">
                Built around the real workflow of EMB Region III — from raw IIS records to public transparency.
              </Paragraph>
            </Reveal>

            <Row gutter={[20, 20]} align="stretch">
              {FEATURES.map((f, i) => (
                <Col xs={24} sm={12} lg={6} key={f.title} style={{ display: 'flex' }}>
                  <Reveal delay={(i % 4) * 0.06} fill>
                    <Card className="lp-feature-card lp-card" variant="borderless" hoverable>
                      <div className="lp-feature-icon">{f.icon}</div>
                      <Text strong className="lp-feature-title">{f.title}</Text>
                      <Paragraph className="lp-feature-desc">{f.desc}</Paragraph>
                    </Card>
                  </Reveal>
                </Col>
              ))}
            </Row>
          </section>

          {/* ── Dashboard previews — uniform equal cards (dummy) ───── */}
          <section id="dashboards" className="lp-section lp-section-alt">
            <Reveal className="lp-section-head">
              <Tag color="cyan" className="lp-kicker">Dashboard Previews</Tag>
              <Title level={2} className="lp-section-title">A closer look at the analytics</Title>
              <Paragraph className="lp-section-sub">
                Illustrative previews using values only — no live data is shown on this public page.
              </Paragraph>
            </Reveal>

            {/* 6 cards → 3 per row on desktop/large, 2 on tablet, 1 on mobile */}
            <Row gutter={[20, 20]} justify="center" align="stretch" className="lp-preview-grid">
              {DASHBOARD_PREVIEWS.slice(0, 6).map((d, i) => (
                <Col xs={24} sm={12} lg={8} key={d.title} style={{ display: 'flex' }}>
                  <Reveal delay={(i % 3) * 0.07} fill>
                    <Card className="lp-preview-card lp-card" variant="borderless" hoverable>
                      <div className="lp-preview-head">
                        <span className="lp-preview-icon">{d.icon}</span>
                        <span className="lp-preview-title">{d.title}</span>
                      </div>
                      <div className="lp-preview-body">
                        <div className="lp-preview-metric">{d.metric}</div>
                        <div className="lp-preview-label">{d.label}</div>
                      </div>
                      <div className="lp-preview-foot">
                        <div className="lp-preview-status">
                          <Tag color={d.tag} style={{ margin: 0 }}>{d.status}</Tag>
                          <span className="lp-preview-sample">data</span>
                        </div>
                        <Progress percent={d.progress} strokeColor={d.bar} size="small" className="animated-progress" />
                      </div>
                    </Card>
                  </Reveal>
                </Col>
              ))}
            </Row>
          </section>

          {/* ── VERA — dark full-bleed section with its own identity ──
              Deliberately dark in both page themes: VERA is a distinct product
              inside the system, and the tonal break is what stops it reading as
              just another feature row. ─────────────────────────────── */}
          <section id="vera" className="lp-vera">
            <div className="lp-vera-bg" aria-hidden="true">
              <div className="lp-vera-cells">
                {/* Decorative only, fixed length, never reordered — the index
                    is a stable key here. */}
                {Array.from({ length: 24 }).map((_, i) => (
                  <span className="lp-vera-cell" key={i} style={{ animationDelay: `${(i % 8) * 0.35}s` }} />
                ))}
              </div>
              <span className="lp-vera-orb lp-vera-orb-1" />
              <span className="lp-vera-orb lp-vera-orb-2" />
            </div>

            <div className="lp-vera-inner">
              <Reveal className="lp-vera-intro">
                <div className="lp-vera-avatar">
                  <span className="lp-vera-ring" aria-hidden="true" />
                  <span className="lp-vera-ring lp-vera-ring-2" aria-hidden="true" />
                  <span className="lp-vera-core"><VeraFlameIcon size={64} anime title="VERA" /></span>
                </div>

                <Tag className="lp-kicker lp-vera-kicker">Meet VERA</Tag>
                <Title level={2} className="lp-vera-title">
                  Your <span className="lp-vera-gradient">AI monitoring assistant</span>
                </Title>
                <Paragraph className="lp-vera-lead">
                  VERA — the Virtual Environmental Response Assistant — is built into the IIS
                  Transaction Monitoring System to explain the figures, read the records, and
                  catch the data problems that quietly distort regional performance.
                </Paragraph>
                <Paragraph className="lp-vera-desc">
                  She works on every page: answering how a metric is derived, analysing the table
                  in front of you, and tracing an unmatched IIS receiver name back to the right
                  employee. She proposes the fix — a person always makes the call.
                </Paragraph>

                <Space size={10} wrap className="lp-vera-actions">
                  <Tag className="lp-vera-chip" icon={<DashboardOutlined />}>On every page</Tag>
                  <Tag className="lp-vera-chip" icon={<DatabaseOutlined />}>Grounded in real records</Tag>
                  <Tag className="lp-vera-chip" icon={<SafetyCertificateOutlined />}>Human-approved changes</Tag>
                </Space>
              </Reveal>

              <div className="lp-vera-features">
                {VERA_FEATURES.map((f, i) => (
                  <Reveal key={f.title} delay={0.05 + (i % 3) * 0.07}>
                    <div className="lp-vera-feature">
                      <span className="lp-vera-feature-ic">{f.icon}</span>
                      <div className="lp-vera-feature-body">
                        <h3>{f.title}</h3>
                        <p>{f.desc}</p>
                      </div>
                    </div>
                  </Reveal>
                ))}
              </div>
            </div>
          </section>

          {/* ── Workflow — one-line animated flow ─────────────────── */}
          <section id="workflow" className="lp-section">
            <Reveal className="lp-section-head">
              <Tag color="geekblue" className="lp-kicker">System Workflow</Tag>
              <Title level={2} className="lp-section-title">From records to public reporting</Title>
              <Paragraph className="lp-section-sub">
                Each transaction flows through a consistent, auditable pipeline.
              </Paragraph>
            </Reveal>

            <Reveal>
              <div className="lp-workflow">
                {WORKFLOW.map((step, i) => (
                  <div className="lp-workflow-item" key={step.title}>
                    <div className="lp-workflow-step">
                      <span className="lp-workflow-ic">{step.icon}</span>
                      <strong>{step.title}</strong>
                    </div>
                    {i < WORKFLOW.length - 1 && <ArrowRightOutlined className="lp-workflow-arrow" />}
                  </div>
                ))}
              </div>
            </Reveal>

            <Reveal className="lp-cta">
              <div>
                <Title level={3} style={{ color: '#fff', margin: 0 }}>Explore the public dashboard</Title>
                <Paragraph style={{ color: 'rgba(255,255,255,0.82)', margin: '6px 0 0' }}>
                  View regional monitoring metrics and transparency reports — no sign-in required.
                </Paragraph>
              </div>
              <Space size={12} wrap>
                <Button type="primary" size="large" icon={<GlobalOutlined />} onClick={goPublic}>View Public Dashboard</Button>
                <Button size="large" ghost icon={<InfoCircleOutlined />} onClick={learnMore} className="lp-cta-ghost">Learn More</Button>
              </Space>
            </Reveal>
          </section>
        </Content>

        {/* ── Footer — EMB Region III office information ───────────── */}
        <Footer className="lp-footer">
          <div className="lp-footer-inner">
            <div className="lp-footer-office">
              <div className="lp-footer-brand">
                <img src={emblogo} alt="EMB Region III" />
                <div>
                  <strong>Environmental Management Bureau Region III</strong>
                  <span>Central Luzon</span>
                </div>
              </div>
              <ul className="lp-footer-contact">
                <li>
                  <EnvironmentOutlined />
                  <span>
                    Masinop corner Matalino Street, Diosdado Macapagal Government Center,
                    Barangay Maimpis, City of San Fernando, Pampanga 2000
                  </span>
                </li>
                <li>
                  <PhoneOutlined />
                  <span>Telephone: (045) 963-3623</span>
                </li>
                <li>
                  <GlobalOutlined />
                  <a href="https://r3.emb.gov.ph/" target="_blank" rel="noreferrer">r3.emb.gov.ph</a>
                </li>
              </ul>
            </div>

            <div className="lp-footer-system">
              <strong>IIS Transaction Monitoring System</strong>
              <p>Developed for internal transaction monitoring and public dashboard transparency.</p>
              <div className="lp-footer-links">
                <button type="button" onClick={goPublic}>Public Dashboard</button>
                <button type="button" onClick={() => scrollTo('features')}>Features</button>
                <button type="button" onClick={() => scrollTo('workflow')}>Workflow</button>
              </div>
            </div>
          </div>
          <div className="lp-footer-copy">
            <PartitionOutlined /> © {new Date().getFullYear()} Environmental Management Bureau Region III · IIS Transaction Monitoring System. All rights reserved.
          </div>
        </Footer>

        {/* Floating "go to top" — only appears after scrolling down */}
        <FloatButton.BackTop
          visibilityHeight={320}
          icon={<ArrowUpOutlined />}
          tooltip="Go to top"
          type="primary"
        />
      </Layout>
    </ConfigProvider>
  );
}
