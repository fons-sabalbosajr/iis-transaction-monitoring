// VERA — the assistant widget.
//
// Two variants share this component:
//   • variant="app"    — inside the authenticated shell. Sends the current page
//                        name and a snapshot of the visible table/statistics, so
//                        VERA can answer about what the user is actually looking
//                        at. The server decides, from the session role, which
//                        knowledge base and which live figures apply.
//   • variant="public" — on the sign-in / recovery pages, with no session. Sends
//                        no page snapshot: there is no authenticated data on
//                        screen, and the server refuses account lookups outright.
//
// The transcript lives in component state only. It is deliberately not persisted:
// on the public pages a shared computer must not leak the previous visitor's
// questions, and in the app the conversation is context for one sitting.

import { CloseOutlined, ReloadOutlined, SendOutlined } from '@ant-design/icons';
import { Button, Input, Tooltip } from 'antd';
import { AnimatePresence, motion } from 'framer-motion';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { veraApi } from '../../services/api.js';
import ActionCard from './ActionCard.jsx';
import VeraFlameIcon from './VeraFlameIcon.jsx';
import { capturePageContext } from './pageContext.js';
import { renderAnswer } from './renderAnswer.jsx';
import './VeraChat.css';

const ROUTE_PAGES = {
  '/dashboard': { key: 'dashboard', label: 'Dashboard' },
  '/iis-monitoring': { key: 'iis-monitoring', label: 'IIS Monitoring' },
  '/iis-accounts': { key: 'iis-accounts', label: 'IIS Accounts' },
  '/iis-transactions': { key: 'iis-transactions', label: 'IIS Transactions' },
  '/iis-glitches': { key: 'iis-glitches', label: 'IIS Glitches' },
  '/settings': { key: 'settings', label: 'Settings' },
  '/developer': { key: 'developer', label: 'Developer Manager' },
  '/login': { key: 'login', label: 'Sign in' },
  '/admin': { key: 'login', label: 'Sign in' },
  '/signup': { key: 'signup', label: 'Create account' },
  '/forgot-password': { key: 'forgot', label: 'Recover password' },
  '/reset-password': { key: 'reset', label: 'Reset password' },
};

// Keep only the turns the server will actually use, and drop the greeting — it is
// scaffolding, not something the model should try to resolve a reference against.
const MAX_SENT_TURNS = 8;

export default function VeraChat({ variant = 'app' }) {
  const isPublic = variant === 'public';
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState(null);
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const listRef = useRef(null);
  const inputRef = useRef(null);

  const page = useMemo(() => ROUTE_PAGES[location.pathname] || { key: '', label: '' }, [location.pathname]);
  const maxChars = status?.maxInputChars || 1000;

  // Load the greeting and starters once the widget is first opened, rather than on
  // mount: the status call is pointless for the many sessions that never open it.
  useEffect(() => {
    if (!open || status) return;
    let mounted = true;
    (isPublic ? veraApi.publicStatus() : veraApi.status())
      .then(({ data }) => {
        if (!mounted) return;
        setStatus(data);
        setMessages([{ role: 'assistant', content: data.greeting, meta: 'greeting' }]);
      })
      .catch(() => {
        if (!mounted) return;
        setStatus({ enabled: false });
        setMessages([{
          role: 'assistant',
          content: 'I could not reach my service just now. Please try again in a moment.',
          meta: 'error',
        }]);
      });
    return () => { mounted = false; };
  }, [open, status, isPublic]);

  useEffect(() => {
    if (!open) return;
    const node = listRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [messages, open, busy]);

  useEffect(() => {
    if (open) window.setTimeout(() => inputRef.current?.focus(), 220);
  }, [open]);

  // Escape closes the panel — expected of any overlay, and the only way out on a
  // narrow screen where the launcher is behind the panel.
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => { if (event.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const send = useCallback(async (raw) => {
    const message = String(raw || '').trim().slice(0, maxChars);
    if (!message || busy) return;

    const history = messages
      .filter((entry) => entry.meta !== 'greeting' && entry.meta !== 'error')
      .slice(-MAX_SENT_TURNS)
      .map((entry) => ({ role: entry.role, content: entry.content }));

    setMessages((prev) => [...prev, { role: 'user', content: message }]);
    setDraft('');
    setBusy(true);

    try {
      const payload = { message, history, page: page.key };
      if (!isPublic) {
        // Only attached when the page actually has something to read; the server
        // ignores it unless the question is about on-screen data.
        const context = capturePageContext(page.label);
        if (context) payload.pageContext = context;
      }
      const { data } = await (isPublic ? veraApi.publicChat(payload) : veraApi.chat(payload));
      setMessages((prev) => [...prev, {
        role: 'assistant',
        content: data.ok ? data.answer : data.message,
        meta: data.ok ? (data.degraded ? 'degraded' : data.source) : 'error',
        // Proposals, not applied changes. Each renders as a card the user
        // confirms; the server has written nothing at this point.
        actions: data.ok ? (data.actions || []) : [],
      }]);
    } catch (error) {
      const fallback = error?.response?.data?.message
        || 'I could not reach my service. Please try again in a moment.';
      setMessages((prev) => [...prev, { role: 'assistant', content: fallback, meta: 'error' }]);
    } finally {
      setBusy(false);
    }
  }, [busy, isPublic, maxChars, messages, page.key, page.label]);

  const reset = () => {
    setMessages(status?.greeting ? [{ role: 'assistant', content: status.greeting, meta: 'greeting' }] : []);
    setDraft('');
  };

  const showStarters = messages.filter((entry) => entry.role === 'user').length === 0;

  return (
    <>
      <AnimatePresence>
        {open && (
          <motion.section
            className={`vera-panel ${isPublic ? 'is-public' : ''}`}
            role="dialog"
            aria-label="VERA assistant"
            initial={{ opacity: 0, y: 18, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.98 }}
            transition={{ duration: 0.18, ease: 'easeOut' }}
          >
            <header className="vera-head">
              <div className="vera-head-id">
                {/* White disc: the flame is itself a blue→teal→green gradient, so
                    on the navy header it would all but disappear. */}
                <span className="vera-mark"><VeraFlameIcon size={22} /></span>
                <div>
                  <strong>VERA</strong>
                  <small>
                    <span className={`vera-status-dot ${status?.mode === 'model' ? 'online' : 'lite'}`} />
                    {status?.enabled === false
                      ? 'Unavailable'
                      : page.label
                        ? `Assisting on ${page.label}`
                        : 'Virtual Environmental Response Assistant'}
                  </small>
                </div>
              </div>
              <div className="vera-head-actions">
                <Tooltip title="Start over">
                  <Button type="text" size="small" icon={<ReloadOutlined />} onClick={reset} aria-label="Start over" />
                </Tooltip>
                <Button type="text" size="small" icon={<CloseOutlined />} onClick={() => setOpen(false)} aria-label="Close VERA" />
              </div>
            </header>

            <div className="vera-log" ref={listRef}>
              {messages.map((entry, index) => (
                <div
                  key={index}
                  className={`vera-msg is-${entry.role}${entry.meta === 'error' ? ' is-error' : ''}`}
                >
                  <div className="vera-bubble">
                    {entry.role === 'assistant' ? renderAnswer(entry.content) : <p>{entry.content}</p>}
                  </div>
                  {entry.actions?.length > 0 && (
                    <div className="vera-actions">
                      <span className="vera-actions-head">
                        {entry.actions.length} proposed fix{entry.actions.length === 1 ? '' : 'es'} — review each before applying
                      </span>
                      {entry.actions.map((action) => (
                        <ActionCard
                          key={`${action.type}-${action.receiverName}`}
                          action={action}
                          onApplied={(result) => setMessages((prev) => [...prev, {
                            role: 'assistant',
                            meta: 'applied',
                            content: `Done — ${result.message} The monitoring figures will pick this up on the next refresh.`,
                          }])}
                        />
                      ))}
                    </div>
                  )}
                  {entry.meta === 'degraded' && (
                    <span className="vera-note">Answered from the help library — the AI service was unreachable.</span>
                  )}
                </div>
              ))}

              {busy && (
                <div className="vera-msg is-assistant">
                  <div className="vera-bubble vera-typing" aria-label="VERA is thinking">
                    <span className="vera-thinking-flame"><VeraFlameIcon size={16} /></span>
                    <i /><i /><i />
                  </div>
                </div>
              )}

              {showStarters && status?.starterQuestions?.length > 0 && (
                <div className="vera-starters">
                  {status.starterQuestions.map((question) => (
                    <button type="button" key={question} onClick={() => send(question)} disabled={busy}>
                      {question}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <footer className="vera-compose">
              <Input.TextArea
                ref={inputRef}
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onPressEnter={(event) => {
                  if (event.shiftKey) return;
                  event.preventDefault();
                  send(draft);
                }}
                placeholder={isPublic ? 'Ask about getting into your account…' : 'Ask about this page, a figure, or a workflow…'}
                autoSize={{ minRows: 1, maxRows: 4 }}
                maxLength={maxChars}
                disabled={busy || status?.enabled === false}
              />
              <Button
                type="primary"
                shape="circle"
                icon={<SendOutlined />}
                loading={busy}
                disabled={!draft.trim() || status?.enabled === false}
                onClick={() => send(draft)}
                aria-label="Send to VERA"
              />
            </footer>
            <p className="vera-disclaimer">
              VERA never asks for your password or a recovery code. Verify anything critical against the source record.
            </p>
          </motion.section>
        )}
      </AnimatePresence>

      <motion.button
        type="button"
        className={`vera-launcher ${open ? 'is-open' : ''}`}
        onClick={() => setOpen((value) => !value)}
        whileHover={{ scale: 1.06 }}
        whileTap={{ scale: 0.94 }}
        aria-label={open ? 'Close VERA assistant' : 'Ask VERA'}
      >
        {open
          ? <CloseOutlined />
          : <span className="vera-launcher-icon"><VeraFlameIcon size={24} /></span>}
        {!open && <span className="vera-launcher-label">Ask VERA</span>}
      </motion.button>
    </>
  );
}
