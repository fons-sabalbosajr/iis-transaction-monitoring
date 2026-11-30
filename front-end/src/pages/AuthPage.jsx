import {
  ArrowLeftOutlined,
  LockOutlined,
  LoginOutlined,
  MailOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
  UserOutlined
} from '@ant-design/icons';
import { Button, Form, Input, Typography } from 'antd';
import { motion } from 'framer-motion';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import Swal from 'sweetalert2';
import bgEmb from '../assets/bgemb.webp';
import emblogo from '../assets/emblogo.svg';
import VeraChat from '../components/vera/VeraChat.jsx';
import { AuthHolidayDecor, HolidayCardGarland, HolidayLogo } from '../components/holiday/HolidayDecor.jsx';
import { useHolidayOn } from '../components/holiday/useHolidayOn.js';
import { useAuth } from '../context/useAuth.js';
import { authApi, getApiMessage } from '../services/api.js';

const { Text } = Typography;

const RESEND_COOLDOWN = 60; // seconds

const pageCopy = {
  login: {
    title: 'Welcome!',
    subtitle: 'Access your secured IIS transaction command center.'
  },
  signup: {
    title: 'Create your account',
    subtitle: 'Provision a secured operator workspace for monitoring operations.'
  },
  forgot: {
    title: 'Recover password',
    subtitle: 'Receive a time-limited recovery code in your registered inbox.'
  },
  reset: {
    title: 'Reset password',
    subtitle: 'Enter the email recovery code and create a new secure password.'
  },
  verify: {
    title: 'Verify your email',
    subtitle: 'Enter the 6-digit code we sent to your inbox. It expires in 15 minutes.'
  }
};

// ── Inline email verification form ──────────────────────────────
function VerifyForm({ email, onBack }) {
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [resendLoading, setResendLoading] = useState(false);
  const [countdown, setCountdown] = useState(0);
  const timerRef = useRef(null);
  const { verifyEmail } = useAuth();
  const navigate = useNavigate();

  const startCooldown = () => {
    setCountdown(RESEND_COOLDOWN);
    timerRef.current = setInterval(() => {
      setCountdown((s) => {
        if (s <= 1) {
          clearInterval(timerRef.current);
          return 0;
        }
        return s - 1;
      });
    }, 1000);
  };

  useEffect(() => () => clearInterval(timerRef.current), []);

  const handleVerify = async () => {
    if (code.length !== 6) return;
    setLoading(true);
    try {
      await verifyEmail(email, code);
      await Swal.fire('Email verified!', 'Your secure workspace is now active.', 'success');
      navigate('/dashboard', { replace: true });
    } catch (error) {
      Swal.fire('Verification failed', getApiMessage(error), 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleResend = async () => {
    setResendLoading(true);
    try {
      const { data } = await authApi.resendVerification({ email });
      Swal.fire('Code sent', data.message || 'A new code was sent to your inbox.', 'success');
      startCooldown();
    } catch (error) {
      Swal.fire('Failed to resend', getApiMessage(error), 'error');
    } finally {
      setResendLoading(false);
    }
  };

  return (
    <>
      <p style={{ marginBottom: 16, color: 'var(--color-text-secondary, #888)' }}>
        Code sent to: <strong>{email}</strong>
      </p>
      <Input
        size="large"
        maxLength={6}
        value={code}
        onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
        placeholder="123456"
        style={{ letterSpacing: 12, fontSize: 22, textAlign: 'center', marginBottom: 16 }}
        onPressEnter={handleVerify}
        autoFocus
      />
      <Button type="primary" size="large" block loading={loading} disabled={code.length !== 6} onClick={handleVerify}>
        Verify &amp; sign in
      </Button>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 12, gap: 8 }}>
        <Button type="link" icon={<ArrowLeftOutlined />} onClick={onBack} style={{ padding: 0 }}>
          Go back
        </Button>
        <Button
          type="link"
          icon={<ReloadOutlined />}
          loading={resendLoading}
          disabled={countdown > 0}
          onClick={handleResend}
          style={{ padding: 0 }}
        >
          {countdown > 0 ? `Resend in ${countdown}s` : 'Resend code'}
        </Button>
      </div>
    </>
  );
}

export default function AuthPage({ mode }) {
  const [loading, setLoading] = useState(false);
  const [guestLoading, setGuestLoading] = useState(false);
  const [verifyState, setVerifyState] = useState(null); // { email } when verification needed
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  // Christmas decorations, Dec 1 – Jan 6, unless an admin switched them off.
  const holidayOn = useHolidayOn();
  const { login, loginGuest, register } = useAuth();

  const activeMode = verifyState ? 'verify' : mode;
  const copy = pageCopy[activeMode];

  const initialValues = useMemo(
    () => ({
      email: searchParams.get('email') || '',
      code: searchParams.get('code') || ''
    }),
    [searchParams]
  );

  const handleSubmit = async (values) => {
    setLoading(true);

    try {
      if (mode === 'login') {
        await login(values);
        navigate('/dashboard', { replace: true });
      }

      if (mode === 'signup') {
        const result = await register(values);
        if (result?.requiresVerification) {
          setVerifyState({ email: result.email });
          return;
        }
        if (result?.pendingApproval) {
          await Swal.fire('Account submitted', 'Your account is waiting for developer approval. You will receive an email once it is approved.', 'info');
          navigate('/login', { replace: true });
          return;
        }
        await Swal.fire('Account created', 'Your secure workspace is active.', 'success');
        navigate('/dashboard', { replace: true });
      }

      if (mode === 'forgot') {
        const { data } = await authApi.forgotPassword({ email: values.email });
        await Swal.fire('Recovery code sent', data.message, 'success');
        navigate(`/reset-password?email=${encodeURIComponent(values.email)}`);
      }

      if (mode === 'reset') {
        const { data } = await authApi.resetPassword(values);
        await Swal.fire('Password updated', data.message, 'success');
        navigate('/login');
      }
    } catch (error) {
      if (error.requiresVerification) {
        setVerifyState({ email: error.email });
        return;
      }
      if (error.pendingApproval) {
        Swal.fire('Waiting for approval', error.message || 'Your account is waiting for developer approval.', 'info');
        return;
      }
      Swal.fire('Request failed', getApiMessage(error), 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleGuestLogin = async () => {
    setGuestLoading(true);
    try {
      await loginGuest();
      navigate('/dashboard', { replace: true });
    } catch (error) {
      Swal.fire('Guest sign in failed', getApiMessage(error), 'error');
    } finally {
      setGuestLoading(false);
    }
  };

  return (
    <main className="auth-shell" style={{ backgroundImage: `url(${bgEmb})` }}>
      {/* ── full-screen animated background ── */}
      <div className="auth-bg" aria-hidden="true">
        <div className="bg-blob bg-blob-1" />
        <div className="bg-blob bg-blob-2" />
        <div className="bg-blob bg-blob-3" />
        <div className="bg-ring bg-ring-1" />
        <div className="bg-ring bg-ring-2" />
        <div className="bg-ring bg-ring-3" />
        <div className="bg-node bg-node-1" />
        <div className="bg-node bg-node-2" />
        <div className="bg-node bg-node-3" />
        <div className="bg-node bg-node-4" />
      </div>

      {/* Christmas decorations, Dec 1 – Jan 6, unless switched off. */}
      {holidayOn && <AuthHolidayDecor />}

      {/* ── centered floating card ── */}
      <div className="auth-overlay">
        <motion.div
          className={`auth-card${holidayOn ? ' holiday-card' : ''}`}
          key={activeMode}
          initial={{ opacity: 0, y: 32, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: 0.4, ease: 'easeOut' }}
        >
          {holidayOn && <HolidayCardGarland />}
          <div className="auth-card-logo">
            <HolidayLogo on={holidayOn}>
              <img src={emblogo} alt="EMBR3" className="auth-logo-img" />
            </HolidayLogo>
            <div className="auth-logo-name">
              <strong>EMBR3</strong>
              <span>IIS Monitoring System</span>
            </div>
          </div>
          <h1>{copy.title}</h1>
          <Text type="secondary">{copy.subtitle}</Text>

          {verifyState ? (
            <VerifyForm email={verifyState.email} onBack={() => setVerifyState(null)} />
          ) : (
            <Form layout="vertical" className="auth-form" initialValues={initialValues} onFinish={handleSubmit} requiredMark={false}>
              {mode === 'signup' && (
                <Form.Item name="name" label="Full name" rules={[{ required: true, min: 2, message: 'Enter your full name.' }]}>
                  <Input prefix={<UserOutlined />} placeholder="Operations Lead" size="large" autoComplete="name" />
                </Form.Item>
              )}

              <Form.Item name="email" label="Email address" rules={[{ required: true, type: 'email', message: 'Enter a valid email.' }]}>
                <Input prefix={<MailOutlined />} placeholder="name@company.com" size="large" autoComplete="email" />
              </Form.Item>

              {mode === 'reset' && (
                <Form.Item name="code" label="Recovery code" rules={[{ required: true, len: 6, message: 'Enter the 6-digit recovery code.' }]}>
                  <Input prefix={<SafetyCertificateOutlined />} maxLength={6} size="large" autoComplete="one-time-code" />
                </Form.Item>
              )}

              {(mode === 'login' || mode === 'signup' || mode === 'reset') && (
                <Form.Item
                  name="password"
                  label="Password"
                  rules={[
                    { required: true, message: 'Enter your password.' },
                    mode !== 'login'
                      ? {
                          pattern: /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{10,}$/,
                          message: 'Use 10+ characters with uppercase, lowercase, number, and symbol.'
                        }
                      : {}
                  ]}
                >
                  <Input.Password prefix={<LockOutlined />} placeholder="Secure password" size="large" autoComplete="current-password" />
                </Form.Item>
              )}

              <Button type="primary" htmlType="submit" icon={<LoginOutlined />} size="large" loading={loading} block>
                {mode === 'login' && 'Sign in'}
                {mode === 'signup' && 'Create account'}
                {mode === 'forgot' && 'Send recovery code'}
                {mode === 'reset' && 'Reset password'}
              </Button>

              {mode === 'login' && (
                <Button size="large" block icon={<UserOutlined />} loading={guestLoading} onClick={handleGuestLogin} className="guest-login-button">
                  Continue as Guest
                </Button>
              )}
            </Form>
          )}

          {!verifyState && (
            <div className="auth-links">
              {mode === 'login' && (
                <>
                  <Link to="/forgot-password">Forgot password?</Link>
                  <Link to="/signup">Create account</Link>
                </>
              )}
              {mode === 'signup' && <Link to="/login">Already have an account?</Link>}
              {(mode === 'forgot' || mode === 'reset') && (
                <Link to="/login">
                  <ArrowLeftOutlined /> Back to sign in
                </Link>
              )}
            </div>
          )}
        </motion.div>
      </div>

      {/* VERA on the auth pages, where a locked-out user needs help most and every
          other route is unreachable. The public variant sends no page snapshot and
          the server performs no account lookup, so it cannot confirm whether an
          address is registered. */}
      <VeraChat variant="public" />
    </main>
  );
}

