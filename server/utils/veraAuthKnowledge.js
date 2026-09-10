// VERA knowledge base — the PUBLIC realm: the sign-in, sign-up and account
// recovery pages, reached with no session at all.
//
// This is the narrowest scope in the system and the only tokenless AI surface.
// It answers account-access questions in general terms and nothing else. It
// performs no lookups of any kind, so it cannot be used to discover which email
// addresses are registered — see the deterministic guards in veraAssistant.js
// that enforce that rather than trusting the model to decline.

import { SUPPORT_EMAIL } from './veraKnowledge.js';

export { SUPPORT_EMAIL };

export const AUTH_PAGE_LABELS = {
  login: 'Sign in',
  signup: 'Create account',
  forgot: 'Recover password',
  reset: 'Reset password',
  verify: 'Verify email',
};

export const AUTH_GREETING_REPLY =
  "Hello — I'm VERA. I can help you get into your EMBR3 IIS Monitoring account: registering, what happens while an account is pending, " +
  "password recovery, and recovery codes that don't arrive. I can't look up any account from this page, so I'll answer in general terms.";

export const AUTH_OUT_OF_SCOPE_REPLY =
  'From this page I can only help with getting into your account — registering, approval, passwords and recovery codes. ' +
  `For anything else, please sign in first, or email ${SUPPORT_EMAIL}.`;

export const AUTH_CANNOT_VERIFY_REPLY =
  `I don't have anything specific on that. For direct help with your account, email ${SUPPORT_EMAIL} from an address you control, ` +
  'with your name, division/section and the email address you registered.';

export const AUTH_STARTER_QUESTIONS = [
  'How do I register for an account?',
  'My recovery code never arrived — what now?',
  'How long does account approval take?',
  'What are the password requirements?',
];

export const AUTH_SCOPE_TERMS = [
  'account', 'accounts', 'register', 'registration', 'sign up', 'signup', 'signin', 'sign in',
  'log in', 'login', 'logon', 'password', 'passwords', 'reset', 'recover', 'recovery', 'forgot',
  'code', 'codes', 'otp', 'verify', 'verification', 'verified', 'email', 'inbox', 'spam',
  'approve', 'approval', 'approved', 'pending', 'rejected', 'locked', 'lockout', 'blocked',
  'access', 'guest', 'attempt', 'attempts', 'expired', 'expire', 'link', 'invalid', 'wrong',
];

export const AUTH_KNOWLEDGE_BASE = [
  {
    id: 'auth-register',
    category: 'registration',
    question: 'How do I register for an account?',
    keywords: [
      'register', 'registration', 'sign up', 'signup', 'create account', 'new account',
      'how do i join', 'get access', 'apply',
    ],
    answer:
      'Use "Create account" and give your full name, your EMB Region III email address, and a password. The account is created immediately but held as pending: an administrator or developer has to approve it before you can sign in, and they are emailed the request as soon as you submit. You will get an email when the decision is made — approved or not.',
    related: ['auth-pending', 'auth-password-rules'],
  },
  {
    id: 'auth-pending',
    category: 'registration',
    question: 'How long does approval take, and why can I not sign in yet?',
    keywords: [
      'pending', 'waiting', 'approval', 'approve', 'approved', 'how long', 'still waiting',
      'not approved', 'cannot sign in', "can't sign in", 'blocked', 'delay',
    ],
    answer:
      'Approval is a manual decision by an EMB Region III administrator, so it depends on when one of them next reviews the queue — usually the same or the next working day. Until then, signing in returns "waiting for developer approval", and that is expected rather than a fault with your password. Verifying your email does not skip the queue: verification proves you own the mailbox, approval is what grants access. If it has been longer than a couple of working days, email the address below and mention your division and section.',
    related: ['auth-register', 'auth-contact'],
  },
  {
    id: 'auth-forgot',
    category: 'recovery',
    question: 'How do I reset a forgotten password?',
    keywords: [
      'forgot', 'forgotten', 'reset', 'recover', 'recovery', 'password', 'new password',
      'change password', 'lost password', 'cannot remember',
    ],
    answer:
      'Open "Forgot password?", enter your registered email address, and you will be sent a six-digit recovery code. Enter that code on the reset page together with your new password. The code expires in 15 minutes; request a new one if it lapses. For your own safety the page gives the same confirmation whether or not the address is registered, so it never reveals who has an account.',
    related: ['auth-code-missing', 'auth-password-rules'],
  },
  {
    id: 'auth-code-missing',
    category: 'recovery',
    question: 'My code never arrived. What should I check?',
    keywords: [
      'not received', 'never arrived', 'no code', 'no email', 'missing code', 'spam', 'junk',
      'did not get', 'resend', 'again', 'still waiting for code',
    ],
    answer:
      'Four things, in order. Check your spam or junk folder — automated mail often lands there first. Confirm you typed the address you actually registered with, not a similar one. Wait a minute: delivery is usually immediate but can lag. Then request the code again, which invalidates the previous one, so use the newest email if several arrive. If nothing comes through at all, the address may not be registered, or may not be the one on your account — email the address below and an administrator can check it properly.',
    related: ['auth-forgot', 'auth-contact'],
  },
  {
    id: 'auth-code-invalid',
    category: 'recovery',
    question: 'It says my code is invalid or expired.',
    keywords: [
      'invalid', 'expired', 'expire', 'wrong code', 'not working', 'rejected', 'error',
      'incorrect code', 'try again',
    ],
    answer:
      'A code lasts 15 minutes and only the most recently issued one works — requesting another immediately invalidates the earlier one, which is the usual cause when someone clicks resend and then types the first code they received. It is six digits with no spaces or dashes. If the newest code still fails, request a fresh one and enter it straight away.',
    related: ['auth-forgot', 'auth-code-missing'],
  },
  {
    id: 'auth-password-rules',
    category: 'recovery',
    question: 'What are the password requirements?',
    keywords: [
      'password requirement', 'requirements', 'rules', 'strong', 'strength', 'characters',
      'symbol', 'uppercase', 'minimum', 'valid password', 'not accepted',
    ],
    answer:
      'At least 10 characters, including at least one uppercase letter, one lowercase letter, one number and one symbol. The form checks this as you type and the server checks it again on submit, so a password that looks accepted in the field but is rejected on submit is usually missing the symbol. A passphrase of a few unrelated words with a number and a punctuation mark is both easier to remember and stronger than a short complex string.',
    related: ['auth-forgot'],
  },
  {
    id: 'auth-too-many',
    category: 'access',
    question: 'I am getting "too many attempts".',
    keywords: [
      'too many', 'attempts', 'rate limit', 'limited', 'throttled', 'temporarily', 'locked out',
      'wait', 'blocked', 'slow down',
    ],
    answer:
      'Repeated authentication requests from the same network are throttled for a short period to make password guessing impractical. It clears on its own — wait a few minutes and try once, rather than retrying repeatedly, since each attempt extends the window. If you are behind a shared office connection, a colleague\'s attempts can count towards the same limit.',
    related: ['auth-forgot', 'auth-contact'],
  },
  {
    id: 'auth-guest',
    category: 'access',
    question: 'What is "Continue as Guest"?',
    keywords: ['guest', 'continue as guest', 'without account', 'public', 'view only', 'read only', 'anonymous'],
    answer:
      'Guest mode gives read-only access to the Dashboard and IIS Monitoring headline figures without an account, so you can see the current picture while your own account is still pending. Employee details, transaction records, uploads and all administrative pages stay hidden. Guest visits are logged.',
    related: ['auth-pending', 'auth-register'],
  },
  {
    id: 'auth-never-share',
    category: 'security',
    question: 'Will anyone ask me for my password or code?',
    keywords: [
      'share', 'sharing', 'ask for password', 'phishing', 'scam', 'safe', 'security',
      'give code', 'send password', 'suspicious',
    ],
    answer:
      'No. Nobody from EMB Region III — and not me — will ever ask you for your password or a recovery code, by email, chat, phone or in this window. A recovery code is only ever typed into the reset page in your own browser. If anyone asks you for either, treat it as an attack, do not reply, and report it to the address below.',
    related: ['auth-contact', 'auth-forgot'],
  },
  {
    id: 'auth-contact',
    category: 'support',
    question: 'How do I reach a human about my account?',
    keywords: [
      'contact', 'support', 'help', 'human', 'administrator', 'admin', 'who do i email',
      'talk to someone', 'phone', 'reach',
    ],
    answer:
      `Email ${SUPPORT_EMAIL} from an address you control. Include your full name, your division and section, and the email address you registered, so an administrator can verify who you are and answer you directly. Do not include your password or any code in that email.`,
    related: ['auth-never-share', 'auth-pending'],
  },
];
