// Feature 5 (staff side): create records for graduates from before the system, review claims, keep an audit trail.
// Mounted at /staff/graduates (staff only)
//
//   GET  /                     list graduate records (?status=&q=&batch_year=&page=)
//   POST /                     create ONE unclaimed record
//   POST /import               CSV upload (validated, duplicates rejected, logged)
//   GET  /import-template      CSV template
//   GET  /imports              import log
//   POST /:id                  edit an unclaimed record
//   POST /:id/revoke           unlink a claim (disables the account)
//   POST /:id/state            locked | deceased | merged | unclaimed | active
//   GET  /claims               Tier 2 review queue (?status=pending|approved|rejected|expired)
//   GET  /claims/:id/document  short-lived link to the uploaded ID (?type=id|supporting)
//   POST /claims/:id/decision  approve | reject | needs_info
//   GET  /audit-log
const express = require('express');
const router = express.Router();
const multer = require('multer');
const { createClient } = require('@supabase/supabase-js');
const { sendMail } = require('../lib/mail');
const { audit } = require('../lib/audit');
const { notifyClaimed, appUrl } = require('../lib/claim-notify');
const H = require('../lib/helpers');

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
const BUCKET = 'claim-documents';
const PAGE_SIZE = 100;

const RECORD_COLUMNS =
  'id, student_id, first_name, middle_name, last_name, name_at_graduation, current_name, also_known_as, ' +
  'batch_year, college, program, birthdate, email, contact_number, claim_status, source, claimed_at, created_at';

// escape % _ \ so a value can be used with ilike as an exact (case-insensitive) match
const likeExact = (s) => String(s || '').replace(/[%_\\]/g, '\\$&');

// ---------- validation shared by "create one" and "import" ----------
function validateRecord(r) {
  const out = {
    student_id: H.formatStudentId(r.student_id),
    first_name: String(r.first_name || '').trim(),
    middle_name: String(r.middle_name || '').trim() || null,
    last_name: String(r.last_name || '').trim(),
    batch_year: parseInt(r.batch_year, 10),
    college: String(r.college || '').trim() || null,
    program: String(r.program || '').trim(),
    birthdate: String(r.birthdate || '').trim(),
    email: String(r.email || '').trim() || null,
    contact_number: String(r.contact_number || '').trim() || null,
    also_known_as: H.toList(r.also_known_as)
  };
  if (!String(r.student_id || '').trim()) return { error: 'Student ID is required.' };
  if (!out.student_id) return { error: 'Student ID must look like 21-1234-567 (year enrolled, 4 digits, 3 digits).' };
  if (!out.first_name || !out.last_name) return { error: 'First name and last name (as during or before graduation) are required.' };
  if (!Number.isInteger(out.batch_year) || out.batch_year < 1950 || out.batch_year > 2100) return { error: 'Batch year must be between 1950 and 2100.' };
  if (!out.program) return { error: 'Program is required.' };
  if (!H.studentIdFitsBatch(out.student_id, out.batch_year)) return { error: 'The first 2 digits of the student ID (year enrolled) do not fit the batch year.' };
  if (!H.isIsoDate(out.birthdate)) return { error: 'Birthdate must be in YYYY-MM-DD format.' };
  if (out.birthdate < '1900-01-01' || out.birthdate > new Date().toISOString().slice(0, 10)) return { error: 'Birthdate is not realistic.' };
  if (out.email && !H.isEmail(out.email)) return { error: 'Email format is invalid.' };
  out.name_at_graduation = H.fullName(out.first_name, out.middle_name, out.last_name);
  return { value: out };
}

const dupKey = (r) => H.normId(r.student_id) + '|' + String(r.program).trim().toLowerCase() + '|' + r.batch_year;

async function removeDocs(c) {
  const paths = [c.id_document_path, c.supporting_doc_path].filter(Boolean);
  if (paths.length) {
    const { error } = await supabase.storage.from(BUCKET).remove(paths);
    if (error) console.error('[graduates] could not delete documents:', error.message);
  }
  await supabase.from('claim_requests').update({ id_document_path: null, supporting_doc_path: null }).eq('id', c.id);
}

// Pending claims that were never reviewed expire, and the record becomes claimable again
async function sweepExpired() {
  const { data } = await supabase
    .from('claim_requests').update({ status: 'expired' })
    .eq('status', 'pending').lt('expires_at', new Date().toISOString())
    .select('id, profile_id, id_document_path, supporting_doc_path');
  for (const c of data || []) {
    await supabase.from('alumni_profiles').update({ claim_status: 'unclaimed' }).eq('id', c.profile_id).eq('claim_status', 'claim_pending');
    await removeDocs(c);
  }
}

// =================== records ===================
router.get('/', async (req, res) => {
  const { status, q, batch_year, page } = req.query;
  let query = supabase
    .from('alumni_profiles').select(RECORD_COLUMNS, { count: 'exact' })
    .in('source', ['staff_created', 'csv_import'])
    .order('created_at', { ascending: false });

  if (['unclaimed', 'claim_pending', 'active', 'locked', 'deceased', 'merged', 'rejected'].includes(status)) query = query.eq('claim_status', status);
  const s = H.cleanFilter(q);
  if (s) query = query.or('first_name.ilike.%' + s + '%,last_name.ilike.%' + s + '%,student_id.ilike.%' + s + '%,program.ilike.%' + s + '%');
  if (batch_year && !isNaN(parseInt(batch_year, 10))) query = query.eq('batch_year', parseInt(batch_year, 10));

  const p = Math.max(parseInt(page, 10) || 0, 0);
  query = query.range(p * PAGE_SIZE, p * PAGE_SIZE + PAGE_SIZE - 1);
  const { data, error, count } = await query;
  if (error) return res.status(500).json({ error: 'Server error.' });
  res.json({ records: data || [], total: count || 0, page: p, page_size: PAGE_SIZE });
});

router.post('/', async (req, res) => {
  const v = validateRecord(req.body || {});
  if (v.error) return res.status(400).json({ error: v.error });
  const r = v.value;

  const { data: dup } = await supabase
    .from('alumni_profiles').select('id')
    .eq('student_id_norm', H.normId(r.student_id)).eq('batch_year', r.batch_year)
    .ilike('program', likeExact(r.program)).limit(1);
  if (dup && dup.length) return res.status(409).json({ error: 'A record with the same student ID, program, and batch already exists.' });

  const { data, error } = await supabase
    .from('alumni_profiles')
    .insert([{ ...r, claim_status: 'unclaimed', is_verified: false, source: 'staff_created' }])
    .select('id');
  if (error) {
    if (error.code === '23505') return res.status(409).json({ error: 'A record with the same student ID, program, and batch already exists.' });
    console.error('[graduates] create failed:', error.message);
    return res.status(500).json({ error: 'Could not create the record.' });
  }
  await audit(req, 'record.created', 'alumni_profile', data[0].id, { student_id: r.student_id, batch_year: r.batch_year });
  res.json({ success: true, id: data[0].id });
});

// ---------- CSV import ----------
const HEADER_ALIASES = {
  id_number: 'student_id', student_number: 'student_id', student_no: 'student_id', studentid: 'student_id',
  firstname: 'first_name', given_name: 'first_name', middlename: 'middle_name', lastname: 'last_name', surname: 'last_name',
  batch: 'batch_year', year_graduated: 'batch_year', graduation_year: 'batch_year',
  course: 'program', degree: 'program', department: 'college',
  birth_date: 'birthdate', dob: 'birthdate', date_of_birth: 'birthdate',
  contact: 'contact_number', mobile: 'contact_number', phone: 'contact_number', email_address: 'email',
  aka: 'also_known_as'
};
const normHeader = (h) => {
  const k = String(h || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
  return HEADER_ALIASES[k] || k;
};

const csvUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } });

router.get('/import-template', (req, res) => {
  res.type('text/csv').attachment('graduate-records-template.csv').send(
    'student_id,first_name,middle_name,last_name,batch_year,college,program,birthdate,email,contact_number,also_known_as\n' +
    '05-0123-456,Maria,Santos,Dela Cruz,2009,College of Engineering and Architecture,BS Computer Engineering,1987-04-23,maria@example.com,09171234567,"Maria S. Reyes"\n'
  );
});

router.post('/import', (req, res, next) => csvUpload.single('file')(req, res, (err) => {
  if (err) return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'The CSV must be 5 MB or smaller.' : err.message });
  next();
}), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Choose a CSV file.' });
  const rows = H.parseCsv(req.file.buffer.toString('utf8'));
  if (rows.length < 2) return res.status(400).json({ error: 'The file has no data rows.' });
  if (rows.length - 1 > 5000) return res.status(400).json({ error: 'Import at most 5000 rows at a time.' });

  const headers = rows[0].map(normHeader);
  const required = ['student_id', 'first_name', 'last_name', 'batch_year', 'program', 'birthdate'];
  const missing = required.filter((h) => !headers.includes(h));
  if (missing.length) return res.status(400).json({ error: 'Missing column(s): ' + missing.join(', ') + '. Download the template to see the format.' });

  const rejected = [];
  const good = [];
  const seen = new Set();
  rows.slice(1).forEach((cells, i) => {
    const line = i + 2; // spreadsheet line number (header is line 1)
    const obj = {};
    headers.forEach((h, idx) => { obj[h] = cells[idx]; });
    const v = validateRecord(obj);
    if (v.error) return rejected.push({ line, student_id: String(obj.student_id || ''), reason: v.error });
    const key = dupKey(v.value);
    if (seen.has(key)) return rejected.push({ line, student_id: v.value.student_id, reason: 'Duplicate inside this file.' });
    seen.add(key);
    good.push({ line, value: v.value, key });
  });

  // duplicates already in the database (student id + program + batch)
  const ids = [...new Set(good.map((g) => H.normId(g.value.student_id)))];
  const existing = new Set();
  for (let i = 0; i < ids.length; i += 200) {
    const { data } = await supabase
      .from('alumni_profiles').select('student_id, program, batch_year').in('student_id_norm', ids.slice(i, i + 200));
    (data || []).forEach((r) => existing.add(dupKey(r)));
  }
  const toInsert = [];
  good.forEach((g) => {
    if (existing.has(g.key)) rejected.push({ line: g.line, student_id: g.value.student_id, reason: 'Already exists in the database.' });
    else toInsert.push(g);
  });

  let imported = 0;
  for (let i = 0; i < toInsert.length; i += 200) {
    const chunk = toInsert.slice(i, i + 200);
    const payload = chunk.map((g) => ({ ...g.value, claim_status: 'unclaimed', is_verified: false, source: 'csv_import' }));
    const { error } = await supabase.from('alumni_profiles').insert(payload);
    if (!error) { imported += chunk.length; continue; }
    // one bad row spoiled the chunk: retry row by row so the good ones still go in
    for (const g of chunk) {
      const { error: e2 } = await supabase
        .from('alumni_profiles').insert([{ ...g.value, claim_status: 'unclaimed', is_verified: false, source: 'csv_import' }]);
      if (e2) rejected.push({ line: g.line, student_id: g.value.student_id, reason: 'Could not save this row.' });
      else imported++;
    }
  }

  rejected.sort((a, b) => a.line - b.line);
  const total = rows.length - 1;
  await supabase.from('import_batches').insert([{
    uploaded_by: req.session.user.id, filename: String(req.file.originalname || '').slice(0, 200),
    total_rows: total, imported_rows: imported, rejected_rows: rejected.length, rejected_detail: rejected.slice(0, 500)
  }]);
  await audit(req, 'records.imported', 'import', null, { total, imported, rejected: rejected.length });
  res.json({ success: true, total, imported, rejected: rejected.length, rejected_rows: rejected.slice(0, 100) });
});

router.get('/imports', async (req, res) => {
  const { data, error } = await supabase
    .from('import_batches').select('id, filename, total_rows, imported_rows, rejected_rows, created_at, users(email)')
    .order('id', { ascending: false }).limit(20);
  if (error) return res.status(500).json({ error: 'Server error.' });
  res.json(data || []);
});

// =================== claims (Tier 2 review) ===================
router.get('/claims', async (req, res) => {
  await sweepExpired();
  const status = ['pending', 'approved', 'rejected', 'expired'].includes(req.query.status) ? req.query.status : 'pending';
  const { data, error } = await supabase
    .from('claim_requests')
    .select('id, profile_id, email, status, admin_notes, created_at, expires_at, id_document_path, supporting_doc_path, ' +
      'alumni_profiles(student_id, first_name, middle_name, last_name, name_at_graduation, current_name, batch_year, college, program, birthdate, email, contact_number)')
    .eq('status', status).order('created_at', { ascending: true }).limit(200);
  if (error) return res.status(500).json({ error: 'Server error.' });
  res.json((data || []).map((c) => ({
    id: c.id, profile_id: c.profile_id, email: c.email, status: c.status, admin_notes: c.admin_notes,
    created_at: c.created_at, expires_at: c.expires_at,
    has_id: !!c.id_document_path, has_supporting: !!c.supporting_doc_path,
    record: c.alumni_profiles
  })));
});

router.get('/claims/:id/document', async (req, res) => {
  const { data } = await supabase
    .from('claim_requests').select('id, id_document_path, supporting_doc_path').eq('id', req.params.id).limit(1);
  const c = data && data[0];
  const filePath = c && (req.query.type === 'supporting' ? c.supporting_doc_path : c.id_document_path);
  if (!filePath) return res.status(404).json({ error: 'No document on file (it is deleted after the decision).' });
  const { data: signed, error } = await supabase.storage.from(BUCKET).createSignedUrl(filePath, 120);
  if (error || !signed) return res.status(500).json({ error: 'Could not open the document.' });
  await audit(req, 'claim.document_viewed', 'claim_request', c.id, { type: req.query.type === 'supporting' ? 'supporting' : 'id' });
  res.json({ url: signed.signedUrl, expires_in_seconds: 120 });
});

router.post('/claims/:id/decision', async (req, res) => {
  const { action, notes, current_name, name_change_note } = req.body || {};
  if (!['approve', 'reject', 'needs_info'].includes(action)) return res.status(400).json({ error: 'Invalid action.' });
  if ((action === 'reject' || action === 'needs_info') && !String(notes || '').trim()) {
    return res.status(400).json({ error: 'Write a short note for the claimant.' });
  }

  const { data } = await supabase.from('claim_requests').select('*').eq('id', req.params.id).eq('status', 'pending').limit(1);
  const c = data && data[0];
  if (!c) return res.status(404).json({ error: 'Claim not found or already decided.' });
  if (new Date(c.expires_at) < new Date()) return res.status(400).json({ error: 'This claim expired. The record is open to be claimed again.' });

  const reviewed = { reviewed_by: req.session.user.id, reviewed_at: new Date().toISOString() };
  const cleanNotes = String(notes || '').trim() || null;

  if (action === 'needs_info') {
    await supabase.from('claim_requests').update({ admin_notes: cleanNotes }).eq('id', c.id);
    await audit(req, 'claim.needs_info', 'claim_request', c.id, { notes: cleanNotes });
    await sendMail({
      to: c.email,
      subject: 'TechniConnect: more information needed for your claim',
      text: 'Hello,\n\nAlumni Affairs needs more information to finish verifying your alumni record:\n\n' + cleanNotes +
        '\n\nPlease reply to this email or visit the Alumni Affairs office with the requested document (for example a marriage certificate if your name changed).'
    });
    return res.json({ success: true, message: 'The claimant was emailed.' });
  }

  if (action === 'reject') {
    await supabase.from('claim_requests').update({ status: 'rejected', admin_notes: cleanNotes, ...reviewed }).eq('id', c.id);
    await supabase.from('alumni_profiles').update({ claim_status: 'unclaimed' }).eq('id', c.profile_id).eq('claim_status', 'claim_pending');
    await removeDocs(c);
    await audit(req, 'claim.rejected', 'claim_request', c.id, { notes: cleanNotes });
    await sendMail({
      to: c.email,
      subject: 'TechniConnect: your claim was not approved',
      text: 'Hello,\n\nAlumni Affairs could not approve your claim.\n\nReason: ' + cleanNotes +
        '\n\nYour uploaded documents were deleted. You may try again or visit the Alumni Affairs office.'
    });
    return res.json({ success: true, message: 'Claim rejected and documents deleted.' });
  }

  // approve: create the account and link the record in one transaction
  const { error } = await supabase.rpc('claim_profile', {
    p_profile_id: c.profile_id, p_email: c.email, p_password_hash: c.password_hash, p_allowed_status: ['claim_pending']
  });
  if (error) {
    if (error.code === '23505') return res.status(409).json({ error: 'That email is already used by another account. Reject this claim and ask the person to apply again with a different email.' });
    if (String(error.message || '').indexOf('RECORD_NOT_AVAILABLE') !== -1) return res.status(409).json({ error: 'The record is no longer waiting for a claim.' });
    console.error('[graduates] approve failed:', error.message);
    return res.status(500).json({ error: 'Could not approve the claim.' });
  }

  // name changed (for example after marriage): keep the old name as "also known as"
  const newName = String(current_name || '').trim();
  if (newName) {
    const { data: prof } = await supabase.from('alumni_profiles').select('also_known_as, name_at_graduation').eq('id', c.profile_id).limit(1);
    const aka = new Set((prof && prof[0] && prof[0].also_known_as) || []);
    if (prof && prof[0] && prof[0].name_at_graduation) aka.add(prof[0].name_at_graduation);
    await supabase.from('alumni_profiles').update({ current_name: newName, also_known_as: [...aka] }).eq('id', c.profile_id);
  }

  await supabase.from('claim_requests').update({ status: 'approved', admin_notes: cleanNotes, ...reviewed }).eq('id', c.id);
  await removeDocs(c);
  await audit(req, 'claim.approved', 'claim_request', c.id, {
    profile_id: c.profile_id, current_name: newName || null, name_change_note: String(name_change_note || '').trim() || null
  });

  await sendMail({
    to: c.email,
    subject: 'TechniConnect: your claim was approved',
    text: 'Good news! Your alumni record was verified.\n\nLog in at ' + appUrl() + '/login with the email ' + c.email + ' and the password you chose.'
  });
  notifyClaimed(c.profile_id, c.email).catch(() => {});
  res.json({ success: true, message: 'Claim approved. The alumna can log in now.' });
});

// =================== audit log ===================
router.get('/audit-log', async (req, res) => {
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 100, 1), 500);
  const { data, error } = await supabase
    .from('audit_log').select('id, action, target_type, target_id, details, created_at, users(email)')
    .order('id', { ascending: false }).limit(limit);
  if (error) return res.status(500).json({ error: 'Server error.' });
  res.json(data || []);
});

// =================== single record actions (keep AFTER the fixed paths above) ===================
router.post('/:id/revoke', async (req, res) => {
  const reason = String((req.body && req.body.reason) || '').trim();
  if (!reason) return res.status(400).json({ error: 'A reason is required.' });

  const { data } = await supabase
    .from('alumni_profiles').select('id, user_id, claim_status').eq('id', req.params.id).limit(1);
  const p = data && data[0];
  if (!p) return res.status(404).json({ error: 'Record not found.' });
  if (!p.user_id) return res.status(400).json({ error: 'This record has no linked account.' });

  const { data: u } = await supabase.from('users').select('email').eq('id', p.user_id).limit(1);
  const oldEmail = u && u[0] ? u[0].email : null;
  // disable the old login and free its email address so the real owner can claim again
  await supabase.from('users')
    .update({ is_active: false, email: 'revoked-' + p.user_id + '-' + Date.now() + '@revoked.invalid' }).eq('id', p.user_id);
  const { error } = await supabase.from('alumni_profiles').update({
    user_id: null, claim_status: 'unclaimed', is_verified: false, alumni_number: null,
    show_in_directory: false, allow_chat: false, allow_entry_tracking: false
  }).eq('id', p.id);
  if (error) return res.status(500).json({ error: 'Could not unlink the record.' });

  await audit(req, 'claim.revoked', 'alumni_profile', p.id, { reason, old_user_id: p.user_id, old_email: oldEmail });
  res.json({ success: true, message: 'Claim revoked. The record is unclaimed again.' });
});

router.post('/:id/state', async (req, res) => {
  const state = req.body && req.body.state;
  const note = String((req.body && req.body.note) || '').trim();
  if (!['unclaimed', 'active', 'locked', 'deceased', 'merged'].includes(state)) return res.status(400).json({ error: 'Invalid state.' });

  const { data } = await supabase
    .from('alumni_profiles').select('id, user_id, claim_status').eq('id', req.params.id).limit(1);
  const p = data && data[0];
  if (!p) return res.status(404).json({ error: 'Record not found.' });
  if (state === 'unclaimed' && p.user_id) return res.status(400).json({ error: 'Use "Revoke claim" for a record that has an account.' });
  if (state === 'active' && !p.user_id) return res.status(400).json({ error: 'Only a claimed record can be set to active.' });
  if (p.claim_status === 'claim_pending') return res.status(400).json({ error: 'Decide the pending claim first.' });

  const updates = { claim_status: state };
  if (state !== 'active') Object.assign(updates, { show_in_directory: false, allow_chat: false, allow_entry_tracking: false });
  const { error } = await supabase.from('alumni_profiles').update(updates).eq('id', p.id);
  if (error) return res.status(500).json({ error: 'Update failed.' });
  if (p.user_id) await supabase.from('users').update({ is_active: state === 'active' }).eq('id', p.user_id);

  await audit(req, 'record.state_changed', 'alumni_profile', p.id, { from: p.claim_status, to: state, note });
  res.json({ success: true });
});

router.post('/:id', async (req, res) => {
  const { data } = await supabase.from('alumni_profiles').select('id, claim_status').eq('id', req.params.id).limit(1);
  const p = data && data[0];
  if (!p) return res.status(404).json({ error: 'Record not found.' });
  if (p.claim_status !== 'unclaimed') return res.status(400).json({ error: 'Only unclaimed records can be edited here.' });

  const v = validateRecord(req.body || {});
  if (v.error) return res.status(400).json({ error: v.error });
  const { error } = await supabase
    .from('alumni_profiles').update({ ...v.value, updated_at: new Date().toISOString() }).eq('id', p.id);
  if (error) {
    if (error.code === '23505') return res.status(409).json({ error: 'Another record has the same student ID, program, and batch.' });
    return res.status(500).json({ error: 'Update failed.' });
  }
  await audit(req, 'record.updated', 'alumni_profile', p.id, {});
  res.json({ success: true });
});

module.exports = router;
