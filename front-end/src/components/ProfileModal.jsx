import {
  CalendarOutlined,
  IdcardOutlined,
  MailOutlined,
  SafetyCertificateOutlined,
  StarOutlined,
  UserOutlined
} from '@ant-design/icons';
import { Avatar, Badge, Col, Descriptions, Divider, Modal, Row, Tag, Typography } from 'antd';
import { motion } from 'framer-motion';
import { useAuth } from '../context/useAuth.js';
import { useTheme } from '../context/ThemeContext.jsx';

const { Text, Title } = Typography;

const ROLE_CONFIG = {
  admin:     { label: 'Administrator', color: 'gold',    icon: <StarOutlined /> },
  developer: { label: 'Developer',     color: 'purple', icon: <StarOutlined /> },
  operator:  { label: 'Operator',      color: 'blue',   icon: <IdcardOutlined /> },
  viewer:    { label: 'Viewer',        color: 'default', icon: <UserOutlined /> }
};

export default function ProfileModal({ open, onClose }) {
  const { user } = useAuth();
  const { palette, isDark } = useTheme();

  if (!user) return null;

  const roleCfg = ROLE_CONFIG[user.role] || ROLE_CONFIG.operator;
  const initials = (user.name || 'E').split(' ').map((w) => w[0]).join('').toUpperCase().slice(0, 2);
  const joinedDate = user.createdAt
    ? new Date(user.createdAt).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })
    : 'N/A';

  const surfaceStyle = {
    background: isDark ? '#242526' : '#f8fafc',
    borderRadius: 8,
    border: `1px solid ${isDark ? 'rgba(255,255,255,0.08)' : '#e8edf4'}`
  };

  return (
    <Modal
      open={open}
      onCancel={onClose}
      footer={null}
      width={460}
      centered
      title={null}
      styles={{ body: { padding: 0 } }}
      style={{ borderRadius: 12, overflow: 'hidden' }}
    >
      {/* Banner */}
      <div
        style={{
          background: `linear-gradient(135deg, ${palette.primaryColor}cc 0%, ${palette.primaryColor} 100%)`,
          height: 90,
          position: 'relative'
        }}
      >
        <div
          style={{
            backgroundImage:
              'linear-gradient(rgba(255,255,255,0.07) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.07) 1px, transparent 1px)',
            backgroundSize: '28px 28px',
            inset: 0,
            position: 'absolute'
          }}
        />
      </div>

      <div style={{ padding: '0 28px 28px' }}>
        {/* Avatar floated above banner */}
        <motion.div
          initial={{ scale: 0.8, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ type: 'spring', stiffness: 260, damping: 20 }}
          style={{ marginTop: -40, marginBottom: 12 }}
        >
          <Avatar
            size={80}
            style={{
              background: palette.primaryColor,
              fontSize: 28,
              fontWeight: 700,
              border: `4px solid ${isDark ? '#242526' : '#ffffff'}`,
              boxShadow: `0 4px 20px ${palette.primaryColor}55`
            }}
          >
            {initials}
          </Avatar>
        </motion.div>

        {/* Name + role */}
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.1 }}
        >
          <Title level={4} style={{ margin: 0, lineHeight: 1.3 }}>
            {user.name || 'Operator'}
          </Title>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 6, flexWrap: 'wrap' }}>
            <Tag color={roleCfg.color} icon={roleCfg.icon} style={{ margin: 0 }}>
              {roleCfg.label}
            </Tag>
            <Badge
              status={user.emailVerified ? 'success' : 'warning'}
              text={
                <Text type="secondary" style={{ fontSize: 12 }}>
                  {user.emailVerified ? 'Verified' : 'Unverified'}
                </Text>
              }
            />
          </div>
        </motion.div>

        <Divider style={{ margin: '16px 0' }} />

        {/* Details */}
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.15 }}
        >
          <Row gutter={[12, 12]}>
            <Col span={24}>
              <div style={{ ...surfaceStyle, padding: '12px 16px' }}>
                <Descriptions size="small" column={1} colon={false} labelStyle={{ width: 120 }}>
                  <Descriptions.Item
                    label={<Text type="secondary"><MailOutlined /> Email</Text>}
                  >
                    <Text copyable>{user.email}</Text>
                  </Descriptions.Item>
                  <Descriptions.Item
                    label={<Text type="secondary"><SafetyCertificateOutlined /> Role</Text>}
                  >
                    {roleCfg.label}
                  </Descriptions.Item>
                  <Descriptions.Item
                    label={<Text type="secondary"><CalendarOutlined /> Joined</Text>}
                  >
                    {joinedDate}
                  </Descriptions.Item>
                  <Descriptions.Item
                    label={<Text type="secondary"><IdcardOutlined /> User ID</Text>}
                  >
                    <Text type="secondary" style={{ fontSize: 11, fontFamily: 'monospace' }}>
                      {user._id || user.id || '—'}
                    </Text>
                  </Descriptions.Item>
                </Descriptions>
              </div>
            </Col>
          </Row>
        </motion.div>
      </div>
    </Modal>
  );
}
