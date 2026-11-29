// Feature 1: gate login -> live alert for Alumni Affairs staff
//
//   GET  /gate                 public page. A QR code at the campus gate opens it (/gate?g=Main%20Gate).
//                              It is an alumni-only login page.
//   POST /gate/checkin         alumna (logged in on that page): records "arrived at <gate>" and returns what
//                              the guard should see (name, program, batch, time, verification code)
//   GET  /gate/alerts          staff: new entries (poll with ?since=<last id>)
//   POST /gate/alerts/:id/ack  staff: mark an alert as seen
//   GET  /gate/history         staff: recent entries
//
// Privacy: logging in on the gate page IS the alumna's choice to tell Alumni Affairs she arrived, and the page
// says so. Nothing is recorded otherwise. Only staff can read the entries.
// Optional location check: set GATE_LAT, GATE_LNG (and GATE_RADIUS_M, default 300) in .env so a photo of the
// QR code cannot be used from home.
const path = require('path');
const express = require('express');
const router = express.Router();
const { createClient } = require('@supabase/supabase-js');
const { requireStaff, requireAlumni } = require('../lib/guards');
const { audit } = require('../lib/audit');
const H = require('../lib/helpers');

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

const DUPLICATE_WINDOW_MS = 2 * 60 * 1000; // a second login within 2 minutes does not create a second alert
const checkinLimiter = H.rateLimit(30, 60 * 1000);

// Short code shown to the guard and on the staff alert, so the two can be matched.
const entryCode = (id) => H.hmac('gate-entry:' + id).slice(0, 4).toUpperCase();

function distanceMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000, rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(lat2 - lat1), dLng = rad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

router.get('/', (req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'gate-login.html')));

router.post('/checkin', checkinLimiter, requireAlumni, async (req, res) => {
  const gate = String((req.body && req.body.gate) || 'Main Gate').replace(/[<>]/g, '').trim().slice(0, 40) || 'Main Gate';

  const { data, error } = await supabase
    .from('alumni_profiles')
    .select('id, first_name, middle_name, last_name, college, program, batch_year, is_verified, claim_status')
    .eq('user_id', req.session.user.id).limit(1);
  if (error) return res.status(500).json({ error: 'Server error.' });
  const p = data && data[0];
  const person = p ? { name: [p.first_name, p.last_name].filter(Boolean).join(' '), program: p.program, batch_year: p.batch_year, college: p.college } : null;

  if (!p || !p.is_verified || p.claim_status !== 'active') {
    return res.json({ status: 'not_verified', person, message: 'This account is not verified yet. Please see the guard and Alumni Affairs.' });
  }

  // Optional geofence
  const gLat = parseFloat(process.env.GATE_LAT), gLng = parseFloat(process.env.GATE_LNG);
  if (Number.isFinite(gLat) && Number.isFinite(gLng)) {
    const lat = parseFloat(req.body && req.body.lat), lng = parseFloat(req.body && req.body.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      return res.json({ status: 'location_needed', person, message: 'Allow location access so we can confirm you are at the gate, then try again.' });
    }
    const radius = parseFloat(process.env.GATE_RADIUS_M) || 300;
    if (distanceMeters(lat, lng, gLat, gLng) > radius) {
      return res.json({ status: 'off_campus', person, message: 'Your phone does not appear to be at the campus gate.' });
    }
  }

  const since = new Date(Date.now() - DUPLICATE_WINDOW_MS).toISOString();
  const { data: recent } = await supabase
    .from('gate_entries').select('id, gate, scanned_at').eq('profile_id', p.id).gte('scanned_at', since)
    .order('id', { ascending: false }).limit(1);
  if (recent && recent.length) {
    return res.json({ status: 'recorded', repeat: true, person, gate: recent[0].gate, time: recent[0].scanned_at, code: entryCode(recent[0].id) });
  }

  const { data: ins, error: insErr } = await supabase
    .from('gate_entries').insert([{ profile_id: p.id, gate }]).select('id, scanned_at');
  if (insErr || !ins || !ins.length) return res.status(500).json({ error: 'Could not record your arrival. Please try again.' });
  res.json({ status: 'recorded', person, gate, time: ins[0].scanned_at, code: entryCode(ins[0].id) });
});

// ---- staff only ----
const SCAN_COLUMNS =
  'id, gate, scanned_at, acknowledged, profile_id, ' +
  'alumni_profiles(first_name, middle_name, last_name, college, program, batch_year, alumni_number)';

router.get('/alerts', requireStaff, async (req, res) => {
  const since = parseInt(req.query.since, 10);
  let q = supabase.from('gate_entries').select(SCAN_COLUMNS).order('id', { ascending: false }).limit(50);
  if (Number.isInteger(since) && since > 0) q = q.gt('id', since);
  const { data, error } = await q;
  if (error) return res.status(500).json({ error: 'Server error.' });

  const { count } = await supabase
    .from('gate_entries').select('id', { count: 'exact', head: true }).eq('acknowledged', false);

  const alerts = (data || []).map((a) => ({ ...a, code: entryCode(a.id) }));
  res.json({ alerts, unacknowledged: count || 0 });
});

router.post('/alerts/:id/ack', requireStaff, async (req, res) => {
  const { error } = await supabase
    .from('gate_entries')
    .update({ acknowledged: true, acknowledged_by: req.session.user.id })
    .eq('id', req.params.id);
  if (error) return res.status(500).json({ error: 'Update failed.' });
  res.json({ success: true });
});

router.post('/alerts/ack-all', requireStaff, async (req, res) => {
  const { error } = await supabase
    .from('gate_entries')
    .update({ acknowledged: true, acknowledged_by: req.session.user.id })
    .eq('acknowledged', false);
  if (error) return res.status(500).json({ error: 'Update failed.' });
  res.json({ success: true });
});

router.get('/history', requireStaff, async (req, res) => {
  const days = Math.min(Math.max(parseInt(req.query.days, 10) || 7, 1), 90);
  const since = new Date(Date.now() - days * 86400000).toISOString();
  const { data, error } = await supabase
    .from('gate_entries').select(SCAN_COLUMNS)
    .gte('scanned_at', since).order('id', { ascending: false }).limit(500);
  if (error) return res.status(500).json({ error: 'Server error.' });
  await audit(req, 'gate.history_viewed', 'gate_entries', null, { days });
  res.json((data || []).map((a) => ({ ...a, code: entryCode(a.id) })));
});

module.exports = router;
