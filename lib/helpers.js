// Shared helpers for the new TechniConnect features.
const crypto = require('crypto');

// Secret used to sign "this wasn't me" links and tickets. Falls back to a value derived
// from the Supabase key so no new setting is needed. Set CLAIM_SECRET in .env to override.
const SECRET = crypto
  .createHash('sha256')
  .update('techniconnect:' + (process.env.CLAIM_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || 'dev-secret'))
  .digest();

const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const hmac = (s) => crypto.createHmac('sha256', SECRET).update(String(s)).digest('hex');

function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

const randomToken = (bytes = 24) => crypto.randomBytes(bytes).toString('hex');
const randomCode = () => String(crypto.randomInt(0, 1000000)).padStart(6, '0');

// Signed, expiring token: payload + expiry + signature
function signToken(payload, ttlMs) {
  const body = Buffer.from(JSON.stringify({ ...payload, exp: Date.now() + ttlMs })).toString('base64url');
  return body + '.' + hmac(body);
}
function verifyToken(token) {
  try {
    const [body, sig] = String(token || '').split('.');
    if (!body || !sig || !safeEqual(sig, hmac(body))) return null;
    const p = JSON.parse(Buffer.from(body, 'base64url').toString());
    if (!p.exp || p.exp < Date.now()) return null;
    return p;
  } catch (e) {
    return null;
  }
}

// ---------- names and ids ----------
const stripMarks = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, ''); // e, n with accents become plain letters
const collapse = (s) => stripMarks(s).toLowerCase().replace(/[^a-z0-9]/g, '');               // "dela Cruz" -> "delacruz"
const SUFFIX_RE = /\b(jr|sr|ii|iii|iv)\b\.?/gi;
const norm = (s) => String(s == null ? '' : s).trim().toLowerCase();
const normId = collapse;

// ---------- student ID: YY-####-### (YY = last 2 digits of the year enrolled) ----------
// People often type it without dashes, so "211234567" and "21-1234-567" both become "21-1234-567".
// Returns null when it is not 9 digits.
function formatStudentId(s) {
  const d = String(s || '').replace(/[\s-]/g, '');
  if (!/^\d{9}$/.test(d)) return null;
  return d.slice(0, 2) + '-' + d.slice(2, 6) + '-' + d.slice(6);
}

// The first 2 digits are the year enrolled, so they must come 1 to 15 years before graduation.
// "98" with batch 2002 means 1998, not 2098.
function studentIdFitsBatch(studentId, batchYear) {
  const batch = parseInt(batchYear, 10);
  if (!Number.isInteger(batch)) return true; // no batch to compare with
  let enrolled = Math.floor(batch / 100) * 100 + parseInt(String(studentId).slice(0, 2), 10);
  if (enrolled > batch) enrolled -= 100;
  const years = batch - enrolled;
  return years >= 1 && years <= 15;
}

function surnameKey(s) {
  return collapse(String(s || '').replace(SUFFIX_RE, ' '));
}

// Does the typed surname match the record's surname (or any "also known as" name)?
function sameSurname(profile, input) {
  const want = surnameKey(input);
  if (!want) return false;
  if (surnameKey(profile.last_name) === want) return true;
  return (profile.also_known_as || []).some((a) => {
    const c = surnameKey(a);
    return c === want || c.endsWith(want);
  });
}

function fullName(first, middle, last) {
  return [first, middle, last].map((x) => String(x || '').trim()).filter(Boolean).join(' ');
}

function maskEmail(e) {
  const [u, d] = String(e || '').split('@');
  if (!d) return '';
  return (u.slice(0, 1) || '*') + '***@' + d;
}
function maskName(first, last) {
  const m = (s) => (String(s || '').trim().slice(0, 1) || '*') + '***';
  return m(first) + ' ' + m(last);
}

const isEmail = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(s || '').trim());
const isIsoDate = (s) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s || ''))) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !isNaN(d) && d.toISOString().slice(0, 10) === s;
};

function toList(v) {
  if (Array.isArray(v)) return v.map((x) => String(x).trim()).filter(Boolean);
  if (typeof v === 'string') return v.split(',').map((x) => x.trim()).filter(Boolean);
  return [];
}
function toIntList(v) {
  return toList(v).map((x) => parseInt(x, 10)).filter((n) => Number.isInteger(n) && n >= 1950 && n <= 2100);
}

// Characters that would break a PostgREST filter string
const cleanFilter = (s) => String(s || '').replace(/[,()%*\\]/g, ' ').trim();

// ---------- announcements audience ----------
// No targets = everyone. Colleges and batches are each "any of"; if both are given, both must match.
function matchesAudience(profile, ann) {
  const colleges = (ann.target_colleges || []).map(norm);
  const batches = (ann.target_batches || []).map(Number);
  if (!colleges.length && !batches.length) return true;
  if (!profile) return false;
  const okC = !colleges.length || colleges.includes(norm(profile.college));
  const okB = !batches.length || batches.includes(Number(profile.batch_year));
  return okC && okB;
}

// ---------- simple rate limit (single server process) ----------
// keyFn (optional) derives the rate-limit key from the request; defaults to IP.
function rateLimit(max, windowMs, keyFn) {
  const hits = new Map();
  return (req, res, next) => {
    const key = keyFn ? keyFn(req) : (req.ip || 'unknown');
    const now = Date.now();
    const recent = (hits.get(key) || []).filter((t) => now - t < windowMs);
    if (recent.length >= max) {
      return res.status(429).json({ error: 'Too many attempts. Please wait a few minutes and try again.' });
    }
    recent.push(now);
    hits.set(key, recent);
    if (hits.size > 5000) {
      for (const [k, v] of hits) if (!v.length || now - v[v.length - 1] > windowMs) hits.delete(k);
    }
    next();
  };
}

// ---------- uploads ----------
// Check the first bytes so a renamed .exe cannot pass as a PDF or image
function looksLikeAllowedFile(buf) {
  if (!buf || buf.length < 4) return false;
  const pdf = buf.slice(0, 4).toString() === '%PDF';
  const png = buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  const jpg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  return pdf || png || jpg;
}

// ---------- alumni number (printed on the alumni ID / QR code) ----------
// The alumni number IS the student ID, so a graduate keeps one number for life.
// It is only issued once the record is verified.
async function ensureAlumniNumber(supabase, profile) {
  if (profile.alumni_number) return profile.alumni_number;
  if (!profile.student_id) return null;
  const { data, error } = await supabase
    .from('alumni_profiles')
    .update({ alumni_number: profile.student_id })
    .eq('id', profile.id)
    .is('alumni_number', null)
    .select('alumni_number');
  if (!error && data && data.length) return data[0].alumni_number;
  // someone else set it first, so read it
  const { data: again } = await supabase.from('alumni_profiles').select('alumni_number').eq('id', profile.id).limit(1);
  return (again && again[0] && again[0].alumni_number) || null;
}

// ---------- CSV ----------
// Small CSV parser: quotes, commas inside quotes, CRLF, BOM
function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let inQ = false;
  const s = String(text || '').replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inQ) {
      if (c === '"') {
        if (s[i + 1] === '"') { cell += '"'; i++; } else inQ = false;
      } else cell += c;
    } else if (c === '"') inQ = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((x) => String(x).trim() !== '')) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => String(x).trim() !== '')) rows.push(row);
  return rows;
}

module.exports = {
  sha256, hmac, safeEqual, randomToken, randomCode, signToken, verifyToken,
  collapse, norm, normId, formatStudentId, studentIdFitsBatch, sameSurname, surnameKey, fullName, maskEmail, maskName,
  isEmail, isIsoDate, toList, toIntList, cleanFilter, matchesAudience, rateLimit,
  looksLikeAllowedFile, ensureAlumniNumber, parseCsv
};
