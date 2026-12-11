// Small email helper for the new features (claim codes, ticket replies, targeted announcements).
// It reads the same kind of settings your mailer.js uses. If your .env.example uses other
// variable names, add them to the lists below.
//
// If email is NOT configured, nothing crashes: the message is printed in the server
// terminal instead (handy for testing the claim flow on your own laptop).
let nodemailer = null;
try { nodemailer = require('nodemailer'); } catch (e) { /* nodemailer not installed */ }

let transporter; // undefined = not built yet, false = not configured

function getTransport() {
  if (transporter !== undefined) return transporter || null;
  const env = process.env;
  const host = env.MAIL_HOST || env.SMTP_HOST;
  const user = env.MAIL_USER || env.SMTP_USER || env.EMAIL_USER || env.GMAIL_USER;
  const pass = env.MAIL_PASS || env.SMTP_PASS || env.EMAIL_PASS || env.GMAIL_APP_PASSWORD;
  if (!nodemailer || !user || !pass) { transporter = false; return null; }
  transporter = host
    ? nodemailer.createTransport({
        host,
        port: Number(env.MAIL_PORT || env.SMTP_PORT || 587),
        secure: String(env.MAIL_SECURE || env.SMTP_SECURE || 'false') === 'true',
        auth: { user, pass },
        connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000
      })
    : nodemailer.createTransport({ service: 'gmail', auth: { user, pass }, connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000 });
  transporter.fromAddress = env.MAIL_FROM || env.EMAIL_FROM || user;
  return transporter;
}

const APP_NAME = 'TechniConnect';

// Returns true when the mail was handed to the mail server. Never throws.
async function sendMail({ to, subject, text }) {
  if (!to) return false;
  const t = getTransport();
  if (!t) {
    if (process.env.NODE_ENV !== 'production') {
      console.log('\n[mail not configured] To: ' + to + '\nSubject: ' + subject + '\n' + text + '\n');
    } else {
      // Why: in production the body is not printed (it can hold reset links and codes),
      // but staying silent hides a missing MAIL_USER / MAIL_PASS on the host. Say so.
      console.error('[mail] NOT configured (MAIL_USER or MAIL_PASS missing). Skipped email to ' + to + ': ' + subject);
    }
    return false;
  }
  try {
    await t.sendMail({ from: '"' + APP_NAME + '" <' + t.fromAddress + '>', to, subject, text });
    console.log('[mail] sent to ' + to + ': ' + subject);
    return true;
  } catch (e) {
    console.error('[mail] failed to send to ' + to + ':', e.message);
    return false;
  }
}

// No SMS provider is wired up yet. Plug one in here later (Semaphore, Twilio, etc.).
async function sendSms(to, text) {
  if (process.env.NODE_ENV !== 'production') {
    console.log('\n[sms not configured] To: ' + to + '\n' + text + '\n');
  }
  return false;
}

// Used by scripts/test-mail.js: connects and logs in to the mail server without sending anything.
async function verifyMail() {
  const t = getTransport();
  if (!t) return { ok: false, error: 'Not configured: set MAIL_USER and MAIL_PASS (and MAIL_HOST) in .env.' };
  try { await t.verify(); return { ok: true }; } catch (e) { return { ok: false, error: e.message }; }
}

module.exports = { sendMail, sendSms, verifyMail };