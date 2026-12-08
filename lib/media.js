// Shared photo handling: upload checks, random file names and short-lived links.
// Every bucket used here is private; people only ever see signed links.
const crypto = require('crypto');
const multer = require('multer');

const MAX_BYTES = 5 * 1024 * 1024;

// Photos only (no PDF): check the first bytes, not just the file name
function isPhoto(buf) {
  if (!buf || buf.length < 4) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return { ext: 'png', type: 'image/png' };
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { ext: 'jpg', type: 'image/jpeg' };
  if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return { ext: 'webp', type: 'image/webp' };
  return null;
}

// Random file name so links can't be guessed from the record id
function photoPath(prefix, id, ext) {
  return prefix + '-' + Number(id) + '/' + crypto.randomBytes(12).toString('hex') + '.' + ext;
}

// Express middleware: reads one optional image field from a multipart form.
// Too big or the wrong type becomes a clear 400 instead of a crash.
function acceptPhoto(field) {
  const up = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_BYTES },
    fileFilter: (req, file, cb) => {
      if (/^image\/(jpeg|png|webp)$/.test(file.mimetype)) cb(null, true);
      else cb(new Error('The photo must be a JPG, PNG or WebP image.'));
    }
  }).single(field);
  return (req, res, next) => up(req, res, (err) => {
    if (!err) return next();
    const msg = err.code === 'LIMIT_FILE_SIZE' ? 'The photo must be 5 MB or smaller.' : err.message;
    // JSON for API callers that asked for it, plain text otherwise (matches each route's style)
    return req.accepts(['json', 'text']) === 'json' ? res.status(400).json({ error: msg }) : res.status(400).send(msg);
  });
}

// Uploads req.file for a record and saves its path in pathColumn.
// Returns { ok } or { error } (the record itself is never rolled back).
async function savePhoto(supabase, { bucket, table, id, prefix, pathColumn, file, oldPath }) {
  const kind = isPhoto(file.buffer);
  if (!kind) return { error: 'The photo must be a real JPG, PNG or WebP image.' };
  const filePath = photoPath(prefix, id, kind.ext);
  const up = await supabase.storage.from(bucket).upload(filePath, file.buffer, { contentType: kind.type });
  if (up.error) { console.error('[media] upload failed:', up.error.message); return { error: 'The photo could not be uploaded.' }; }
  const { error } = await supabase.from(table).update({ [pathColumn]: filePath }).eq('id', id);
  if (error) {
    console.error('[media] saving the path failed:', error.message);
    await supabase.storage.from(bucket).remove([filePath]);
    return { error: 'The photo could not be saved.' };
  }
  if (oldPath) await removePhotos(supabase, bucket, [oldPath]);
  return { ok: true, path: filePath };
}

async function removePhotos(supabase, bucket, paths) {
  const list = (paths || []).filter(Boolean);
  if (!list.length) return;
  const { error } = await supabase.storage.from(bucket).remove(list);
  if (error) console.error('[media] delete failed:', error.message);
}

// Swaps the stored path for a signed link (valid 1 hour) and hides the raw path
async function signRows(supabase, bucket, rows, pathField, urlField) {
  const paths = rows.map((r) => r[pathField]).filter(Boolean);
  const byPath = {};
  if (paths.length) {
    const { data, error } = await supabase.storage.from(bucket).createSignedUrls(paths, 3600);
    if (error) console.error('[media] signing failed:', error.message);
    (data || []).forEach((s) => { if (s.signedUrl) byPath[s.path] = s.signedUrl; });
  }
  return rows.map((r) => {
    const { [pathField]: p, ...rest } = r;
    return { ...rest, [urlField]: p ? byPath[p] || null : null };
  });
}

// Profile photos for OTHER people: only when the owner turned "Show my photo" on.
// The owner's own view uses signRows directly. show_photo and the path never leave the server.
const PROFILE_BUCKET = 'profile-photos';
async function signProfilePhotos(supabase, rows) {
  const allowed = rows.map((r) => {
    const { show_photo, ...rest } = r;
    return { ...rest, photo_path: show_photo ? r.photo_path : null };
  });
  return signRows(supabase, PROFILE_BUCKET, allowed, 'photo_path', 'photo_url');
}

module.exports = { PROFILE_BUCKET, signProfilePhotos, isPhoto, photoPath, acceptPhoto, savePhoto, removePhotos, signRows, MAX_BYTES };
