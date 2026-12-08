// Feature 2: alumni chat box.   Mounted at /alumni/chat (alumni only)
//
// Privacy rules enforced here:
//   - both people must be verified AND have turned "Allow alumni chat" on
//   - someone with chat off cannot be searched, cannot be messaged, and cannot message others
//   - search only returns names (nothing else), and staff have no endpoint to read chats
const express = require('express');
const router = express.Router();
const { createClient } = require('@supabase/supabase-js');
const H = require('../lib/helpers');
const M = require('../lib/media');

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
const sendLimiter = H.rateLimit(30, 60 * 1000);

async function getMe(req) {
  const { data, error } = await supabase
    .from('alumni_profiles')
    .select('id, first_name, last_name, is_verified, allow_chat')
    .eq('user_id', req.session.user.id)
    .limit(1);
  if (error || !data || !data.length) return null;
  return data[0];
}

// Every chat endpoint needs a verified alumna who turned chat on
async function requireChat(req, res, next) {
  const me = await getMe(req);
  if (!me) return res.status(404).json({ error: 'Profile not found.' });
  if (!me.is_verified) return res.status(403).json({ error: 'Only verified alumni can use chat.' });
  if (!me.allow_chat) return res.status(403).json({ error: 'chat_off', message: 'Turn on "Allow alumni chat" in My ID & Privacy to use chat.' });
  req.me = me;
  next();
}
router.use(requireChat);

async function getChatPartner(id) {
  const pid = parseInt(id, 10);
  if (!Number.isInteger(pid)) return null;
  const { data } = await supabase
    .from('alumni_profiles')
    .select('id, first_name, last_name, photo_path, show_photo')
    .eq('id', pid).eq('is_verified', true).eq('allow_chat', true).limit(1);
  return data && data.length ? data[0] : null;
}

// ---- search people who allow chat ----
router.get('/search', async (req, res) => {
  const q = H.cleanFilter(req.query.q);
  if (q.length < 2) return res.json([]);
  let query = supabase
    .from('alumni_profiles')
    .select('id, first_name, last_name, photo_path, show_photo')
    .eq('is_verified', true).eq('allow_chat', true).neq('id', req.me.id)
    .order('last_name', { ascending: true }).limit(20);
  q.split(/\s+/).slice(0, 4).forEach((t) => {
    query = query.or('first_name.ilike.%' + t + '%,last_name.ilike.%' + t + '%');
  });
  const { data, error } = await query;
  if (error) return res.status(500).json({ error: 'Server error.' });
  res.json(await M.signProfilePhotos(supabase, data || []));
});

// ---- conversation list ----
router.get('/conversations', async (req, res) => {
  const me = req.me.id;
  const { data: msgs, error } = await supabase
    .from('chat_messages')
    .select('id, sender_id, recipient_id, body, created_at, read_at')
    .or('sender_id.eq.' + me + ',recipient_id.eq.' + me)
    .order('id', { ascending: false })
    .limit(400);
  if (error) return res.status(500).json({ error: 'Server error.' });

  const byPartner = new Map();
  (msgs || []).forEach((m) => {
    const other = m.sender_id === me ? m.recipient_id : m.sender_id;
    if (!byPartner.has(other)) byPartner.set(other, { other_id: other, last_body: m.body, last_at: m.created_at, last_mine: m.sender_id === me, unread: 0 });
    if (m.recipient_id === me && !m.read_at) byPartner.get(other).unread++;
  });
  if (!byPartner.size) return res.json([]);

  // only keep partners who still allow chat
  const { data: people } = await supabase
    .from('alumni_profiles')
    .select('id, first_name, last_name, photo_path, show_photo')
    .in('id', [...byPartner.keys()]).eq('is_verified', true).eq('allow_chat', true);

  const signed = await M.signProfilePhotos(supabase, people || []);
  const out = signed.map((p) => ({
    ...byPartner.get(p.id),
    first_name: p.first_name,
    last_name: p.last_name,
    photo_url: p.photo_url
  })).sort((a, b) => (a.last_at < b.last_at ? 1 : -1));
  res.json(out);
});

router.get('/unread-count', async (req, res) => {
  const { count, error } = await supabase
    .from('chat_messages').select('id', { count: 'exact', head: true })
    .eq('recipient_id', req.me.id).is('read_at', null);
  if (error) return res.status(500).json({ error: 'Server error.' });
  res.json({ unread: count || 0 });
});

// ---- one conversation ----
router.get('/thread/:otherId', async (req, res) => {
  const other = await getChatPartner(req.params.otherId);
  if (!other) return res.status(404).json({ error: 'This alumna is not available for chat.' });
  const me = req.me.id;
  const after = parseInt(req.query.after, 10);

  let q = supabase
    .from('chat_messages')
    .select('id, sender_id, body, created_at')
    .or('and(sender_id.eq.' + me + ',recipient_id.eq.' + other.id + '),and(sender_id.eq.' + other.id + ',recipient_id.eq.' + me + ')')
    .order('id', { ascending: true })
    .limit(200);
  if (Number.isInteger(after) && after > 0) q = q.gt('id', after);
  const { data, error } = await q;
  if (error) return res.status(500).json({ error: 'Server error.' });

  // mark what she received as read
  await supabase
    .from('chat_messages')
    .update({ read_at: new Date().toISOString() })
    .eq('recipient_id', me).eq('sender_id', other.id).is('read_at', null);

  const [shown] = await M.signProfilePhotos(supabase, [other]);
  res.json({
    other: { id: other.id, first_name: other.first_name, last_name: other.last_name, photo_url: shown.photo_url },
    messages: (data || []).map((m) => ({ id: m.id, mine: m.sender_id === me, body: m.body, created_at: m.created_at }))
  });
});

router.post('/thread/:otherId', sendLimiter, async (req, res) => {
  const other = await getChatPartner(req.params.otherId);
  if (!other) return res.status(404).json({ error: 'This alumna is not available for chat.' });
  if (other.id === req.me.id) return res.status(400).json({ error: 'You cannot message yourself.' });

  const body = String((req.body && req.body.body) || '').trim();
  if (!body) return res.status(400).json({ error: 'Type a message first.' });
  if (body.length > 1000) return res.status(400).json({ error: 'Messages can be up to 1000 characters.' });

  const { data, error } = await supabase
    .from('chat_messages')
    .insert([{ sender_id: req.me.id, recipient_id: other.id, body }])
    .select('id, created_at');
  if (error) return res.status(500).json({ error: 'Could not send the message.' });
  res.json({ success: true, id: data && data[0] ? data[0].id : null });
});

module.exports = router;
