// VERA configuration — the administrator surface, shown as a tab in Settings.
//
// This screen never holds, requests back, or displays a raw API key. The server
// environment is the source of truth for keys; anything typed here is submitted
// once and stored AES-256-GCM encrypted, and only ever comes back as a masked
// hint. Every model call runs server-side — the browser never contacts a vendor.

import {
  ApiOutlined,
  CheckCircleFilled,
  DatabaseOutlined,
  DollarOutlined,
  ExperimentOutlined,
  GiftOutlined,
  KeyOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
  SaveOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import {
  Alert, Button, Card, Col, Descriptions, Divider, Flex, Form, Input, InputNumber,
  Row, Select, Skeleton, Space, Switch, Tag, Tooltip, Typography,
} from 'antd';
import { useCallback, useEffect, useState } from 'react';
import Swal from 'sweetalert2';
import VeraFlameIcon from './VeraFlameIcon.jsx';
import { getApiMessage, veraApi } from '../../services/api.js';

const { Text, Link } = Typography;

// Provider metadata drives the chooser, the model presets and the key hints.
// Keeping the model lists here (rather than fetching them) means the screen still
// works when the configured provider is unreachable — which is exactly when an
// administrator most needs to change it.
const PROVIDERS = {
  gemini: {
    label: 'Google Gemini',
    tagline: 'Has a genuine free tier. The default for this deployment.',
    accent: '#4285f4',
    free: true,
    envVar: 'GEMINI_API_KEY',
    keyPlaceholder: 'AIza… or AQ.…',
    keyUrl: 'https://aistudio.google.com/apikey',
    models: [
      { value: 'gemini-2.5-flash', label: 'gemini-2.5-flash — free tier (recommended)' },
      { value: 'gemini-flash-latest', label: 'gemini-flash-latest — free tier, tracks newest' },
      { value: 'gemini-2.5-pro', label: 'gemini-2.5-pro — more capable, stricter quota' },
      { value: 'gemini-2.0-flash', label: 'gemini-2.0-flash — may require billing' },
    ],
  },
  anthropic: {
    label: 'Anthropic (Claude)',
    tagline: 'Most capable. Requires a funded account — completions fail without credit.',
    accent: '#d97757',
    free: false,
    envVar: 'ANTHROPIC_API_KEY',
    keyPlaceholder: 'sk-ant-…',
    keyUrl: 'https://console.anthropic.com/',
    models: [
      { value: 'claude-haiku-4-5', label: 'claude-haiku-4-5 — fastest and cheapest' },
      { value: 'claude-sonnet-5', label: 'claude-sonnet-5 — balanced' },
      { value: 'claude-opus-5', label: 'claude-opus-5 — most capable (highest cost)' },
    ],
  },
};

const CARD_STYLE = { borderRadius: 10 };

export default function VeraSettings({ canEditSettings }) {
  const [form] = Form.useForm();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [config, setConfig] = useState(null);
  const [status, setStatus] = useState(null);
  const [dirty, setDirty] = useState(false);

  const provider = Form.useWatch('provider', form) || 'gemini';
  const info = PROVIDERS[provider] || PROVIDERS.gemini;
  const enabled = Form.useWatch('enabled', form);
  const deepDive = Form.useWatch('deepDiveEnabled', form);
  const readOnly = !canEditSettings;

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await veraApi.getSettings();
      setConfig(data.config);
      setStatus(data.status);
      form.setFieldsValue({ ...data.config, apiKey: '' }); // never prefill a key
      setDirty(false);
    } catch (error) {
      Swal.fire('Could not load VERA settings', getApiMessage(error), 'error');
    } finally {
      setLoading(false);
    }
  }, [form]);

  useEffect(() => { load(); }, [load]);

  // Switching provider swaps to that vendor's recommended model, unless the
  // administrator has typed a model of their own. A key typed for one vendor is
  // dropped rather than carried across — sending it to the wrong vendor would
  // leak it.
  const selectProvider = (next) => {
    if (next === provider || readOnly) return;
    const current = form.getFieldValue('model');
    const known = Object.values(PROVIDERS).flatMap((entry) => entry.models.map((model) => model.value));
    form.setFieldsValue({
      provider: next,
      model: current && !known.includes(current) ? current : PROVIDERS[next].models[0].value,
      apiKey: '',
    });
    setDirty(true);
  };

  const save = async (values) => {
    setSaving(true);
    try {
      const payload = { ...values };
      if (!String(payload.apiKey || '').trim()) delete payload.apiKey; // blank keeps the stored key
      const { data } = await veraApi.saveSettings(payload);
      setConfig(data.config);
      setStatus(data.status);
      form.setFieldsValue({ ...data.config, apiKey: '' });
      setDirty(false);
      Swal.fire({ icon: 'success', title: 'VERA settings saved', timer: 1600, showConfirmButton: false });
    } catch (error) {
      Swal.fire('Not saved', getApiMessage(error, 'Could not save VERA settings.'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const test = async () => {
    setTesting(true);
    try {
      const { data } = await veraApi.testConnection();
      Swal.fire({
        icon: data.ok ? 'success' : 'warning',
        title: data.ok ? 'Connection successful' : 'Connection not established',
        text: data.ok
          ? `${data.provider} / ${data.model} replied in ${data.durationMs} ms.`
          : data.message,
      });
      await load();
    } catch (error) {
      Swal.fire('Test failed', getApiMessage(error), 'error');
    } finally {
      setTesting(false);
    }
  };

  const clearStoredKey = async () => {
    const confirmed = await Swal.fire({
      icon: 'warning',
      title: 'Clear the stored API key?',
      text: 'This removes the encrypted key from the database. A key set in the server environment still applies.',
      showCancelButton: true,
      confirmButtonText: 'Clear key',
      confirmButtonColor: '#dc2626',
    });
    if (!confirmed.isConfirmed) return;
    try {
      const { data } = await veraApi.saveSettings({ clearApiKey: true });
      setConfig(data.config);
      setStatus(data.status);
      Swal.fire({ icon: 'success', title: 'Stored key cleared', timer: 1400, showConfirmButton: false });
    } catch (error) {
      Swal.fire('Error', getApiMessage(error, 'Could not clear the stored key.'), 'error');
    }
  };

  if (loading) return <Card size="small"><Skeleton active paragraph={{ rows: 8 }} /></Card>;

  const stateTag = !status
    ? <Tag>Unknown</Tag>
    : status.operational
      ? <Tag color="success">Operational</Tag>
      : !status.enabled
        ? <Tag color="warning">Switched off</Tag>
        : <Tag color="error">No usable API key</Tag>;

  const keyTag = !config?.keyConfigured
    ? <Tag color="error">Not configured</Tag>
    : <Tag color="success">{config.keySource === 'environment' ? 'Server environment' : 'Encrypted database'}</Tag>;

  return (
    <Form
      form={form}
      layout="vertical"
      onFinish={save}
      onValuesChange={() => setDirty(true)}
      disabled={readOnly}
    >
      <Flex vertical gap={12}>
        <Alert
          type="info"
          showIcon
          style={{ borderRadius: 8 }}
          message="VERA — Virtual Environmental Response Assistant"
          description="VERA answers from a curated help library, the data on the user's screen, and the system's own records. Every model call runs server-side; the browser never contacts a vendor. Without a usable API key VERA stays available but answers from its help library only."
        />

        {/* Provider */}
        <Card size="small" style={CARD_STYLE} title={<span><ApiOutlined /> AI Provider</span>}>
          <Form.Item name="provider" hidden><Input /></Form.Item>
          <Row gutter={12}>
            {Object.entries(PROVIDERS).map(([id, meta]) => {
              const selected = provider === id;
              const hasEnvKey = config?.envKeyPresent?.[id];
              return (
                <Col xs={24} md={12} key={id}>
                  <Card
                    hoverable={!readOnly}
                    onClick={() => selectProvider(id)}
                    style={{
                      borderRadius: 10,
                      marginBottom: 8,
                      cursor: readOnly ? 'default' : 'pointer',
                      borderWidth: selected ? 2 : 1,
                      borderColor: selected ? meta.accent : undefined,
                      boxShadow: selected ? `0 0 0 2px ${meta.accent}22` : undefined,
                    }}
                    styles={{ body: { padding: 14 } }}
                  >
                    <Flex justify="space-between" align="flex-start" gap={8}>
                      <Flex vertical gap={4}>
                        <Space size={7} wrap>
                          <span style={{ width: 9, height: 9, borderRadius: '50%', background: meta.accent, display: 'inline-block' }} />
                          <Text strong style={{ fontSize: 14 }}>{meta.label}</Text>
                          {meta.free
                            ? <Tag color="green" icon={<GiftOutlined />} style={{ marginInlineEnd: 0 }}>Free tier</Tag>
                            : <Tag color="gold" icon={<DollarOutlined />} style={{ marginInlineEnd: 0 }}>Paid</Tag>}
                        </Space>
                        <Text type="secondary" style={{ fontSize: 11.5 }}>{meta.tagline}</Text>
                        <Text type="secondary" style={{ fontSize: 11 }}>
                          {meta.envVar}: {hasEnvKey ? <Tag color="success" style={{ marginInlineEnd: 0 }}>set</Tag> : <Tag style={{ marginInlineEnd: 0 }}>not set</Tag>}
                        </Text>
                      </Flex>
                      {selected && <CheckCircleFilled style={{ color: meta.accent, fontSize: 17 }} />}
                    </Flex>
                  </Card>
                </Col>
              );
            })}
          </Row>
          <Text type="secondary" style={{ fontSize: 11.5 }}>
            Get a key: <Link href={info.keyUrl} target="_blank" rel="noreferrer">{info.keyUrl}</Link>
          </Text>
        </Card>

        {/* Status */}
        <Card
          size="small"
          style={CARD_STYLE}
          title={<Space size={7}><VeraFlameIcon size={18} /> Status</Space>}
          extra={<Button size="small" icon={<ThunderboltOutlined />} onClick={test} loading={testing} disabled={false}>Test connection</Button>}
        >
          <Descriptions size="small" column={{ xs: 1, sm: 2, md: 3 }} bordered>
            <Descriptions.Item label="Provider">{status?.providerLabel || info.label}</Descriptions.Item>
            <Descriptions.Item label="State">{stateTag}</Descriptions.Item>
            <Descriptions.Item label="Model">{status?.model || '—'}</Descriptions.Item>
            <Descriptions.Item label="API key">
              <Space size={5} wrap>
                {keyTag}
                {config?.keyHint && <Text type="secondary" style={{ fontSize: 11 }}>{config.keyHint}</Text>}
              </Space>
            </Descriptions.Item>
            <Descriptions.Item label="Deep dive">{config?.deepDiveEnabled ? <Tag color="blue">On</Tag> : <Tag>Off</Tag>}</Descriptions.Item>
            <Descriptions.Item label="Apply fixes">{config?.actionsEnabled ? <Tag color="blue">On</Tag> : <Tag>Off</Tag>}</Descriptions.Item>
          </Descriptions>
          {!config?.keyConfigured && (
            <Alert
              type="warning"
              showIcon
              style={{ marginTop: 10 }}
              message="No usable API key for the selected provider"
              description={`VERA still answers from its help library and can still read system records — it just cannot phrase answers with a model. Set ${info.envVar} in the server environment, or enter a key below.`}
            />
          )}
        </Card>

        {/* Capabilities */}
        <Card size="small" style={CARD_STYLE} title={<span><SafetyCertificateOutlined /> Capabilities</span>}>
          <Row gutter={[12, 4]}>
            <Col xs={24} md={12}>
              <Form.Item name="enabled" label="VERA enabled" valuePropName="checked" style={{ marginBottom: 8 }}>
                <Switch checkedChildren="On" unCheckedChildren="Off" />
              </Form.Item>
              <Text type="secondary" style={{ fontSize: 11.5 }}>Master switch. Off hides the assistant everywhere.</Text>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item name="publicChatEnabled" label="Assistant on the sign-in pages" valuePropName="checked" style={{ marginBottom: 8 }}>
                <Switch disabled={readOnly || !enabled} checkedChildren="On" unCheckedChildren="Off" />
              </Form.Item>
              <Text type="secondary" style={{ fontSize: 11.5 }}>
                Account-recovery help before sign-in. Performs no account lookup of any kind.
              </Text>
            </Col>
          </Row>
          <Divider style={{ margin: '12px 0' }} />
          <Row gutter={[12, 4]}>
            <Col xs={24} md={12}>
              <Form.Item name="deepDiveEnabled" label="Read system records (deep dive)" valuePropName="checked" style={{ marginBottom: 8 }}>
                <Switch disabled={readOnly || !enabled} checkedChildren="On" unCheckedChildren="Off" />
              </Form.Item>
              <Text type="secondary" style={{ fontSize: 11.5 }}>
                Lets VERA answer from real records — unmatched receivers, employee workloads, section totals, a transaction by reference. Each user still only sees what their own access policy allows.
              </Text>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item name="actionsEnabled" label="Offer to apply matching fixes" valuePropName="checked" style={{ marginBottom: 8 }}>
                <Switch disabled={readOnly || !enabled || !deepDive} checkedChildren="On" unCheckedChildren="Off" />
              </Form.Item>
              <Text type="secondary" style={{ fontSize: 11.5 }}>
                Shows an Apply button on proposed receiver links. VERA never applies one itself — a user with transaction edit rights must confirm, and every application is logged.
              </Text>
            </Col>
          </Row>
          {enabled && deepDive === false && (
            <Alert
              type="info"
              showIcon
              style={{ marginTop: 10 }}
              message="With deep dive off, VERA answers from the help library and the current screen only. Proposed fixes are unavailable."
            />
          )}
        </Card>

        {/* Model + tuning */}
        <Card size="small" style={CARD_STYLE} title={<span><ExperimentOutlined /> Model and tuning</span>}>
          <Row gutter={12}>
            <Col xs={24} md={12}>
              <Form.Item
                name="model"
                label="Model"
                tooltip="Pick a preset or type any model id the provider accepts."
              >
                <Select
                  showSearch
                  placeholder={PROVIDERS[provider].models[0].value}
                  options={PROVIDERS[provider].models}
                  // Free text allowed so a newly released model can be used
                  // without waiting for a front-end release.
                  onSearch={(value) => value && form.setFieldsValue({ model: value })}
                  filterOption={(input, option) => String(option?.value ?? '').toLowerCase().includes(input.toLowerCase())}
                />
              </Form.Item>
            </Col>
            <Col xs={12} md={6}>
              <Form.Item name="maxTokens" label="Max response tokens" tooltip="128–8192. Caps the length of one answer.">
                <InputNumber min={128} max={8192} step={128} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col xs={12} md={6}>
              <Form.Item name="temperature" label="Temperature" tooltip="0 is the most literal and repeatable. 0.2 suits grounded answers.">
                <InputNumber min={0} max={1} step={0.1} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col xs={12} md={6}>
              <Form.Item name="timeoutMs" label="Request timeout (ms)" tooltip="5000–120000. After this VERA falls back to its help library.">
                <InputNumber min={5000} max={120000} step={1000} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col xs={12} md={6}>
              <Form.Item name="maxHistoryTurns" label="Conversation turns kept" tooltip="How much of the conversation is sent as context. Higher costs more per message.">
                <InputNumber min={0} max={20} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col xs={12} md={6}>
              <Form.Item name="userDailyLimit" label="Messages per user per day" tooltip="0 removes the limit. Bounds model spend.">
                <InputNumber min={0} max={5000} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col xs={12} md={6}>
              <Form.Item name="publicChatMax" label="Sign-in page messages / 10 min / IP" tooltip="Throttles the tokenless surface.">
                <InputNumber min={0} max={500} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
          </Row>
        </Card>

        {/* API key */}
        <Card size="small" style={CARD_STYLE} title={<span><KeyOutlined /> API key</span>}>
          <Alert
            type="info"
            showIcon
            style={{ marginBottom: 12 }}
            message="The server environment always wins"
            description={`A key in ${info.envVar} is used in preference to anything entered here. Enter a key below only when you cannot reach the server environment — it is stored encrypted, never shown again, and never sent to the browser.`}
          />
          {config?.canStoreKey ? (
            <Row gutter={12} align="bottom">
              <Col xs={24} md={14}>
                <Form.Item
                  name="apiKey"
                  label={`New ${info.label} key`}
                  extra="Leave blank to keep whatever is already stored."
                  style={{ marginBottom: 8 }}
                >
                  <Input.Password placeholder={info.keyPlaceholder} autoComplete="off" />
                </Form.Item>
              </Col>
              <Col xs={24} md={10}>
                <Space wrap style={{ paddingBottom: 8 }}>
                  {config.keySource === 'database' && (
                    <Tooltip title="Removes the encrypted key from the database">
                      <Button danger size="small" icon={<DatabaseOutlined />} onClick={clearStoredKey} disabled={readOnly}>
                        Clear stored key
                      </Button>
                    </Tooltip>
                  )}
                  {config.storedKeyProvider && config.storedKeyProvider !== provider && (
                    <Text type="secondary" style={{ fontSize: 11 }}>
                      A stored key exists for {PROVIDERS[config.storedKeyProvider]?.label || config.storedKeyProvider} — it is never sent to another vendor.
                    </Text>
                  )}
                </Space>
              </Col>
            </Row>
          ) : (
            <Alert
              type="warning"
              showIcon
              message="Key storage is unavailable"
              description={`SECRET_ENCRYPTION_KEY is not set on the server, so a key cannot be stored securely and this field is disabled. Set ${info.envVar} in the server environment instead, or set SECRET_ENCRYPTION_KEY to enable encrypted storage.`}
            />
          )}
        </Card>

        <Space wrap>
          {dirty && <Alert type="warning" showIcon message="Unsaved changes" style={{ padding: '4px 10px' }} />}
          <Button type="primary" size="small" htmlType="submit" icon={<SaveOutlined />} loading={saving} disabled={readOnly || !dirty}>
            Save VERA settings
          </Button>
          <Button size="small" icon={<ReloadOutlined />} onClick={load} disabled={saving}>
            Discard and reload
          </Button>
        </Space>
      </Flex>
    </Form>
  );
}
