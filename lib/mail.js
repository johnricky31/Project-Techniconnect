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

// Two ways to send:
//  1) BREVO_API_KEY set -> sends over HTTPS (port 443). Use this on hosts such as Render that
//     block outgoing SMTP ports. MAIL_FROM (or MAIL_USER) must be a sender verified in Brevo.
//  2) Otherwise SMTP through nodemailer (fine on your own computer).
// Returns true when the mail was handed to the mail server. Never throws.
function parseFrom(addr) {
  const m = String(addr || '').match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
  return m ? { name: m[1].trim() || APP_NAME, email: m[2].trim() } : { name: APP_NAME, email: String(addr || '').trim() };
}

async function sendViaBrevo({ to, subject, text }) {
  const from = parseFrom(process.env.MAIL_FROM || process.env.MAIL_USER || process.env.EMAIL_USER);
  if (!from.email) { console.error('[mail] BREVO_API_KEY is set but MAIL_FROM is empty.'); return false; }
  const res = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': process.env.BREVO_API_KEY, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ sender: { name: from.name === from.email ? APP_NAME : from.name, email: from.email }, to: [{ email: to }], subject, textContent: text }),
    signal: AbortSignal.timeout(15000)
  });
  if (!res.ok) {
    console.error('[mail] Brevo rejected the message to ' + to + ': ' + res.status + ' ' + (await res.text()).slice(0, 300));
    return false;
  }
  return true;
}

async function sendMail({ to, subject, text }) {
  if (!to) return false;
  if (process.env.BREVO_API_KEY) {
    try { return await sendViaBrevo({ to, subject, text }); }
    catch (e) { console.error('[mail] failed to send to ' + to + ':', e.message); return false; }
  }
  const t = getTransport();
  if (!t) {
    if (process.env.NODE_ENV !== 'production') {
      console.log('\n[mail not configured] To: ' + to + '\nSubject: ' + subject + '\n' + text + '\n');
    } else {
      console.warn('[mail] not configured: set BREVO_API_KEY + MAIL_FROM, or MAIL_USER + MAIL_PASS. Skipped email to ' + to);
    }
    return false;
  }
  try {
    await t.sendMail({ from: '"' + APP_NAME + '" <' + t.fromAddress + '>', to, subject, text });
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

module.exports = { sendMail, sendSms };