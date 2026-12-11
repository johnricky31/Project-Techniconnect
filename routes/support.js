// Feature 3: feedback and support tickets.
//   Alumni side (mount at /alumni/support, alumni only):
//     GET /            my tickets
//     POST /           open a ticket { subject, category, message }
//     GET /:id         one ticket with its messages
//     POST /:id/reply  add a message { body }
//   Staff side (mount at /staff/support, staff only):
//     GET /            all tickets (?status=open|in_progress|resolved|closed)
//     GET /:id         ticket + messages + who sent it
//     POST /:id/reply  { body, status? }  emails the alumna (if mail is set up)
//     POST /:id/status { status }
const express = require('express');
const { createClient } = require('@supabase/supabase-js');
const { sendMail } = require('../lib/mail');
const { audit } = require('../lib/audit');
const H = require('../lib/helpers');

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

const CATEGORIES = ['general', 'document_request', 'record_correction', 'account_problem', 'job_offers', 'feedback', 'other'];
const STATUSES = ['open', 'in_progress', 'resolved', 'closed'];
const createLimiter = H.rateLimit(10, 60 * 60 * 1000); // 10 new tickets per hour per IP

const touch = (id, extra) =>
  supabase.from('support_tickets').update({ updated_at: new Date().toISOString(), ...(extra || {}) }).eq('id', id);

// =================== alumni ===================
const alumni = express.Router();

async function getMe(req) {
  const { data, error } = await supabase
    .from('alumni_profiles').select('id, first_name, last_name')
    .eq('user_id', req.session.user.id).limit(1);
  if (error || !data || !data.length) return null;
  return data[0];
}

alumni.use(async (req, res, next) => {
  const me = await getMe(req);
  if (!me) return res.status(404).json({ error: 'Profile not found. Support opens once your account is set up.' });
  req.me = me;
  next();
});

alumni.get('/', async (req, res) => {
  const { data, error } = await supabase
    .from('support_tickets')
    .select('id, subject, category, status, created_at, updated_at')
    .eq('profile_id', req.me.id).order('updated_at', { ascending: false });
  if (error) return res.status(500).json({ error: 'Server error.' });
  res.json(data || []);
});

alumni.post('/', createLimiter, async (req, res) => {
  const subject = String((req.body && req.body.subject) || '').trim();
  const message = String((req.body && req.body.message) || '').trim();
  const category = CATEGORIES.includes(req.body && req.body.category) ? req.body.category : 'general';
  if (subject.length < 3 || subject.length > 150) return res.status(400).json({ error: 'Subject must be 3 to 150 characters.' });
  if (!message || message.length > 4000) return res.status(400).json({ error: 'Write your message (up to 4000 characters).' });

  const { data: t, error } = await supabase
    .from('support_tickets').insert([{ profile_id: req.me.id, subject, category }]).select('id');
  if (error || !t || !t.length) return res.status(500).json({ error: 'Could not create the ticket.' });

  const { error: mErr } = await supabase.from('ticket_messages').insert([{
    ticket_id: t[0].id, sender_role: 'alumni', sender_user_id: req.session.user.id, body: message
  }]);
  if (mErr) return res.status(500).json({ error: 'Could not save your message.' });
  res.json({ success: true, id: t[0].id });
});

async function ownTicket(req) {
  const { data } = await supabase
    .from('support_tickets').select('*').eq('id', req.params.id).eq('profile_id', req.me.id).limit(1);
  return data && data.length ? data[0] : null;
}

alumni.get('/:id', async (req, res) => {
  const t = await ownTicket(req);
  if (!t) return res.status(404).json({ error: 'Ticket not found.' });
  const { data: msgs } = await supabase
    .from('ticket_messages').select('id, sender_role, body, created_at')
    .eq('ticket_id', t.id).order('id', { ascending: true });
  res.json({ ticket: t, messages: msgs || [] });
});

alumni.post('/:id/reply', async (req, res) => {
  const t = await ownTicket(req);
  if (!t) return res.status(404).json({ error: 'Ticket not found.' });
  if (t.status === 'closed') return res.status(400).json({ error: 'This ticket is closed. Please open a new one.' });
  const body = String((req.body && req.body.body) || '').trim();
  if (!body || body.length > 4000) return res.status(400).json({ error: 'Write your reply (up to 4000 characters).' });

  const { error } = await supabase.from('ticket_messages').insert([{
    ticket_id: t.id, sender_role: 'alumni', sender_user_id: req.session.user.id, body
  }]);
  if (error) return res.status(500).json({ error: 'Could not send your reply.' });
  await touch(t.id, t.status === 'resolved' ? { status: 'open' } : {});
  res.json({ success: true });
});

// =================== staff ===================
const staff = express.Router();

staff.get('/', async (req, res) => {
  let q = supabase
    .from('support_tickets')
    .select('id, subject, category, status, created_at, updated_at, alumni_profiles(first_name, last_name, batch_year, college)')
    .order('updated_at', { ascending: false }).limit(200);
  if (STATUSES.includes(req.query.status)) q = q.eq('status', req.query.status);
  const { data, error } = await q;
  if (error) return res.status(500).json({ error: 'Server error.' });
  res.json(data || []);
});

staff.get('/:id', async (req, res) => {
  const { data, error } = await supabase
    .from('support_tickets')
    .select('*, alumni_profiles(first_name, middle_name, last_name, email, student_id, batch_year, college, program, contact_number)')
    .eq('id', req.params.id).limit(1);
  if (error || !data || !data.length) return res.status(404).json({ error: 'Ticket not found.' });
  const { data: msgs } = await supabase
    .from('ticket_messages').select('id, sender_role, body, created_at')
    .eq('ticket_id', req.params.id).order('id', { ascending: true });
  res.json({ ticket: data[0], messages: msgs || [] });
});

staff.post('/:id/reply', async (req, res) => {
  const body = String((req.body && req.body.body) || '').trim();
  if (!body || body.length > 4000) return res.status(400).json({ error: 'Write your reply (up to 4000 characters).' });
  const status = STATUSES.includes(req.body && req.body.status) ? req.body.status : 'in_progress';

  const { data: t } = await supabase
    .from('support_tickets')
    .select('id, subject, alumni_profiles(first_name, email, users(email))')
    .eq('id', req.params.id).limit(1);
  if (!t || !t.length) return res.status(404).json({ error: 'Ticket not found.' });

  const { error } = await supabase.from('ticket_messages').insert([{
    ticket_id: t[0].id, sender_role: 'staff', sender_user_id: req.session.user.id, body
  }]);
  if (error) return res.status(500).json({ error: 'Could not save the reply.' });
  await touch(t[0].id, { status });
  await audit(req, 'ticket.reply', 'support_ticket', t[0].id, { status });

  // email the alumna (non-fatal)
  const prof = t[0].alumni_profiles || {};
  const to = (prof.users && prof.users.email) || prof.email;
  // Awaited on purpose so the mail is not lost on serverless hosts. sendMail never throws.
  await sendMail({
    to,
    subject: 'TechniConnect: update on your ticket "' + t[0].subject + '"',
    text: 'Hi ' + (prof.first_name || 'there') + ',\n\nAlumni Affairs replied to your ticket:\n\n' + body +
      '\n\nLog in to TechniConnect and open the Support tab to continue the conversation.'
  });
  res.json({ success: true });
});

staff.post('/:id/status', async (req, res) => {
  const status = req.body && req.body.status;
  if (!STATUSES.includes(status)) return res.status(400).json({ error: 'Invalid status.' });
  const { error } = await touch(req.params.id, { status });
  if (error) return res.status(500).json({ error: 'Update failed.' });
  await audit(req, 'ticket.status', 'support_ticket', req.params.id, { status });
  res.json({ success: true });
});

module.exports = { alumni, staff };
