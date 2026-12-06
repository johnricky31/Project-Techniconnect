// Alumni ID + consent switches.   Mounted at /alumni/settings (alumni only)
//   GET  /alumni/settings   -> { alumni_number, allow_chat, allow_entry_tracking, is_verified }
//   POST /alumni/settings   -> { allow_chat?, allow_entry_tracking? }
const express = require('express');
const router = express.Router();
const { createClient } = require('@supabase/supabase-js');
const H = require('../lib/helpers');

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

async function getMe(req) {
  const { data, error } = await supabase
    .from('alumni_profiles')
    .select('id, student_id, batch_year, is_verified, claim_status, alumni_number, allow_chat, allow_entry_tracking')
    .eq('user_id', req.session.user.id)
    .limit(1);
  if (error || !data || !data.length) return null;
  return data[0];
}

router.get('/', async (req, res) => {
  const me = await getMe(req);
  if (!me) return res.status(404).json({ error: 'Profile not found.' });
  let number = me.alumni_number;
  if (me.is_verified && !number) number = await H.ensureAlumniNumber(supabase, me);
  res.json({
    is_verified: !!me.is_verified,
    alumni_number: me.is_verified ? number : null,
    allow_chat: !!me.allow_chat,
    allow_entry_tracking: !!me.allow_entry_tracking
  });
});

router.post('/', async (req, res) => {
  const me = await getMe(req);
  if (!me) return res.status(404).json({ error: 'Profile not found.' });
  if (!me.is_verified) return res.status(403).json({ error: 'Only verified alumni can change these settings.' });

  const updates = {};
  ['allow_chat', 'allow_entry_tracking'].forEach((k) => {
    if (req.body && req.body[k] !== undefined) updates[k] = req.body[k] === true || req.body[k] === 'true';
  });
  if (!Object.keys(updates).length) return res.status(400).json({ error: 'Nothing to update.' });

  const { error } = await supabase.from('alumni_profiles').update(updates).eq('id', me.id);
  if (error) return res.status(500).json({ error: 'Update failed.' });
  res.json({ success: true, ...updates });
});

module.exports = router;
