const express = require('express');
const router = express.Router();
const { createClient } = require('@supabase/supabase-js');

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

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
  res.json(events);
});

// Create event (staff)
router.post('/', async (req, res) => {
  if (!isStaff(req)) return res.status(403).send('Staff access only.');
  const { title, description, location, event_date, registration_deadline, capacity } = req.body;
  if (!title || !event_date) return res.status(400).send('Title and event date are required.');
  const { error } = await supabase.from('events').insert([{
    title: String(title).trim(),
    description: description ? String(description).trim() : null,
    location: location ? String(location).trim() : null,
    event_date,
    registration_deadline: registration_deadline || null,
    capacity: capacity ? parseInt(capacity) : null,
    created_by: req.session.user.id
  }]);
  if (error) return res.status(500).send('Failed to create event.');
  res.json({ success: true });
});

// Update event (staff)
router.post('/:id', async (req, res) => {
  if (!isStaff(req)) return res.status(403).send('Staff access only.');
  const { id } = req.params;
  const { title, description, location, event_date, registration_deadline, capacity } = req.body;
  const updates = {};
  if (title !== undefined) updates.title = String(title).trim();
  if (description !== undefined) updates.description = description ? String(description).trim() : null;
  if (location !== undefined) updates.location = location ? String(location).trim() : null;
  if (event_date !== undefined) updates.event_date = event_date;
  if (registration_deadline !== undefined) updates.registration_deadline = registration_deadline || null;
  if (capacity !== undefined) updates.capacity = capacity ? parseInt(capacity) : null;
  updates.updated_at = new Date().toISOString();
  const { error } = await supabase.from('events').update(updates).eq('id', id);
  if (error) return res.status(500).send('Update failed.');
  res.json({ success: true });
});

// Delete event (staff)
router.delete('/:id', async (req, res) => {
  if (!isStaff(req)) return res.status(403).send('Staff access only.');
  const { id } = req.params;
  const { error } = await supabase.from('events').delete().eq('id', id);
  if (error) return res.status(500).send('Delete failed.');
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
  res.json(events);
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

  if (event.capacity) {
    const { count, error: countError } = await supabase
      .from('event_registrations')
      .select('*', { count: 'exact', head: true })
      .eq('event_id', event_id);
    if (countError) return res.status(500).send('Could not check event capacity.');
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
  res.json(data || []);
});

module.exports = router;
