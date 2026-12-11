// Alumni ID, consent switches and profile photo.   Mounted at /alumni/settings (alumni only)
//   GET    /alumni/settings          -> ID card details, switches, own photo link
//   POST   /alumni/settings          -> { allow_chat?, allow_entry_tracking?, show_photo? }
//   POST   /alumni/settings/photo    -> multipart "photo" (JPG, PNG or WebP, 5 MB)
//   DELETE /alumni/settings/photo    -> removes the photo
//   GET    /alumni/settings/export   -> a copy of my own data (PDF download)
const express = require('express');
const router = express.Router();
const { createClient } = require('@supabase/supabase-js');
const H = require('../lib/helpers');
const M = require('../lib/media');
const { buildPdf, showValue, prettyLabel } = require('../lib/pdf');

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
const photoLimiter = H.rateLimit(10, 10 * 60 * 1000);
const exportLimiter = H.rateLimit(5, 10 * 60 * 1000);

// Always looked up from the session, never from an id the browser sends
async function getMe(req) {
  const { data, error } = await supabase
    .from('alumni_profiles')
    .select('id, first_name, last_name, batch_year, college, program, is_verified, claim_status, claimed_at, alumni_number, allow_chat, allow_entry_tracking, show_in_directory, show_photo, photo_path')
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

  // When the account was made and when staff approved it (for the ID card)
  const [{ data: user }, { data: reqs }] = await Promise.all([
    supabase.from('users').select('created_at').eq('id', req.session.user.id).maybeSingle(),
    supabase.from('registration_requests').select('reviewed_at').eq('user_id', req.session.user.id).eq('status', 'approved')
      .order('reviewed_at', { ascending: false }).limit(1)
  ]);
  const [withPhoto] = await M.signRows(supabase, M.PROFILE_BUCKET, [me], 'photo_path', 'photo_url');

  res.json({
    is_verified: !!me.is_verified,
    alumni_number: me.is_verified ? number : null,
    allow_chat: !!me.allow_chat,
    allow_entry_tracking: !!me.allow_entry_tracking,
    show_in_directory: !!me.show_in_directory,
    show_photo: !!me.show_photo,
    photo_url: withPhoto.photo_url,
    first_name: me.first_name,
    last_name: me.last_name,
    batch_year: me.batch_year,
    college: me.college,
    program: me.program,
    member_since: user ? user.created_at : null,
    verified_at: (reqs && reqs[0] && reqs[0].reviewed_at) || me.claimed_at || null
  });
});

router.post('/', async (req, res) => {
  const me = await getMe(req);
  if (!me) return res.status(404).json({ error: 'Profile not found.' });
  if (!me.is_verified) return res.status(403).json({ error: 'Only verified alumni can change these settings.' });

  const updates = {};
  ['allow_chat', 'allow_entry_tracking', 'show_photo'].forEach((k) => {
    if (req.body && req.body[k] !== undefined) updates[k] = req.body[k] === true || req.body[k] === 'true';
  });
  if (!Object.keys(updates).length) return res.status(400).json({ error: 'Nothing to update.' });
  if (updates.show_photo && !me.photo_path) return res.status(400).json({ error: 'Upload a photo first.' });

  const { error } = await supabase.from('alumni_profiles').update(updates).eq('id', me.id);
  if (error) return res.status(500).json({ error: 'Update failed.' });
  res.json({ success: true, ...updates });
});

// Upload or replace my photo. Choosing to upload is the consent to show it,
// so show_photo turns on, unless the form sent show_photo=false.
router.post('/photo', photoLimiter, M.acceptPhoto('photo'), async (req, res) => {
  const me = await getMe(req);
  if (!me) return res.status(404).json({ error: 'Profile not found.' });
  if (!req.file) return res.status(400).json({ error: 'Choose a photo first.' });

  const saved = await M.savePhoto(supabase, {
    bucket: M.PROFILE_BUCKET, table: 'alumni_profiles', id: me.id, prefix: 'alumni',
    pathColumn: 'photo_path', file: req.file, oldPath: me.photo_path
  });
  if (saved.error) return res.status(400).json({ error: saved.error });

  const show = !(req.body && (req.body.show_photo === 'false' || req.body.show_photo === false));
  await supabase.from('alumni_profiles').update({ show_photo: show }).eq('id', me.id);
  const [signed] = await M.signRows(supabase, M.PROFILE_BUCKET, [{ photo_path: saved.path }], 'photo_path', 'photo_url');
  res.json({ success: true, photo_url: signed.photo_url, show_photo: show });
});

router.delete('/photo', photoLimiter, async (req, res) => {
  const me = await getMe(req);
  if (!me) return res.status(404).json({ error: 'Profile not found.' });
  const { error } = await supabase.from('alumni_profiles').update({ photo_path: null, show_photo: false }).eq('id', me.id);
  if (error) return res.status(500).json({ error: 'Could not remove the photo.' });
  await M.removePhotos(supabase, M.PROFILE_BUCKET, [me.photo_path]);
  res.json({ success: true });
});

// A copy of my own data (Data Privacy Act: the right to access).
// Only the signed-in alumna's rows; never other people's data or chat contents of others.
router.get('/export', exportLimiter, async (req, res) => {
  const uid = req.session.user.id;
  const { data: prof } = await supabase.from('alumni_profiles').select('*').eq('user_id', uid).limit(1);
  const me = prof && prof[0];
  if (!me) return res.status(404).json({ error: 'Profile not found.' });

  const [user, regs, events, tickets, sent] = await Promise.all([
    supabase.from('users').select('email, role, created_at').eq('id', uid).maybeSingle(),
    supabase.from('registration_requests').select('status, created_at, reviewed_at').eq('user_id', uid),
    supabase.from('event_registrations').select('registered_at, events(title, event_date, location)').eq('user_id', uid),
    supabase.from('support_tickets').select('subject, category, status, created_at').eq('profile_id', me.id),
    supabase.from('chat_messages').select('id', { count: 'exact', head: true }).eq('sender_id', me.id)
  ]);

  // Internal keys and storage paths are left out; they mean nothing outside the system
  const { id, user_id, photo_path, student_id_norm, ...profile } = me;
  const rowsOf = (obj) => Object.keys(obj).map((k) => [prettyLabel(k), showValue(obj[k])]);
  // One sub-heading per item (a registration, an event, a ticket), then its details
  const itemRows = (list, title, pick) => {
    if (!list.length) return [['', 'None']];
    const out = [];
    list.forEach((item, i) => { out.push(['', title(item, i)]); out.push(...pick(item)); });
    return out;
  };

  const sections = [
    { heading: 'Account', rows: rowsOf(user.data || {}) },
    { heading: 'Profile', rows: rowsOf({ ...profile, has_photo: !!photo_path }) },
    { heading: 'Registration requests', rows: itemRows(regs.data || [], (r, i) => 'Request ' + (i + 1), (r) => rowsOf(r)) },
    {
      heading: 'Event registrations',
      rows: itemRows(events.data || [], (r) => (r.events && r.events.title) || 'Event', (r) => rowsOf({
        event_date: r.events && r.events.event_date, location: r.events && r.events.location, registered_at: r.registered_at
      }))
    },
    {
      heading: 'Support tickets',
      rows: tickets.error ? [['', 'Not available']] : itemRows(tickets.data || [], (t) => t.subject || 'Ticket', (t) => rowsOf({
        category: String(t.category || '').replace(/_/g, ' '), status: t.status, created_at: t.created_at
      }))
    },
    { heading: 'Chat', rows: [['Messages you sent', String(sent.count || 0)], ['Message contents', 'Not included here, because chats also hold other people\'s words.']] }
  ];

  const pdf = buildPdf({
    title: 'My TechniConnect data',
    subtitle: 'A copy of the data TechniConnect keeps about you, prepared on ' + showValue(new Date().toISOString()) +
      ' (Philippine time). To correct or delete anything, contact Alumni Affairs through Support.',
    footer: 'TechniConnect: copy of my data. Private, for the account owner only.',
    sections
  });
  res.set('Cache-Control', 'no-store'); // personal data: never kept in a shared or browser cache
  res.attachment('techniconnect-my-data.pdf'); // also sets the PDF content type
  res.send(pdf);
});

module.exports = router;
