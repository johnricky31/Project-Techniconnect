// Safeguard email after a claim: tells the contact on file, with a "this wasn't me" link.
// Used by the automatic claim (routes/claim.js) and by staff approval (routes/graduates.js).
const { createClient } = require('@supabase/supabase-js');
const { sendMail } = require('./mail');
const H = require('./helpers');

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

const appUrl = () => process.env.APP_URL || ('http://localhost:' + (process.env.PORT || 3000));

async function notifyClaimed(profileId, loginEmail) {
  const { data } = await supabase
    .from('alumni_profiles').select('first_name, email').eq('id', profileId).limit(1);
  const p = data && data[0];
  if (!p || !H.isEmail(p.email)) return false;
  const token = H.signToken({ k: 'notme', p: profileId }, 7 * 24 * 60 * 60 * 1000);
  return sendMail({
    to: p.email,
    subject: 'Your TechniConnect alumni record was claimed',
    text: 'Hi ' + (p.first_name || 'there') + ',\n\nYour alumni record was just claimed with the login email ' + loginEmail +
      '.\n\nIf this was you, no action is needed.\n\nIf this was NOT you, open this link within 7 days to lock the account:\n' +
      appUrl() + '/claim/not-me?t=' + encodeURIComponent(token) +
      '\n\nAlumni Affairs staff will then review it.'
  });
}

module.exports = { notifyClaimed, appUrl };
