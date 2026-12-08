// Shared helpers for job offers: checking the new detail fields and
// turning stored photo paths into short-lived links.
const M = require('./media');

const BUCKET = 'job-photos';
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

// Accepts "Mon,Tue" or ['Mon','Tue']; keeps only real day names, in week order
function cleanDays(v) {
  const list = Array.isArray(v) ? v : String(v || '').split(',');
  const picked = new Set(list.map((d) => String(d).trim()));
  return DAYS.filter((d) => picked.has(d));
}

// "08:00" style times only; anything else becomes null
function cleanTime(v) {
  const t = String(v || '').trim();
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(t) ? t : null;
}

// Checks the new fields from the staff form. Returns { error } or { value }.
function readDetails(b) {
  const mapQuery = String(b.map_query || '').trim();
  if (mapQuery.length > 200) return { error: 'The map address is too long (200 characters at most).' };
  const start = cleanTime(b.work_start);
  const end = cleanTime(b.work_end);
  if ((b.work_start && !start) || (b.work_end && !end)) return { error: 'Working hours must be valid times.' };
  if ((start && !end) || (!start && end)) return { error: 'Give both a start and an end time, or leave both blank.' };
  return { value: { map_query: mapQuery || null, work_days: cleanDays(b.work_days), work_start: start, work_end: end } };
}

// Photo helpers now live in lib/media.js (shared with announcements, events, profiles)
function isPhoto(buf) { return M.isPhoto(buf); }
function photoPath(jobId, ext) { return M.photoPath('job', jobId, ext); }
function attachPhotoUrls(supabase, rows) { return M.signRows(supabase, BUCKET, rows, 'company_photo_path', 'company_photo_url'); }

module.exports = { BUCKET, DAYS, readDetails, isPhoto, photoPath, attachPhotoUrls };
