const express = require('express');
const router = express.Router();
const { createClient } = require('@supabase/supabase-js');

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

const M = require('../lib/media');
const POSTS = 'post-photos'; // private bucket, shown through 1-hour signed links
const sign = (rows) => M.signRows(supabase, POSTS, rows, 'photo_path', 'photo_url');

// Role guards
function isStaff(req) { return req.session.user && req.session.user.role === 'staff'; }
function isAlumni(req) { return req.session.user && req.session.user.role === 'alumni'; }

async function addRegistrationCounts(events) {
  const results = await Promise.all(events.map((event) =>
    supabase
      .from('event_registrations')
      .select('id', { count: 'exact', head: true })
      .eq('event_id', event.id)
  ));
  const failed = results.find((result) => result.error);
  if (failed) return { error: failed.error };

  return {
    data: events.map((event, index) => ({
      ...event,
      _reg_count: results[index].count || 0
    }))
  };
}

// ============ Staff: event CRUD (mounted under /events) ============

// List all events (staff)
router.get('/', async (req, res) => {
  if (!isStaff(req)) return res.status(403).send('Staff access only.');
  const { data, error } = await supabase
    .from('events')
    .select('*, users(email)')
    .order('event_date', { ascending: true });
  if (error) return res.status(500).send('Server error.');
  const { data: events, error: countError } = await addRegistrationCounts(data || []);
  if (countError) return res.status(500).send('Could not load event registration counts.');
  res.json(await sign(events));
});

// Create event (staff). Multipart when a cover photo is attached (field "photo").
router.post('/', M.acceptPhoto('photo'), async (req, res) => {
  if (!isStaff(req)) return res.status(403).send('Staff access only.');
  const { title, description, location, event_date, registration_deadline, capacity } = req.body;
  if (!title || !event_date) return res.status(400).send('Title and event date are required.');
  if (req.file && !M.isPhoto(req.file.buffer)) return res.status(400).send('The photo must be a real JPG, PNG or WebP image.');
  const { data: created, error } = await supabase.from('events').insert([{
    title: String(title).trim(),
    description: description ? String(description).trim() : null,
    location: location ? String(location).trim() : null,
    event_date,
    registration_deadline: registration_deadline || null,
    capacity: capacity ? parseInt(capacity) : null,
    created_by: req.session.user.id
  }]).select('id').single();
  if (error) return res.status(500).send('Failed to create event.');
  if (req.file) {
    const saved = await M.savePhoto(supabase, { bucket: POSTS, table: 'events', id: created.id, prefix: 'event', pathColumn: 'photo_path', file: req.file });
    if (saved.error) return res.json({ success: true, warning: 'The event was created, but the photo could not be uploaded.' });
  }
  res.json({ success: true });
});

// Update event (staff). A new "photo" replaces the old one; remove_photo=true clears it.
router.post('/:id', M.acceptPhoto('photo'), async (req, res) => {
  if (!isStaff(req)) return res.status(403).send('Staff access only.');
  const { id } = req.params;
  if (req.file && !M.isPhoto(req.file.buffer)) return res.status(400).send('The photo must be a real JPG, PNG or WebP image.');
  const { title, description, location, event_date, registration_deadline, capacity } = req.body;
  const updates = {};
  if (title !== undefined) updates.title = String(title).trim();
  if (description !== undefined) updates.description = description ? String(description).trim() : null;
  if (location !== undefined) updates.location = location ? String(location).trim() : null;
  if (event_date !== undefined) updates.event_date = event_date;
  if (registration_deadline !== undefined) updates.registration_deadline = registration_deadline || null;
  if (capacity !== undefined) updates.capacity = capacity ? parseInt(capacity) : null;
  updates.updated_at = new Date().toISOString();
  const { data: before } = await supabase.from('events').select('photo_path').eq('id', id).maybeSingle();
  if (!before) return res.status(404).send('Event not found.');
  if (req.body.remove_photo === 'true' || req.body.remove_photo === true) updates.photo_path = null;
  const { error } = await supabase.from('events').update(updates).eq('id', id);
  if (error) return res.status(500).send('Update failed.');
  if (req.file) {
    const saved = await M.savePhoto(supabase, { bucket: POSTS, table: 'events', id, prefix: 'event', pathColumn: 'photo_path', file: req.file, oldPath: before.photo_path });
    if (saved.error) return res.json({ success: true, warning: 'The event was saved, but the new photo could not be uploaded.' });
  } else if (updates.photo_path === null && before.photo_path) {
    await M.removePhotos(supabase, POSTS, [before.photo_path]);
  }
  res.json({ success: true });
});

// Delete event (staff)
router.delete('/:id', async (req, res) => {
  if (!isStaff(req)) return res.status(403).send('Staff access only.');
  const { id } = req.params;
  const { data: gone, error } = await supabase.from('events').delete().eq('id', id).select('photo_path');
  if (error) return res.status(500).send('Delete failed.');
  await M.removePhotos(supabase, POSTS, (gone || []).map((g) => g.photo_path));
  res.json({ success: true });
});

// List registrations for an event (staff)
router.get('/:id/registrations', async (req, res) => {
  if (!isStaff(req)) return res.status(403).send('Staff access only.');
  const { id } = req.params;
  const { data, error } = await supabase
    .from('event_registrations')
    .select('*, users(email)')
    .eq('event_id', id)
    .order('registered_at', { ascending: true });
  if (error) return res.status(500).send('Server error.');
  res.json(data || []);
});

// ============ Alumni: event browsing & registration (mounted under /events) ============

// List upcoming events (alumni)
router.get('/alumni-list', async (req, res) => {
  if (!isAlumni(req)) return res.status(403).send('Alumni access only.');
  const today = new Date().toISOString();
  const { data, error } = await supabase
    .from('events')
    .select('*')
    .gte('event_date', today)
    .order('event_date', { ascending: true });
  if (error) return res.status(500).send('Server error.');
  const { data: events, error: countError } = await addRegistrationCounts(data || []);
  if (countError) return res.status(500).send('Could not load event registration counts.');
  res.json(await sign(events));
});

// Register for an event (alumni)
router.post('/:event_id/register', async (req, res) => {
  if (!isAlumni(req)) return res.status(403).send('Alumni access only.');
  const { event_id } = req.params;
  const user_id = req.session.user.id;

  const { data: event, error: eventErr } = await supabase
    .from('events')
    .select('id, event_date, registration_deadline, capacity')
    .eq('id', event_id)
    .single();

  if (eventErr || !event) return res.status(404).send('Event not found.');
  if (new Date(event.event_date) < new Date()) return res.status(400).send('Event has already passed.');
  if (event.registration_deadline && new Date(event.registration_deadline) < new Date()) {
    return res.status(400).send('Registration deadline has passed.');
  }

  if (event.capacity != null) {
    const { count } = await supabase
      .from('event_registrations')
      .select('*', { count: 'exact', head: true })
      .eq('event_id', event_id);
    if (count >= event.capacity) return res.status(400).send('Event is at full capacity.');
  }

  const { data: existing } = await supabase
    .from('event_registrations')
    .select('id')
    .eq('event_id', event_id)
    .eq('user_id', user_id)
    .limit(1);
  if (existing && existing.length > 0) return res.status(409).send('Already registered for this event.');

  const { error } = await supabase.from('event_registrations').insert([{ event_id, user_id }]);
  if (error) return res.status(500).send('Failed to register.');
  res.json({ success: true });
});

// Unregister from an event (alumni)
router.delete('/:event_id/register', async (req, res) => {
  if (!isAlumni(req)) return res.status(403).send('Alumni access only.');
  const { event_id } = req.params;
  const user_id = req.session.user.id;
  const { error } = await supabase
    .from('event_registrations')
    .delete()
    .eq('event_id', event_id)
    .eq('user_id', user_id);
  if (error) return res.status(500).send('Failed to unregister.');
  res.json({ success: true });
});

// List events the current alumnus is registered for
router.get('/my', async (req, res) => {
  if (!isAlumni(req)) return res.status(403).send('Alumni access only.');
  const user_id = req.session.user.id;
  const { data, error } = await supabase
    .from('event_registrations')
    .select('*, events(*)')
    .eq('user_id', user_id)
    .order('registered_at', { ascending: false });
  if (error) return res.status(500).send('Server error.');
  // Each row carries its event; sign the event photos in one batch
  const rows = data || [];
  const signed = await sign(rows.map((r) => r.events || {}));
  res.json(rows.map((r, i) => (r.events ? { ...r, events: signed[i] } : r)));
});

module.exports = router;
