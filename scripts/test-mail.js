// Checks your email settings and shows the real error if something is wrong.
//   node scripts/test-mail.js                 -> only tests the login to the mail server
//   node scripts/test-mail.js you@example.com -> also sends one test email to that address
// Reads .env the same way the server does. Never prints your password.
require('dotenv').config();
const { sendMail, verifyMail } = require('../lib/mail');

(async () => {
  const e = process.env;
  console.log('MAIL_HOST: ' + (e.MAIL_HOST || '(empty, will use Gmail)'));
  console.log('MAIL_PORT: ' + (e.MAIL_PORT || '(empty, will use 587)'));
  console.log('MAIL_USER: ' + (e.MAIL_USER ? 'set' : 'MISSING'));
  console.log('MAIL_PASS: ' + (e.MAIL_PASS ? 'set' : 'MISSING'));
  console.log('APP_URL:   ' + (e.APP_URL || '(empty, reset links will point to http://localhost:3000)'));

  const v = await verifyMail();
  console.log(v.ok ? '\nLogin to the mail server: OK' : '\nLogin to the mail server: FAILED\n' + v.error);
  if (!v.ok) process.exit(1);

  const to = process.argv[2];
  if (to) {
    const sent = await sendMail({ to, subject: 'TechniConnect test email', text: 'If you can read this, email works.' });
    console.log(sent ? 'Test email handed to the mail server. Check the inbox and the spam folder.' : 'Sending FAILED, see the [mail] line above.');
  }
})();
