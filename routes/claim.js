// Feature 5 (alumni side): claim a record that staff created for graduates from before the system.
// PUBLIC routes (no login needed), so mount this BEFORE any login guard.   Mounted at /claim
//
//   Tier 1  POST /claim/start            student ID + surname + birthdate -> one-time code to the contact on file
//           POST /claim/verify           code + password -> account created and linked in one transaction
//   Tier 3  POST /claim/search           surname + program + batch -> masked candidates
//   Tier 2  POST /claim/request/start    new email -> one-time code to that email
//           POST /claim/request/submit   code + password + ID upload -> goes to the staff review queue
//   Safety  GET/POST /claim/not-me       "this wasn't me" link sent to the contact on file
//
// Privacy choices:
//   - answers never reveal whether a record exists (same reply for match and no match)
//   - codes expire in 10 minutes and die after 5 wrong tries; every endpoint is rate limited
//   - claimed accounts start with the most private settings
//   - ID photos go to a PRIVATE bucket and are deleted as soon as staff decide
const express = require('express');
const router = express.Router();
const path = require('path');
const multer = require('multer');
const bcrypt = require('bcryptjs');
const { createClient } = require('@supabase/supabase-js');
const { sendMail, sendSms } = require('../lib/mail');
const { audit } = require('../lib/audit');
const { notifyClaimed } = require('../lib/claim-notify');
const H = require('../lib/helpers');

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

const BUCKET = 'claim-documents';
const CODE_TTL_MS = 10 * 60 * 1000;
const REQUEST_TTL_DAYS = 14;
const MAX_ATTEMPTS = 5;
const BAD_CODE = 'That code is invalid or has expired. Please start again.';
const GENERIC_START =
  'If the details match our records, we sent a 6-digit code to the contact we have on file. ' +
  'The code works for 10 minutes. If nothing arrives, your contact details may be outdated: use "My contact details are outdated" below.';

const limiter = H.rateLimit(15, 15 * 60 * 1000);

// ---------- helpers ----------
async function findClaimable({ student_id, last_name, birthdate, batch_year }) {
  const sid = H.normId(student_id);
  if (!sid || !String(last_name || '').trim()) return null;
  const { data, error } = await supabase
    .from('alumni_profiles')
    .select('id, first_name, last_name, also_known_as, batch_year, birthdate, email, contact_number')
    .eq('student_id_norm', sid).is('user_id', null).eq('claim_status', 'unclaimed').limit(25);
  if (error || !data) return null;
  let matches = data.filter((p) => H.sameSurname(p, last_name));
  if (birthdate) matches = matches.filter((p) => p.birthdate === birthdate);
  if (batch_year) matches = matches.filter((p) => String(p.batch_year) === String(batch_year));
  return matches.length === 1 ? matches[0] : null; // an ambiguous match is treated as no match
}

async function getUnclaimedById(id) {
  const { data } = await supabase
    .from('alumni_profiles')
    .select('id, first_name, last_name, email, contact_number')
    .eq('id', id).is('user_id', null).eq('claim_status', 'unclaimed').limit(1);
  return data && data.length ? data[0] : null;
}

function pickContact(p) {
  if (H.isEmail(p.email)) return { channel: 'email', to: String(p.email).trim() };
  if (String(p.contact_number || '').replace(/\D/g, '').length >= 7) return { channel: 'mobile', to: String(p.contact_number).trim() };
  return null;
}

async function tooManyCodes(profileId) {
  const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const { count } = await supabase
    .from('claim_codes').select('id', { count: 'exact', head: true })
    .eq('profile_id', profileId).gte('created_at', since);
  return (count || 0) >= 5;
}

async function issueCode({ ticket, profileId, purpose, channel, to }) {
  const code = H.randomCode();
  const { error } = await supabase.from('claim_codes').insert([{
    ticket_hash: H.sha256(ticket),
    profile_id: profileId,
    purpose,
    channel,
    destination: to,
    code_hash: H.hmac(ticket + ':' + code),
    expires_at: new Date(Date.now() + CODE_TTL_MS).toISOString()
  }]);
  if (error) { console.error('[claim] could not store code:', error.message); return; }

  const text = 'Your TechniConnect verification code is ' + code + '.\nIt expires in 10 minutes. If you did not ask for it, ignore this message.';
  if (channel === 'email') await sendMail({ to, subject: 'TechniConnect verification code', text });
  else await sendSms(to, text);
}

// Returns { row } when the code is right, otherwise { error }
async function checkCode(ticket, purpose, code) {
  const t = String(ticket || '');
  if (!/^[a-f0-9]{48}$/.test(t) || !/^\d{6}$/.test(String(code || ''))) return { error: BAD_CODE };
  const { data } = await supabase
    .from('claim_codes').select('*').eq('ticket_hash', H.sha256(t)).eq('purpose', purpose).limit(1);
  const row = data && data[0];
  if (!row || row.used_at || new Date(row.expires_at) < new Date() || row.attempts >= MAX_ATTEMPTS) return { error: BAD_CODE };
  if (!H.safeEqual(row.code_hash, H.hmac(t + ':' + String(code)))) {
    await supabase.from('claim_codes').update({ attempts: row.attempts + 1 }).eq('id', row.id);
    return { error: BAD_CODE };
  }
  return { row };
}

function passwordProblem(pw) {
  const s = String(pw || '');
  if (s.length < 8) return 'Use a password with at least 8 characters.';
  if (s.length > 72) return 'Passwords can be at most 72 characters.';
  return null;
}

// ---------- the page ----------
router.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'claim.html'));
});

// ---------- Tier 1 ----------
router.post('/start', limiter, async (req, res) => {
  const { student_id, last_name, birthdate, batch_year } = req.body || {};
  if (!student_id || !last_name || !H.isIsoDate(birthdate)) {
    return res.status(400).json({ error: 'Student ID, last name, and birthdate are required.' });
  }
  const ticket = H.randomToken(24);
  try {
    const profile = await findClaimable({ student_id, last_name, birthdate, batch_year });
    if (profile) {
      const contact = pickContact(profile);
      if (contact && !(await tooManyCodes(profile.id))) {
        await issueCode({ ticket, profileId: profile.id, purpose: 'tier1', channel: contact.channel, to: contact.to });
      }
    }
  } catch (e) {
    console.error('[claim/start]', e.message);
  }
  // same answer whether or not a record matched
  res.json({ ok: true, ticket, message: GENERIC_START });
});

router.post('/verify', limiter, async (req, res) => {
  const { ticket, code, password, email, accept_privacy } = req.body || {};
  if (accept_privacy !== true && accept_privacy !== 'true') {
    return res.status(400).json({ error: 'Please accept the privacy notice to continue.' });
  }
  const pwProblem = passwordProblem(password);
  if (pwProblem) return res.status(400).json({ error: pwProblem });

  const chk = await checkCode(ticket, 'tier1', code);
  if (chk.error) return res.status(400).json({ error: chk.error });
  const row = chk.row;

  const loginEmail = row.channel === 'email' ? row.destination : String(email || '').trim();
  if (!H.isEmail(loginEmail)) return res.status(400).json({ error: 'Enter a valid email address to use for login.' });

  // use the code only once
  const { data: used } = await supabase
    .from('claim_codes').update({ used_at: new Date().toISOString() }).eq('id', row.id).is('used_at', null).select('id');
  if (!used || !used.length) return res.status(400).json({ error: BAD_CODE });

  const hash = await bcrypt.hash(String(password), 10);
  const { error } = await supabase.rpc('claim_profile', {
    p_profile_id: row.profile_id,
    p_email: loginEmail,
    p_password_hash: hash,
    p_allowed_status: ['unclaimed']
  });
  if (error) {
    const msg = String(error.message || '');
    if (error.code === '23505') {
      await supabase.from('claim_codes').update({ used_at: null }).eq('id', row.id); // let her retry with another email
      return res.status(409).json({ error: 'An account with that email already exists. Log in instead, or use a different email.' });
    }
    if (msg.indexOf('RECORD_NOT_AVAILABLE') !== -1) {
      return res.status(409).json({ error: 'This record is no longer available to claim. Please contact the Alumni Affairs office.' });
    }
    console.error('[claim/verify] rpc failed:', msg);
    return res.status(500).json({ error: 'Could not finish the claim. Please try again.' });
  }

  await audit(req, 'claim.tier1_completed', 'alumni_profile', row.profile_id, { channel: row.channel });
  notifyClaimed(row.profile_id, loginEmail).catch(() => {});
  res.json({ ok: true, login_email: String(loginEmail).trim().toLowerCase() });
});

// ---------- Tier 3: find my record by name ----------
router.post('/search', limiter, async (req, res) => {
  const { last_name, first_name, program, batch_year } = req.body || {};
  const batch = parseInt(batch_year, 10);
  if (!String(last_name || '').trim() || !String(program || '').trim() || !Number.isInteger(batch)) {
    return res.status(400).json({ error: 'Enter your last name, program, and batch year.' });
  }
  const ln = H.cleanFilter(last_name);
  const pr = H.cleanFilter(program);
  if (ln.length < 2 || pr.length < 2) return res.status(400).json({ error: 'Enter your last name, program, and batch year.' });

  let q = supabase
    .from('alumni_profiles')
    .select('id, first_name, last_name, program, batch_year')
    .is('user_id', null).eq('claim_status', 'unclaimed').eq('batch_year', batch)
    .ilike('last_name', '%' + ln + '%').ilike('program', '%' + pr + '%').limit(5);
  const fn = H.cleanFilter(first_name);
  if (fn) q = q.ilike('first_name', '%' + fn + '%');
  const { data, error } = await q;
  if (error) return res.status(500).json({ error: 'Server error.' });

  // masked results only, and an opaque reference instead of the record id
  res.json({
    ok: true,
    candidates: (data || []).map((p) => ({
      display: H.maskName(p.first_name, p.last_name),
      program: p.program,
      batch_year: p.batch_year,
      ref: H.signToken({ k: 'cand', p: p.id }, 30 * 60 * 1000)
    }))
  });
});

// ---------- Tier 2: verify a new email, then upload an ID for staff review ----------
router.post('/request/start', limiter, async (req, res) => {
  const { email, ref, student_id, last_name } = req.body || {};
  if (!H.isEmail(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
  const newEmail = String(email).trim().toLowerCase();

  let target = null;
  if (ref) {
    const p = H.verifyToken(ref);
    if (p && p.k === 'cand') target = await getUnclaimedById(p.p);
  } else if (student_id && last_name) {
    target = await findClaimable({ student_id, last_name });
  } else {
    return res.status(400).json({ error: 'Pick your record from the search results, or enter your student ID and last name.' });
  }

  const { data: taken } = await supabase.from('users').select('id').ilike('email', newEmail.replace(/[%_\\]/g, '\\$&')).limit(1);
  if (taken && taken.length) {
    return res.status(409).json({ error: 'An account with that email already exists. Log in instead, or use a different email.' });
  }

  const ticket = H.randomToken(24);
  try {
    if (target && !(await tooManyCodes(target.id))) {
      await issueCode({ ticket, profileId: target.id, purpose: 'tier2_email', channel: 'email', to: newEmail });
    }
  } catch (e) {
    console.error('[claim/request/start]', e.message);
  }
  res.json({ ok: true, ticket, message: 'We sent a 6-digit code to ' + newEmail + ' if we could match your record. Enter it below with your ID.' });
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 2 },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (['.pdf', '.jpg', '.jpeg', '.png'].includes(ext)) cb(null, true);
    else cb(new Error('Only PDF, JPG, JPEG, PNG files are allowed.'));
  }
});
const uploadFiles = (req, res, next) =>
  upload.fields([{ name: 'id_document', maxCount: 1 }, { name: 'supporting_document', maxCount: 1 }])(req, res, (err) => {
    if (err) return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'Each file must be 5 MB or smaller.' : err.message });
    next();
  });

async function storeFile(file) {
  const ext = path.extname(file.originalname).toLowerCase();
  const filePath = 'claims/' + Date.now() + '-' + H.randomToken(6) + ext;
  const { error } = await supabase.storage.from(BUCKET).upload(filePath, file.buffer, { contentType: file.mimetype, upsert: false });
  if (error) { console.error('[claim] upload failed:', error.message); return null; }
  return filePath;
}

router.post('/request/submit', limiter, uploadFiles, async (req, res) => {
  const { ticket, code, password, accept_privacy } = req.body || {};
  if (accept_privacy !== true && accept_privacy !== 'true') {
    return res.status(400).json({ error: 'Please accept the privacy notice to continue.' });
  }
  const pwProblem = passwordProblem(password);
  if (pwProblem) return res.status(400).json({ error: pwProblem });

  const idFile = req.files && req.files.id_document && req.files.id_document[0];
  const supFile = req.files && req.files.supporting_document && req.files.supporting_document[0];
  if (!idFile) return res.status(400).json({ error: 'A valid ID photo or PDF is required.' });
  if (!H.looksLikeAllowedFile(idFile.buffer) || (supFile && !H.looksLikeAllowedFile(supFile.buffer))) {
    return res.status(400).json({ error: 'One of the files is not a real PDF, JPG, or PNG.' });
  }

  const chk = await checkCode(ticket, 'tier2_email', code);
  if (chk.error) return res.status(400).json({ error: chk.error });
  const row = chk.row;

  const idPath = await storeFile(idFile);
  const supPath = supFile ? await storeFile(supFile) : null;
  const cleanup = () => supabase.storage.from(BUCKET).remove([idPath, supPath].filter(Boolean));
  if (!idPath || (supFile && !supPath)) {
    await cleanup();
    return res.status(500).json({ error: 'Could not upload your document. Please try again later.' });
  }

  // reserve the record so nobody else can claim it while staff review (atomic: only one update can win)
  const { data: reserved } = await supabase
    .from('alumni_profiles').update({ claim_status: 'claim_pending' })
    .eq('id', row.profile_id).is('user_id', null).eq('claim_status', 'unclaimed').select('id');
  if (!reserved || !reserved.length) {
    await cleanup();
    return res.status(409).json({ error: 'This record is no longer available to claim. Please contact the Alumni Affairs office.' });
  }

  const hash = await bcrypt.hash(String(password), 10);
  const { error } = await supabase.from('claim_requests').insert([{
    profile_id: row.profile_id,
    email: row.destination,
    password_hash: hash,
    id_document_path: idPath,
    supporting_doc_path: supPath,
    expires_at: new Date(Date.now() + REQUEST_TTL_DAYS * 86400000).toISOString()
  }]);
  if (error) {
    console.error('[claim/request/submit]', error.message);
    await supabase.from('alumni_profiles').update({ claim_status: 'unclaimed' }).eq('id', row.profile_id);
    await cleanup();
    return res.status(500).json({ error: 'Could not submit your request. Please try again.' });
  }

  await supabase.from('claim_codes').update({ used_at: new Date().toISOString() }).eq('id', row.id);
  await audit(req, 'claim.tier2_submitted', 'alumni_profile', row.profile_id, {});
  res.json({ ok: true, message: 'Request submitted. Alumni Affairs will review your ID. We will email ' + row.destination + ' once it is decided.' });
});

// ---------- "this wasn't me" ----------
router.get('/not-me', (req, res) => {
  const ok = !!H.verifyToken(req.query.t);
  const token = String(req.query.t || '').replace(/[^A-Za-z0-9._-]/g, '');
  res.type('html').send(
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<title>Report a claim | TechniConnect</title><link rel="stylesheet" href="/css/style.css"></head><body>' +
    '<nav class="navbar"><div class="navbar-brand">TechniConnect</div></nav><div class="container">' +
    '<div class="card" style="max-width:520px;margin:3rem auto;text-align:center;">' +
    (ok
      ? '<h1 class="page-title">This was not me</h1><p class="small">Pressing the button locks the account that claimed your alumni record, and Alumni Affairs will review it.</p>' +
        '<button class="button danger" id="b">Lock the account</button><p id="m" class="small" style="margin-top:1rem;"></p>' +
        '<script>document.getElementById("b").onclick=async function(){this.disabled=true;var r=await fetch("/claim/not-me",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({t:' + JSON.stringify(token) + '})});' +
        'var j=await r.json().catch(function(){return{}});document.getElementById("m").textContent=j.message||j.error||"Done.";};</script>'
      : '<h1 class="page-title">Link expired</h1><p class="small">This link is invalid or has expired. Please contact the Alumni Affairs office.</p>') +
    '</div></div></body></html>'
  );
});

router.post('/not-me', limiter, async (req, res) => {
  const p = H.verifyToken(req.body && req.body.t);
  if (!p || p.k !== 'notme') return res.status(400).json({ error: 'This link is invalid or has expired.' });

  const { data } = await supabase
    .from('alumni_profiles').update({ claim_status: 'locked' })
    .eq('id', p.p).eq('claim_status', 'active').select('id, user_id');
  if (!data || !data.length) return res.json({ ok: true, message: 'This record is already locked or was not claimed. Alumni Affairs will review it.' });

  if (data[0].user_id) await supabase.from('users').update({ is_active: false }).eq('id', data[0].user_id);
  await audit(req, 'claim.reported_not_me', 'alumni_profile', p.p, {});
  res.json({ ok: true, message: 'The account was locked. Alumni Affairs will review the claim and contact you.' });
});

module.exports = router;
