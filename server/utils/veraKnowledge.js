// VERA knowledge base — the operator/viewer realm of the EMBR3 IIS Monitoring
// System.
//
// Every entry here is PUBLIC workflow guidance. It carries no credentials, no
// environment values, no internal prompts and no live record data — VERA answers
// strictly from this material (grounding), so it has to stay in step with the
// real monitoring workflow: the weekly IIS extract, receiver-to-HR-PMS matching,
// aging thresholds, and the glitch resolution rules.
//
// Shape of each entry:
//   { id, category, question, keywords: [], answer, related: [ids] }
//
// `keywords` drive the retrieval scorer in veraAssistant.js and the rule-based
// fallback used whenever no model is reachable.

import { env } from '../config/env.js';

export const ASSISTANT_NAME = 'VERA';
export const ASSISTANT_FULL_NAME = 'Virtual Environmental Response Assistant';
export const SUPPORT_EMAIL = env.supportEmail;

// Human-friendly labels for the sections VERA can be made page-aware about.
export const PAGE_LABELS = {
  dashboard: 'Dashboard',
  'iis-monitoring': 'IIS Monitoring',
  iismonitoring: 'IIS Monitoring',
  'table-manager': 'IIS Monitoring',
  'iis-accounts': 'IIS Accounts',
  iisaccounts: 'IIS Accounts',
  'iis-transactions': 'IIS Transactions',
  iistransactions: 'IIS Transactions',
  'iis-glitches': 'IIS Glitches',
  iisglitches: 'IIS Glitches',
  settings: 'Settings',
  developer: 'Developer Manager',
  'public-dashboard': 'Public Dashboard',
};

export const GREETING_REPLY =
  `Hello — I'm ${ASSISTANT_NAME}, the assistant for the EMBR3 IIS Monitoring System. ` +
  'I can explain what the dashboard figures mean, how the weekly IIS extract is uploaded, why an employee is flagged in IIS Glitches, ' +
  'and how receiver names are matched to HR-PMS accounts. What would you like to know?';

export const OUT_OF_SCOPE_REPLY =
  'I can only help with the EMBR3 IIS Monitoring System — the dashboard, the IIS transaction extract, per-employee monitoring, ' +
  'receiver matching, and the IIS Glitches workflow. I am not able to help with that topic.';

export const CANNOT_VERIFY_REPLY =
  "I don't have anything in my help library that covers that, so I would rather not guess. " +
  `Try the page most likely to hold it, or ask an administrator at ${SUPPORT_EMAIL}.`;

export const STARTER_QUESTIONS = [
  'Which receiver names are unmatched, and who should they be?',
  'Who has the highest average processing days right now?',
  'Which section has the most pending work?',
  'What does "average days from last acted" mean?',
];

export const KNOWLEDGE_BASE = [
  /* ── Dashboard & figures ─────────────────────────────────────── */
  {
    id: 'dashboard-totals',
    category: 'dashboard',
    question: 'What do the dashboard totals show?',
    keywords: [
      'dashboard', 'total', 'totals', 'count', 'counts', 'summary', 'figure', 'figures',
      'statistic', 'statistics', 'number of transactions', 'overview', 'card', 'cards',
    ],
    answer:
      'The Dashboard reports the most recent IIS extract that was uploaded, not a live query against IIS. The headline total is the number of transaction rows in the latest upload wave — every file uploaded within the same two-hour window counts as one wave. Alongside it you get the monthly trend, the average days from last acted, the breakdown by section, and the breakdown by document type. Transactions that have been resolved in IIS Glitches are still counted in the raw upload total but are removed from the pending/aging figures.',
    related: ['average-days', 'upload-extract', 'latest-vs-workbook'],
  },
  {
    id: 'average-days',
    category: 'dashboard',
    question: 'What does "average days from last acted" mean?',
    keywords: [
      'average days', 'avg days', 'days from last acted', 'aging', 'ageing', 'processing time',
      'processing days', 'how long', 'turnaround', 'dateLastActed', 'last acted',
    ],
    answer:
      'It is the average number of days each of an employee\'s transactions has been sitting since it was last acted on. The system takes the "Days From Last Acted" value in the IIS extract where the source provides one, and otherwise computes the age from the Date Last Acted (falling back to Date Started). A high average usually means old transactions are still open on the account rather than that recent work is slow — that is exactly the pattern IIS Glitches is built to separate out.',
    related: ['glitch-why-flagged', 'glitch-types', 'dashboard-totals'],
  },
  {
    id: 'latest-vs-workbook',
    category: 'dashboard',
    question: 'Why do the dashboard numbers differ from the summary workbook?',
    keywords: [
      'differ', 'different', 'mismatch', 'not matching', 'workbook', 'summary.xlsx', 'excel',
      'source', 'discrepancy', 'wrong number', 'wrong total', 'does not match',
    ],
    answer:
      'Two sources can feed the monitoring figures: the uploaded raw IIS extract and the weekly summary workbook. The system uses whichever is genuinely newer — if the uploaded extract contains transactions dated after the workbook snapshot, the upload wins; otherwise the workbook does. A gap between the two usually means one of them has not been refreshed. Check the upload date shown on the Dashboard, and re-upload the current extract if it is behind.',
    related: ['upload-extract', 'dashboard-totals'],
  },

  /* ── The IIS extract ─────────────────────────────────────────── */
  {
    id: 'upload-extract',
    category: 'transactions',
    question: 'How do I upload the weekly IIS extract?',
    keywords: [
      'upload', 'import', 'excel', 'xlsx', 'extract', 'weekly', 'file', 'spreadsheet',
      'how to upload', 'add data', 'new data', 'refresh data',
    ],
    answer:
      'Open IIS Transactions and use the upload action. Pick the exported IIS Excel file; the browser parses it, then sends it to the server in chunks (up to 15,000 rows per request). Rows are matched on their transaction key, so re-uploading a file updates the existing rows instead of duplicating them. When the last chunk lands, the dashboard and monitoring caches refresh automatically — allow a moment for the totals to catch up on a large file.',
    related: ['upload-duplicates', 'dashboard-totals', 'transaction-fields'],
  },
  {
    id: 'upload-duplicates',
    category: 'transactions',
    question: 'What happens if I upload the same file twice?',
    keywords: [
      'duplicate', 'duplicates', 'twice', 'again', 're-upload', 'reupload', 'overwrite',
      'double', 'same file', 'repeat upload',
    ],
    answer:
      'Nothing is duplicated. Every row carries a transaction key, and an upload updates the row with that key if it already exists and inserts it only if it does not. The upload summary reports inserted, updated and skipped counts so you can confirm. A re-upload does re-stamp the upload timestamp, which moves those rows into the newest upload wave.',
    related: ['upload-extract', 'dashboard-totals'],
  },
  {
    id: 'transaction-fields',
    category: 'transactions',
    question: 'What does each transaction field mean?',
    keywords: [
      'field', 'fields', 'column', 'columns', 'meaning', 'header', 'headers',
      'transaction no', 'subject', 'sender', 'receiver', 'working days', 'date started',
    ],
    answer:
      'Transaction No. is the IIS reference. Company Name and Subject describe the document. Type is the document type and Status is its IIS state. Sender and Receiver are the routing endpoints — the Receiver is the employee the transaction is currently sitting with, and monitoring is built around them. Date Started is when the transaction entered IIS, Date Last Acted is the last recorded action, Working Days counts the elapsed working days, and Days From Last Acted is the aging value the monitoring figures use.',
    related: ['average-days', 'receiver-matching'],
  },

  /* ── Receiver ↔ HR-PMS matching ──────────────────────────────── */
  {
    id: 'receiver-matching',
    category: 'matching',
    question: 'How are receiver names matched to employees?',
    keywords: [
      'match', 'matching', 'matched', 'receiver', 'employee', 'personnel', 'hrpms', 'hr-pms',
      'link', 'linked', 'account', 'name matching', 'who is',
    ],
    answer:
      'IIS records a receiver as free text, so the system matches that name against the HR-PMS personnel roster. Matching normalises the name, drops suffixes such as Jr/Sr/III and lone middle initials, and compares the significant first and last name tokens. A confident hit is marked "matched"; a plausible but uncertain hit is marked "needs review"; no hit at all is "unmatched". Only matched receivers roll up correctly into per-employee and per-section figures.',
    related: ['needs-review', 'fix-matching', 'glitch-types'],
  },
  {
    id: 'needs-review',
    category: 'matching',
    question: 'What does "needs review" mean on a receiver?',
    keywords: [
      'needs review', 'review', 'unmatched', 'unverified', 'not linked', 'uncertain',
      'confidence', 'flag', 'question mark',
    ],
    answer:
      'It means the receiver name in the IIS extract resembles an HR-PMS employee but not closely enough to link automatically — usually a spelling variant, a married name, a missing middle initial, or two employees with similar names. Those transactions are excluded from confident per-employee reporting until someone confirms the link, and they also raise an "Employee mismatch" glitch.',
    related: ['fix-matching', 'receiver-matching', 'glitch-types'],
  },
  {
    id: 'fix-matching',
    category: 'matching',
    question: 'How do I link an unmatched receiver name to the right employee?',
    keywords: [
      'fix', 'correct', 'assign', 'link', 'resolve match', 'map', 'set employee',
      'wrong employee', 'reassign', 'match receiver', 'unmatched', 'unlink',
    ],
    answer:
      'Two ways. Ask me — say "which receivers are unmatched?" and I will read the live list, rank the HR-PMS employees each name could be, and show you a card per name; you pick the employee and click Apply, and I tell you exactly how many transactions the click will move. Or do it by hand on IIS Accounts (or the receiver group on IIS Monitoring): find the unmatched or needs-review name and match it to the correct employee. Either route applies the link to every transaction carrying that receiver name, not just the one in front of you, and refreshes the monitoring figures afterwards. If the employee is missing from the roster entirely, run the HR-PMS sync first.',
    related: ['vera-fix-matching', 'needs-review', 'receiver-matching', 'hrpms-sync'],
  },
  {
    id: 'vera-fix-matching',
    category: 'matching',
    question: 'Can VERA fix the unmatched names for me?',
    keywords: [
      'can you fix', 'fix it', 'do it for me', 'automatically', 'auto', 'apply', 'vera fix',
      'you fix', 'resolve for me', 'bulk fix', 'all of them', 'just do it',
    ],
    answer:
      'I can find them, rank the candidates and prepare the fix — but I do not apply anything on my own, by design. For each unmatched receiver I show a card with the ranked HR-PMS candidates, each one\'s confidence and why it scored that way, every IIS spelling that will be updated, and how many transactions the change touches. You choose the employee and click Apply. When the top two candidates score within a few points of each other I say so and mark it too close to call, because applying the wrong link silently moves someone else\'s workload onto an innocent account — and that is far harder to notice than an unmatched name. You need transaction edit rights to see the Apply button at all, and every application is recorded in the activity log against your name.',
    related: ['fix-matching', 'needs-review', 'about-vera'],
  },
  {
    id: 'hrpms-sync',
    category: 'matching',
    question: 'What does the HR-PMS sync do?',
    keywords: [
      'hrpms', 'hr-pms', 'sync', 'synchronise', 'synchronize', 'roster', 'personnel',
      'employee list', 'import employees', 'division', 'section',
    ],
    answer:
      'The sync pulls the employee roster from the HR-PMS database into IIS Accounts: name, EMB ID, division, section, employment type and employment status. Those fields drive name matching, the per-section breakdown, and the resigned-employee views. Run it whenever staff join, leave, or move section — stale roster data shows up as unmatched receivers and as transactions still attached to people who have left.',
    related: ['fix-matching', 'resigned-cos'],
  },
  {
    id: 'resigned-cos',
    category: 'matching',
    question: 'Why do resigned employees still have transactions?',
    keywords: [
      'resigned', 'left', 'former', 'cos', 'contract of service', 'separated', 'inactive',
      'no longer', 'former employee', 'still assigned',
    ],
    answer:
      'IIS does not reassign a transaction when the receiver leaves, so it stays on their name until someone acts on it. The system flags these using the HR-PMS employment status and type — a resigned Contract of Service employee with open transactions is exactly the pattern the resigned filter on IIS Glitches surfaces. Those transactions need reassigning in IIS itself; resolving them here records the decision and removes them from the active aging figures.',
    related: ['glitch-resolve', 'hrpms-sync', 'glitch-why-flagged'],
  },

  /* ── IIS Glitches ────────────────────────────────────────────── */
  {
    id: 'glitch-why-flagged',
    category: 'glitches',
    question: 'Why is an employee flagged in IIS Glitches?',
    keywords: [
      'flagged', 'flag', 'glitch', 'glitches', 'why', 'appears', 'listed', 'shown',
      'threshold', 'criteria', 'flagged employee',
    ],
    answer:
      'An employee appears when two things are both true: their average processing time is at or above the average-days threshold (60 days by default), and they still have at least one affected transaction. "Affected" means a transaction that either triggers one of the glitch types or has been ageing past the aging threshold (90 days by default). Both thresholds are adjustable in the page filters, so a shorter threshold widens the list.',
    related: ['glitch-types', 'glitch-resolve', 'average-days'],
  },
  {
    id: 'glitch-types',
    category: 'glitches',
    question: 'What do the glitch types mean?',
    keywords: [
      'type', 'types', 'category', 'invalid date', 'extreme aging', 'stale', 'stale open',
      'mismatch', 'missing status', 'no status', 'label', 'kind',
    ],
    answer:
      'There are five. **Invalid / missing date** — the transaction has no readable date, so it cannot sit in any monitoring window. **Extreme aging** — open for more than 365 days, which by itself drags the employee average up. **Stale open transaction** — still in an open status past the aging threshold. **Employee mismatch** — the receiver name is not confidently linked to an HR-PMS account. **Missing status** — no status value at all. One transaction can only carry one type; the first matching rule in that order wins.',
    related: ['glitch-why-flagged', 'glitch-resolve', 'needs-review'],
  },
  {
    id: 'glitch-resolve',
    category: 'glitches',
    question: 'How do I resolve a glitch, and what does resolving actually do?',
    keywords: [
      'resolve', 'resolving', 'close', 'clear', 'fix glitch', 'justification', 'mark resolved',
      'resolution', 'action', 'bulk resolve', 'select several',
    ],
    answer:
      'Expand the flagged employee, tick the transactions you are resolving, and supply a justification of at least five characters — it is mandatory and stored on the audit trail. You can resolve one transaction or up to 500 at once. Resolving sets the transaction to the resolved status you choose (Closed by default), records who resolved it and when, keeps the previous status, and drops the row out of the active glitch, pending and aging calculations. The row itself is never deleted, and the full history stays visible under Resolved IIS Transactions.',
    related: ['glitch-undo', 'glitch-why-flagged', 'glitch-export'],
  },
  {
    id: 'glitch-undo',
    category: 'glitches',
    question: 'Can a resolved glitch be resolved again or undone?',
    keywords: [
      'undo', 'reverse', 'again', 'twice', 'already resolved', 'revert', 'mistake', 'wrong resolve',
    ],
    answer:
      'A transaction can only be resolved once — a second attempt is rejected, and bulk resolution re-checks each row at write time so two people clicking at the same time cannot double-apply or distort the counts. Resolving is not reversible from the IIS Glitches page. If a resolution was a mistake, the row is still there under Resolved IIS Transactions with its previous status recorded, and a developer can correct it from the Developer Manager.',
    related: ['glitch-resolve'],
  },
  {
    id: 'glitch-export',
    category: 'glitches',
    question: 'How do I export the flagged glitches?',
    keywords: [
      'export', 'download', 'excel export', 'csv', 'report', 'print', 'send list', 'share list',
    ],
    answer:
      'Use the export action on IIS Glitches. It applies exactly the filters currently on screen and emits one row per affected transaction — not per employee — including the IIS Transaction Ref No, so each line can be traced back to the source record in IIS.',
    related: ['glitch-resolve', 'glitch-why-flagged'],
  },

  /* ── Monitoring & accounts ───────────────────────────────────── */
  {
    id: 'monitoring-page',
    category: 'monitoring',
    question: 'What is on the IIS Monitoring page?',
    keywords: [
      'monitoring', 'table manager', 'weekly', 'pending', 'per employee', 'per section',
      'trend', 'history', 'previous', 'comparison',
    ],
    answer:
      'IIS Monitoring is the per-employee view of the current extract: pending count now, pending count in the previous period, the change between them, and the average days from last acted. Employees roll up into their HR-PMS section so a division chief can see where work is accumulating. The trend history behind each row comes from the sequence of weekly extracts, which is why a missed upload leaves a visible gap.',
    related: ['average-days', 'upload-extract', 'accounts-page'],
  },
  {
    id: 'accounts-page',
    category: 'monitoring',
    question: 'What is IIS Accounts for?',
    keywords: [
      'accounts', 'iis accounts', 'employee page', 'profile', 'personnel page', 'roster',
      'staff', 'people', 'employee details',
    ],
    answer:
      'IIS Accounts is the employee roster synced from HR-PMS, joined to each person\'s monitoring figures. Use it to see one employee\'s pending work and aging, to inspect their HR-PMS details, to confirm or correct a receiver-name match, and to review employees who have resigned but still hold open transactions.',
    related: ['hrpms-sync', 'fix-matching', 'resigned-cos'],
  },

  /* ── Access & account ────────────────────────────────────────── */
  {
    id: 'page-hidden',
    category: 'account',
    question: 'Why can I not see a page that a colleague can?',
    keywords: [
      'hidden', 'cannot see', 'missing page', 'no access', 'permission', 'permissions',
      'access', 'denied', 'role', 'restricted', 'not visible',
    ],
    answer:
      'Page visibility is set per account by an administrator, not by you. Each page can be set to view or hidden for your account, so two people signed in at the same time can legitimately see different menus. If you need a page for your work, ask an administrator to adjust your access policy — mention the exact page name so there is no ambiguity.',
    related: ['guest-mode', 'account-help'],
  },
  {
    id: 'guest-mode',
    category: 'account',
    question: 'What can a guest account do?',
    keywords: ['guest', 'public', 'visitor', 'read only', 'readonly', 'continue as guest', 'anonymous'],
    answer:
      'Guest mode is read-only and deliberately narrow: the Dashboard and IIS Monitoring, and nothing else. Employee details, transaction records, uploads, settings and the Developer Manager are all hidden. Guest visits are recorded in the activity log. For anything beyond viewing the headline figures you need an approved account.',
    related: ['page-hidden', 'account-help'],
  },
  {
    id: 'account-help',
    category: 'account',
    question: 'How do I get an account, or get back into mine?',
    keywords: [
      'account', 'sign up', 'signup', 'register', 'registration', 'login', 'log in', 'sign in',
      'password', 'reset', 'forgot', 'locked', 'approval', 'approved', 'pending',
    ],
    answer:
      'Register from the sign-up page with your EMB Region III email. New accounts are held as pending until an administrator or developer approves them — you cannot sign in before that, and you will get an email when the decision is made. If you have an approved account and forgot your password, use "Forgot password?" to get a six-digit recovery code by email; it expires in 15 minutes, and your new password needs at least 10 characters with an uppercase letter, a lowercase letter, a number and a symbol.',
    related: ['page-hidden', 'guest-mode'],
  },

  /* ── VERA itself ─────────────────────────────────────────────── */
  {
    id: 'about-vera',
    category: 'assistant',
    question: 'What is VERA and what can it see?',
    keywords: [
      'vera', 'assistant', 'chatbot', 'bot', 'ai', 'who are you', 'what are you',
      'what can you do', 'help', 'capabilities',
    ],
    answer:
      `I am ${ASSISTANT_NAME} (${ASSISTANT_FULL_NAME}), the assistant built into this system. Three things I can do: explain how IIS monitoring works here, from a curated help library; read the data already on your screen so I can total, rank and compare what you are looking at; and query the system's own records directly — unmatched receiver names and their likely employees, who is carrying the highest average processing days, a section's pending workload, or a single transaction by its reference number. For unmatched receivers I also prepare the fix and hand you a card to confirm. What I never do: apply a change on my own, show you records your account cannot open, or touch credentials and server settings. I will never ask you for a password or a code.`,
    related: ['vera-fix-matching', 'page-hidden', 'account-help'],
  },
];
