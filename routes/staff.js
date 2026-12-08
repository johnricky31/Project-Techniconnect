const express = require('express');
const router = express.Router();
const { createClient } = require('@supabase/supabase-js');
const path = require('path');
const { sendMail } = require('../lib/mail');
const H = require('../lib/helpers');
const M = require('../lib/media');
const J = require('../lib/jobs');
const POSTS = 'post-photos'; // private bucket for announcement and event photos
const acceptPhoto = M.acceptPhoto('company_photo');

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

// Strip characters that would break a PostgREST or() filter string
const clean = (s) => String(s || '').replace(/[,()%*\\]/g, ' ').trim();

// --- Staff dashboard ---
router.get('/dashboard', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'staff-dashboard.html'));
});

// --- Verification queue ---
router.get('/verification-queue', async (req, res) => {
  // Plain queries instead of a joined select, so a missing or ambiguous foreign key cannot break the queue.
  const { data: rows, error } = await supabase
    .from('registration_requests')
    .select('*')
    .order('created_at', { ascending: false });

  if (error) {
    console.error('[verification-queue] registration_requests query failed:', error.message);
    return res.status(500).send('Server error.');
  }
  const list = rows || [];
  const ids = [...new Set(list.map((r) => r.user_id).filter(Boolean))];
  let emails = {}, names = {};
  if (ids.length) {
    const { data: us, error: uErr } = await supabase.from('users').select('id, email').in('id', ids);
    if (uErr) console.error('[verification-queue] users lookup failed:', uErr.message);
    (us || []).forEach((u) => { emails[u.id] = u.email; });
    const { data: ps, error: pErr } = await supabase.from('alumni_profiles').select('user_id, first_name, last_name, student_id').in('user_id', ids);
    if (pErr) console.error('[verification-queue] profiles lookup failed:', pErr.message);
    (ps || []).forEach((p) => { names[p.user_id] = p; });
  }
  res.json(list.map((r) => ({
    ...r,
    users: { email: emails[r.user_id] || null },
    first_name: r.first_name || (names[r.user_id] && names[r.user_id].first_name) || '',
    last_name: r.last_name || (names[r.user_id] && names[r.user_id].last_name) || '',
    student_id: (names[r.user_id] && names[r.user_id].student_id) || ''
  })));
});

// --- Approve/reject request ---
router.post('/verification-queue/:id/action', async (req, res) => {
  const { id } = req.params;
  const { action, admin_notes } = req.body;

  const { data: request, error: fetchErr } = await supabase
    .from('registration_requests')
    .select('*')
    .eq('id', id)
    .eq('status', 'pending')
    .limit(1)
    .single();

  if (fetchErr || !request) {
    return res.status(404).send('Request not found or already processed.');
  }

  const newStatus = action === 'approve' ? 'approved' : 'rejected';
  const { error: updErr } = await supabase
    .from('registration_requests')
    .update({
      status: newStatus,
      admin_notes: admin_notes || null,
      reviewed_by: req.session.user.id,
      reviewed_at: new Date().toISOString()
    })
    .eq('id', id);

  if (updErr) return res.status(500).send('Update failed.');

  if (newStatus === 'approved') {
    const { data: existing } = await supabase
      .from('alumni_profiles')
      .select('id')
      .eq('user_id', request.user_id)
      .limit(1);

    if (!existing || existing.length === 0) {
      await supabase
        .from('alumni_profiles')
        .insert([{ user_id: request.user_id, is_verified: true }]);
    } else {
      await supabase
        .from('alumni_profiles')
        .update({ is_verified: true })
        .eq('id', existing[0].id);
    }
  }

  // Answer the page first. Email is sent in the background, so a slow or broken mail server can never
  // make Approve / Reject look stuck (the decision is already saved above).
  res.json({ success: true, message: `Request ${newStatus}.` });

  // Send email notification to the alumni (non-fatal if mail fails)
  try {
    const { data: userRow } = await supabase
      .from('users')
      .select('email')
      .eq('id', request.user_id)
      .single();

    const { data: profileRow } = await supabase
      .from('alumni_profiles')
      .select('first_name')
      .eq('user_id', request.user_id)
      .single();

    const toEmail = userRow?.email;
    const firstName = profileRow?.first_name || 'Alumni';

    if (toEmail) {
      const loginUrl = (process.env.APP_URL || (req.protocol + '://' + req.get('host'))) + '/login';
      if (newStatus === 'approved') {
        await sendMail({
          to: toEmail,
          subject: 'Your TechniConnect registration has been approved',
          text: 'Hi ' + firstName + ',\n\nGood news! Alumni Affairs approved your TechniConnect registration.\n' +
            'You can now log in here: ' + loginUrl + '\n\nCebu Institute of Technology - University, Alumni Affairs Office'
        });
      } else {
        await sendMail({
          to: toEmail,
          subject: 'Update on your TechniConnect registration',
          text: 'Hi ' + firstName + ',\n\nAlumni Affairs could not approve your registration yet.' +
            (admin_notes ? '\nReason: ' + admin_notes : '') +
            '\nYou may register again with corrected details, or contact the Alumni Affairs Office.\n\nCebu Institute of Technology - University, Alumni Affairs Office'
        });
      }
    }
  } catch (mailErr) {
    console.error('[mailer] Failed to send notification email:', mailErr.message);
  }
});

// --- Duplicate detection: check if a pending request matches an existing verified profile ---
router.get('/duplicate-check/:userId', async (req, res) => {
  // Get the pending registrant's profile data
  const { data: pending, error: pendingErr } = await supabase
    .from('alumni_profiles')
    .select('first_name, last_name, email')
    .eq('user_id', req.params.userId)
    .limit(1)
    .single();

  if (pendingErr || !pending) return res.json({ duplicates: [] });

  // Find verified profiles with the same name or email
  const { data: matches, error: matchErr } = await supabase
    .from('alumni_profiles')
    .select('id, first_name, last_name, email, batch_year, college')
    .eq('is_verified', true)
    .neq('user_id', req.params.userId)
    .or(
      `email.eq.${pending.email},` +
      `and(first_name.ilike.${pending.first_name},last_name.ilike.${pending.last_name})`
    );

  if (matchErr) return res.json({ duplicates: [] });
  res.json({ duplicates: matches || [] });
});

// --- Announcements: list all (staff sees unpublished too) ---
router.get('/announcements', async (req, res) => {
  const { data: rows, error } = await supabase
    .from('announcements')
    .select('*')
    .order('created_at', { ascending: false });
  if (error) return res.status(500).send('Server error.');
  res.json(await M.signRows(supabase, POSTS, rows || [], 'photo_path', 'photo_url'));
});

// --- Announcements: create (can target colleges and/or batches, and can also be emailed) ---
// Body: { title, content, target_colleges: "A, B", target_batches: "2015, 2016", send_email: true|false }
// Leave both targets empty to send to everyone. If both are filled, an alumna must match both.
// Multipart when a photo is attached (field "photo"), JSON otherwise
router.post('/announcements', M.acceptPhoto('photo'), async (req, res) => {
  const { title, content, target_colleges, target_batches, send_email } = req.body;
  if (!title || !content) return res.status(400).send('Title and content are required.');
  if (req.file && !M.isPhoto(req.file.buffer)) return res.status(400).send('The photo must be a real JPG, PNG or WebP image.');

  const colleges = H.toList(target_colleges);
  const batches = H.toIntList(target_batches);
  const audience = { target_colleges: colleges, target_batches: batches };

  const { data: created, error } = await supabase
    .from('announcements')
    .insert([{ title, content, published: true, created_by: req.session.user.id, ...audience }])
    .select('id');
  if (error || !created || !created.length) return res.status(500).send('Failed to create announcement.');
  const annId = created[0].id;

  // The post stands even if the photo fails; staff get a warning instead
  let warning;
  if (req.file) {
    const saved = await M.savePhoto(supabase, { bucket: POSTS, table: 'announcements', id: annId, prefix: 'announcement', pathColumn: 'photo_path', file: req.file });
    if (saved.error) warning = 'The announcement was posted, but ' + saved.error.charAt(0).toLowerCase() + saved.error.slice(1);
  }

  // optional email to the matching verified alumni
  let recipients = 0;
  if (send_email === true || send_email === 'true') {
    const { data: people } = await supabase
      .from('alumni_profiles')
      .select('first_name, email, college, batch_year, users(email)')
      .eq('is_verified', true)
      .eq('claim_status', 'active');
    const seen = new Set();
    const targets = (people || [])
      .filter((p) => H.matchesAudience(p, audience))
      .map((p) => ({ first_name: p.first_name, to: (p.users && p.users.email) || p.email }))
      .filter((t) => H.isEmail(t.to) && !seen.has(t.to.toLowerCase()) && seen.add(t.to.toLowerCase()));
    recipients = targets.length;
    await supabase.from('announcements').update({ recipients_count: recipients }).eq('id', annId);

    // send in the background so the staff member does not wait
    setImmediate(async () => {
      let sent = 0;
      for (const t of targets) {
        const ok = await sendMail({
          to: t.to,
          subject: 'TechniConnect announcement: ' + title,
          text: 'Hi ' + (t.first_name || 'there') + ',\n\n' + content + '\n\nLog in to TechniConnect to see all announcements.'
        });
        if (ok) sent++;
      }
      await supabase.from('announcements').update({ emailed_count: sent }).eq('id', annId);
    });
  }

  res.json({ success: true, recipients, warning });
});

// --- Announcements: toggle published / update ---
router.post('/announcements/:id', async (req, res) => {
  const { title, content, published } = req.body;
  const updates = {};
  if (title !== undefined) updates.title = title;
  if (content !== undefined) updates.content = content;
  if (published !== undefined) updates.published = published === true || published === 'true';
  const { error } = await supabase
    .from('announcements')
    .update(updates)
    .eq('id', req.params.id);
  if (error) return res.status(500).send('Update failed.');
  res.json({ success: true });
});

// --- Announcements: delete ---
router.delete('/announcements/:id', async (req, res) => {
  const { data: gone, error } = await supabase
    .from('announcements')
    .delete()
    .eq('id', req.params.id)
    .select('photo_path');
  if (error) return res.status(500).send('Delete failed.');
  await M.removePhotos(supabase, POSTS, (gone || []).map((g) => g.photo_path));
  res.json({ success: true });
});

// --- Staff: search/filter/sort/view alumni records ---
// Query params: q, college, batch_year, verified (true|false), sort, order (asc|desc)
const SORTABLE = ['last_name', 'first_name', 'email', 'batch_year', 'college', 'program',
                  'is_verified', 'show_in_directory', 'created_at'];

router.get('/alumni-records', async (req, res) => {
  const { q, college, batch_year, verified, sort, order } = req.query;
  let query = supabase
    .from('alumni_profiles')
    .select('*, users(email)');

  const s = clean(q);
  if (s) {
    query = query.or(
      `first_name.ilike.%${s}%,last_name.ilike.%${s}%,student_id.ilike.%${s}%,` +
      `email.ilike.%${s}%,college.ilike.%${s}%,program.ilike.%${s}%`
    );
  }
  if (clean(college)) query = query.ilike('college', `%${clean(college)}%`);
  if (batch_year && !isNaN(parseInt(batch_year))) query = query.eq('batch_year', parseInt(batch_year));
  if (verified === 'true' || verified === 'false') query = query.eq('is_verified', verified === 'true');

  const sortCol = SORTABLE.includes(sort) ? sort : 'created_at';
  const ascending = sort ? order !== 'desc' : false; // default: newest first
  query = query.order(sortCol, { ascending, nullsFirst: false });

  const { data: rows, error } = await query;
  if (error) return res.status(500).send('Server error.');
  res.json(rows || []);
});

router.get('/alumni-records/:id', async (req, res) => {
  const { data: row, error } = await supabase
    .from('alumni_profiles')
    .select('*, users(email)')
    .eq('id', req.params.id)
    .limit(1)
    .single();

  if (error || !row) return res.status(404).send('Record not found.');
  res.json(row);
});

router.post('/alumni-records/:id', async (req, res) => {
  const { first_name, middle_name, last_name, batch_year, college, program, email, contact_number, address } = req.body;
  const { error } = await supabase
    .from('alumni_profiles')
    .update({
      first_name, middle_name: middle_name || null, last_name,
      batch_year: batch_year ? parseInt(batch_year) : null, college,
      program: program || null, email,
      contact_number, address, updated_at: new Date().toISOString()
    })
    .eq('id', req.params.id);

  if (error) return res.status(500).send('Update failed.');
  res.json({ success: true, message: 'Record updated.' });
});

// --- Job offers (staff) ---
function toList(v) {
  if (Array.isArray(v)) return v.map((x) => String(x).trim()).filter(Boolean);
  if (typeof v === 'string') return v.split(',').map((x) => x.trim()).filter(Boolean);
  return [];
}

router.get('/job-offers', async (req, res) => {
  const { data: rows, error } = await supabase
    .from('job_offers')
    .select('*')
    .order('created_at', { ascending: false });
  if (error) return res.status(500).send('Server error.');
  res.json(await J.attachPhotoUrls(supabase, rows || []));
});

// Accepts JSON or multipart (multipart when a company photo is attached)
router.post('/job-offers', acceptPhoto, async (req, res) => {
  const b = req.body;
  const required = ['company_name', 'job_title', 'requirements', 'qualifications', 'contact_numbers'];
  for (const f of required) {
    if (!b[f] || !String(b[f]).trim()) {
      return res.status(400).send('Company name, job title, requirements, qualifications, and contact numbers are required.');
    }
  }
  const details = J.readDetails(b);
  if (details.error) return res.status(400).send(details.error);
  const photo = req.file ? J.isPhoto(req.file.buffer) : null;
  if (req.file && !photo) return res.status(400).send('The company logo must be a real JPG, PNG or WebP image.');

  const { data: created, error } = await supabase.from('job_offers').insert([{
    company_name: b.company_name.trim(),
    job_title: b.job_title.trim(),
    description: b.description ? b.description.trim() : null,
    requirements: b.requirements.trim(),
    qualifications: b.qualifications.trim(),
    contact_numbers: b.contact_numbers.trim(),
    contact_email: b.contact_email ? b.contact_email.trim() : null,
    location: b.location ? b.location.trim() : null,
    employment_type: b.employment_type || null,
    salary_range: b.salary_range ? b.salary_range.trim() : null,
    application_deadline: b.application_deadline || null,
    target_colleges: toList(b.target_colleges),
    target_programs: toList(b.target_programs),
    ...details.value,
    published: true
  }]).select('id').single();

  if (error) {
    console.error('[job-offers] insert failed:', error.message);
    return res.status(500).send('Failed to create job offer.');
  }

  // Upload the photo after the offer exists, so its path can include the job id.
  // If the upload fails the offer still stands, and staff are told.
  if (photo) {
    const saved = await M.savePhoto(supabase, { bucket: J.BUCKET, table: 'job_offers', id: created.id, prefix: 'job', pathColumn: 'company_photo_path', file: req.file });
    if (saved.error) return res.json({ success: true, warning: 'The offer was posted, but the logo could not be uploaded.' });
  }
  res.json({ success: true });
});

// Toggle published
router.post('/job-offers/:id', async (req, res) => {
  const { published } = req.body;
  if (published === undefined) return res.status(400).send('Nothing to update.');
  const { error } = await supabase
    .from('job_offers')
    .update({ published: published === true || published === 'true' })
    .eq('id', req.params.id);
  if (error) return res.status(500).send('Update failed.');
  res.json({ success: true });
});

router.delete('/job-offers/:id', async (req, res) => {
  const { data: gone, error } = await supabase
    .from('job_offers')
    .delete()
    .eq('id', req.params.id)
    .select('company_photo_path');
  if (error) return res.status(500).send('Delete failed.');
  // Remove the photo too, so no orphan files stay in storage
  await M.removePhotos(supabase, J.BUCKET, (gone || []).map((g) => g.company_photo_path));
  res.json({ success: true });
});

module.exports = router;