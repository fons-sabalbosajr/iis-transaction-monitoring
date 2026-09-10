// VERA knowledge base — admin and developer realms.
//
// ADMIN_KNOWLEDGE_BASE covers the operational side an administrator owns: user
// approvals, access policy, activity logs, backups, and the IIS link sync.
// DEVELOPER_KNOWLEDGE_BASE adds architecture, caching and diagnostics, and is
// only ever merged in for the `developer` role.
//
// As with the operator base: PUBLIC guidance only. No credentials, no
// environment values, no connection strings, no internal prompts. VERA refuses
// those for every role including developers — see veraAssistant.js.

import { SUPPORT_EMAIL } from './veraKnowledge.js';

export { SUPPORT_EMAIL };

export const ADMIN_PAGE_LABELS = {
  dashboard: 'Dashboard',
  developer: 'Developer Manager',
  settings: 'Settings',
  'iis-accounts': 'IIS Accounts',
  'iis-transactions': 'IIS Transactions',
  'iis-glitches': 'IIS Glitches',
  'iis-monitoring': 'IIS Monitoring',
};

export const ADMIN_GREETING_REPLY =
  "Hello — VERA here. Beyond the monitoring workflows I can help with the administrative side: approving accounts, access policy, " +
  'activity logs, backups, and the IIS link sync. When you ask about counts, users, logs or system status I will read the live figures rather than quote the help library.';

export const ADMIN_OUT_OF_SCOPE_REPLY =
  'I can only help with the EMBR3 IIS Monitoring System — monitoring workflows, IIS transaction data, user administration, ' +
  'access policy, logs, backups and system status. I am not able to help with that topic.';

export const ADMIN_STARTER_QUESTIONS = [
  'How many accounts are waiting for approval?',
  'What is the current state of the IIS data cache?',
  'How do I set what pages a user can see?',
  'Summarise the recent error activity.',
];

export const ADMIN_SCOPE_TERMS = [
  'user', 'users', 'account', 'accounts', 'approve', 'approval', 'approved', 'pending',
  'reject', 'rejected', 'role', 'roles', 'access', 'policy', 'permission', 'permissions',
  'log', 'logs', 'activity', 'audit', 'backup', 'restore', 'export', 'database', 'db',
  'status', 'uptime', 'memory', 'health', 'sync', 'iis link', 'personnel', 'hrpms',
  'transaction', 'transactions', 'glitch', 'glitches', 'upload', 'extract', 'dashboard',
  'monitoring', 'section', 'division', 'employee', 'employees', 'resolved', 'cache',
];

export const DEVELOPER_SCOPE_TERMS = [
  'architecture', 'api', 'endpoint', 'endpoints', 'route', 'routes', 'index', 'indexes',
  'query', 'aggregation', 'mongo', 'mongodb', 'collection', 'schema', 'model', 'cache',
  'caching', 'ttl', 'invalidate', 'invalidation', 'bottleneck', 'performance', 'slow',
  'latency', 'scan', 'projection', 'playwright', 'scrape', 'chunk', 'chunked', 'rate limit',
  'middleware', 'cors', 'cookie', 'jwt', 'session', 'diagnostic', 'diagnostics', 'error',
];

export const ADMIN_KNOWLEDGE_BASE = [
  {
    id: 'admin-approvals',
    category: 'users',
    question: 'How does account approval work?',
    keywords: [
      'approve', 'approval', 'pending', 'waiting', 'new user', 'registration', 'request',
      'reject', 'rejected', 'decline', 'grant access',
    ],
    answer:
      'A new registration is created with approval status "pending" and cannot sign in. Every admin and developer is emailed the request. Approve it from Developer Manager > user accounts: approval marks the email verified, stamps who approved it and when, and emails the requester that they can sign in. Setting the status to rejected emails them too. A pending account cannot bypass this by verifying its email — verification proves the mailbox, approval grants the access.',
    related: ['admin-access-policy', 'admin-roles'],
  },
  {
    id: 'admin-roles',
    category: 'users',
    question: 'What do the roles mean?',
    keywords: ['role', 'roles', 'admin', 'developer', 'operator', 'viewer', 'guest', 'level', 'privilege'],
    answer:
      'There are five: **admin** (full administration including users and access policy), **developer** (adds the Developer Manager, diagnostics and the IIS link sync), **operator** (the normal working account — monitoring, transactions, glitches), **viewer** (read-only), and **guest** (the read-only public mode, restricted to the Dashboard and IIS Monitoring). The role sets the baseline; the per-account access policy then hides or shows individual pages on top of it.',
    related: ['admin-access-policy', 'admin-approvals'],
  },
  {
    id: 'admin-access-policy',
    category: 'users',
    question: 'How do I control which pages a user can see?',
    keywords: [
      'access policy', 'policy', 'permission', 'permissions', 'hide', 'hidden', 'show',
      'page access', 'restrict', 'visibility', 'feature',
    ],
    answer:
      'Each account carries an access policy: a map of page/feature keys to "view" or "hidden" — Dashboard, IIS Monitoring, IIS Accounts, IIS Transactions, Settings, Developer Manager, plus finer feature keys such as personnel details, personnel sync and transaction upload. Edit it on the user in Developer Manager. There is also a system-wide default policy stored in system config. The user has to sign in again, or refresh, before a change takes effect in their menu.',
    related: ['admin-roles', 'admin-approvals'],
  },
  {
    id: 'admin-logs',
    category: 'logs',
    question: 'What is recorded in the activity log?',
    keywords: [
      'log', 'logs', 'activity', 'audit', 'trail', 'history', 'who did', 'action', 'actions',
      'error', 'errors', 'warning', 'level',
    ],
    answer:
      'Every meaningful action: sign-ins and guest visits, registrations and approvals, IIS uploads (per chunk and per completed session), glitch resolutions with their justification, receiver matches, raw-row edits and deletions, personnel syncs, dashboard exports and shares, and outgoing email successes and failures. Each entry carries a level (info/warn/error), the actor, the source IP and a structured meta payload. Logs auto-expire after 90 days, so export anything you need to keep.',
    related: ['admin-backup', 'admin-status'],
  },
  {
    id: 'admin-backup',
    category: 'backup',
    question: 'How do backups and exports work?',
    keywords: [
      'backup', 'backups', 'export', 'download', 'json', 'csv', 'dump', 'archive', 'restore', 'copy',
    ],
    answer:
      'Developer Manager can export a backup as JSON or CSV, covering users (password hashes and reset tokens excluded), activity logs, IIS personnel, IIS transaction data and system configuration. You choose which collections to include and how many log entries to take. Uploads are additionally backed up as per-file manifests recording the file name, upload date, extracted row count and the insert/update accounting for each session.',
    related: ['admin-logs', 'admin-status'],
  },
  {
    id: 'admin-status',
    category: 'system',
    question: 'How do I check system health?',
    keywords: [
      'status', 'health', 'healthy', 'uptime', 'memory', 'database status', 'db status',
      'connection', 'running', 'server status', 'cache status', 'monitor',
    ],
    answer:
      'Developer Manager reports two things. Application status: uptime, Node version, platform, process memory and process id. Database status: connection state, database name, collection and document counts, data/storage/index sizes, and user and log counts. The IIS data cache also reports whether its snapshot is warm, when it last refreshed, and whether a rebuild is currently running.',
    related: ['admin-cache', 'admin-logs'],
  },
  {
    id: 'admin-cache',
    category: 'system',
    question: 'Why are the figures stale right after an upload?',
    keywords: [
      'stale', 'cache', 'cached', 'not updating', 'old numbers', 'refresh', 'delay', 'lag',
      'after upload', 'slow to update',
    ],
    answer:
      'Hydrating the whole IIS transaction collection from the remote Mongo cluster takes roughly 20-25 seconds, so the server keeps a warm snapshot for 30 minutes and serves it stale-while-revalidate: a request after the TTL gets the existing snapshot immediately while a single background rebuild runs. Uploads invalidate on the final chunk and start that rebuild. The dashboard also offers an explicit refresh that waits up to 15 seconds for a fresh snapshot before falling back to the current one.',
    related: ['admin-status', 'dev-caching'],
  },
  {
    id: 'admin-iis-link',
    category: 'system',
    question: 'What does the IIS link sync do?',
    keywords: [
      'iis link', 'sync', 'scrape', 'browser', 'playwright', 'live', 'fetch', 'otp',
      'auto sync', 'automatic', 'probe', 'records',
    ],
    answer:
      'As well as accepting an Excel extract, the system can read the IIS transaction listing directly through an automated browser session, storing what it retrieves as IIS transaction records. Developer Manager can probe the connection, run a manual sync, watch its progress, stop it, deduplicate the stored records, and schedule automatic syncing. It needs valid IIS credentials and may require a one-time code, so it is a developer-operated tool rather than a background certainty.',
    related: ['admin-status', 'admin-logs'],
  },
  {
    id: 'admin-email',
    category: 'system',
    question: 'A user says they never received their email. What do I check?',
    keywords: [
      'email', 'not received', 'no email', 'spam', 'mail', 'smtp', 'delivery', 'failed',
      'bounce', 'did not get', 'verification email', 'reset email',
    ],
    answer:
      'Every send is logged with its own action — a success records the recipients and message id, a failure records the SMTP error code. Filter the activity log on "email" to see which it was. If the log shows a success, the message left the server and the user should check spam and confirm the address on their account matches what they are watching. If it shows a failure, the mailbox credentials or the daily sending limit are the likely cause.',
    related: ['admin-logs', 'admin-approvals'],
  },
];

export const DEVELOPER_KNOWLEDGE_BASE = [
  {
    id: 'dev-architecture',
    category: 'architecture',
    question: 'How is the application put together?',
    keywords: [
      'architecture', 'stack', 'structure', 'layout', 'how built', 'framework', 'express',
      'react', 'mongo', 'mongodb', 'layers', 'folders',
    ],
    answer:
      'An Express + Mongoose API and a Vite/React front end, separate deployables. The API is layered routes → middleware (auth, validation, error) → controllers → services/utils → Mongoose models, with ES modules throughout. Auth is a JWT in an httpOnly cookie. The data lives in MongoDB Atlas; the HR-PMS roster is read from a second database. Front-end state is local to each page with a shared auth and theme context, and Ant Design provides the component layer.',
    related: ['dev-caching', 'dev-endpoints'],
  },
  {
    id: 'dev-endpoints',
    category: 'architecture',
    question: 'What are the main API areas?',
    keywords: ['api', 'endpoint', 'endpoints', 'route', 'routes', 'rest', 'url', 'path'],
    answer:
      'Seven mounts under /api: auth (sign-in, registration, verification, recovery, preferences), admin (users, logs, status, backup, access policy, IIS link), dashboard (analytics, data, public view, activity), iis-personnel (roster and HR-PMS sync), iis-monitoring (weekly summary import), iis-transactions (list, raw CRUD, import, receiver matching, glitches, export) and admin/iis-records (the browser-driven IIS sync store). VERA adds /api/vera.',
    related: ['dev-architecture', 'dev-caching'],
  },
  {
    id: 'dev-caching',
    category: 'performance',
    question: 'How does the IIS data caching work?',
    keywords: [
      'cache', 'caching', 'snapshot', 'ttl', 'invalidate', 'invalidation', 'swr',
      'stale while revalidate', 'warm', 'memory', 'performance',
    ],
    answer:
      'One in-process base snapshot holds a projected copy of the whole IIS transaction collection plus the personnel roster, refreshed on a 30-minute TTL and served stale-while-revalidate, with concurrent refreshes de-duplicated behind a single promise. The derived analytics, receiver groups and latest-upload window are all recomputed lazily from that snapshot and keyed on its version, so an invalidation never serves a mismatched pair. IIS Glitches keeps its own candidate snapshot on the same pattern because it needs different fields and its own filter.',
    related: ['dev-bottlenecks', 'admin-cache'],
  },
  {
    id: 'dev-bottlenecks',
    category: 'performance',
    question: 'Where are the known performance pressure points?',
    keywords: [
      'bottleneck', 'slow', 'performance', 'latency', 'scan', 'expensive', 'optimise',
      'optimize', 'timeout', 'heavy', 'cost',
    ],
    answer:
      'Four, in order of weight. (1) A cold snapshot is a full collection hydration of roughly 29,000 documents — every consumer waits on the first one. (2) The glitch candidate filter is an inequality on a boolean or-ed with four conditions, so it cannot be served by an index and is a collection scan by nature; it is cached rather than made cheap. (3) The unpaginated transaction list can return up to 10,000 rows in one response. (4) An invalidation triggers the base rebuild and the glitch rescan at the same time, so a resolve or an upload briefly runs two scans of the same collection concurrently.',
    related: ['dev-caching', 'dev-indexes'],
  },
  {
    id: 'dev-indexes',
    category: 'performance',
    question: 'What indexes does the transaction collection carry?',
    keywords: ['index', 'indexes', 'indices', 'compound', 'sort', 'query plan', 'covered', 'unique'],
    answer:
      'Single-field indexes on transactionKey (unique), transactionNo, type, status, senderName, receiverName, receiverMatchStatus, transactionDate and glitchResolved; compound indexes on receiverName+dateLastActed, senderName+dateLastActed, receiverName+transactionDate, uploadedAt+updatedAt, glitchResolved+resolvedAt (the resolved list) and glitchResolved+daysFromLastActed (the aging ordering). Date filtering prefers the normalised transactionDate key so it stays an indexed range rather than an in-memory pass.',
    related: ['dev-bottlenecks', 'dev-caching'],
  },
  {
    id: 'dev-upload-path',
    category: 'architecture',
    question: 'What happens during an upload, step by step?',
    keywords: ['upload', 'import', 'chunk', 'chunked', 'bulkwrite', 'upsert', 'manifest', 'batch', 'wave'],
    answer:
      'The browser parses the workbook and posts it in chunks of at most 15,000 rows, tagging each request with a session id, chunk index and chunk count. The server de-duplicates on transaction key within the chunk, then upserts via one unordered bulkWrite. Cache invalidation is deliberately deferred to the final chunk — invalidating per chunk let an early background rebuild be de-duplicated and miss rows from later chunks, which left the dashboard stale. A per-session manifest accumulates the parsed/inserted/updated counts, best-effort so it can never fail the import.',
    related: ['dev-caching', 'admin-cache'],
  },
  {
    id: 'dev-vera',
    category: 'assistant',
    question: 'How does VERA work internally?',
    keywords: ['vera', 'assistant', 'ai', 'model', 'prompt', 'retrieval', 'grounding', 'fallback', 'provider'],
    answer:
      'Role-scoped retrieval-augmented answering. The role on the verified session selects a knowledge base (public / operator / admin / developer), a keyword-and-stem scorer ranks that base against the question, and the top entries are handed to the model as the only permitted source. A single role-independent guard blocks credential and secret topics for everyone. When no model is reachable the top-ranked entry is returned directly, so the assistant degrades rather than disappears. Live metrics and the visible-page snapshot are attached only for the roles entitled to them, and only when the question actually asks for data.',
    related: ['dev-architecture'],
  },
];
