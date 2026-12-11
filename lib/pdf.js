// A tiny PDF maker for plain text reports. No packages, so it runs the same on a laptop and on Vercel.
// Uses the two built-in PDF fonts (Helvetica and Helvetica Bold), so nothing has to be embedded.
// Letters outside the Western European set (for example Chinese) print as "?".

// Width of each character in 1/1000 of the font size, for character codes 32 to 255.
// These are the official Helvetica numbers, so lines can be wrapped to fit the page exactly.
const HELV = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
  556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584, 761,
  556, 556, 222, 556, 333, 1000, 556, 556, 333, 1000, 667, 333, 1000, 556, 611, 556,
  556, 222, 222, 333, 333, 350, 556, 1000, 333, 1000, 500, 333, 944, 556, 500, 667,
  278, 333, 556, 556, 556, 556, 260, 556, 333, 737, 370, 556, 584, 333, 737, 333,
  400, 584, 333, 333, 333, 556, 537, 278, 333, 333, 365, 556, 834, 834, 834, 611,
  667, 667, 667, 667, 667, 667, 1000, 722, 667, 667, 667, 667, 278, 278, 278, 278,
  722, 722, 778, 778, 778, 778, 778, 584, 778, 722, 722, 722, 722, 667, 667, 611,
  556, 556, 556, 556, 556, 556, 889, 500, 556, 556, 556, 556, 278, 278, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 584, 611, 556, 556, 556, 556, 500, 556, 500
];
const HELV_BOLD = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611,
  975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556,
  333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611,
  611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584, 761,
  556, 611, 278, 556, 500, 1000, 556, 556, 333, 1000, 667, 333, 1000, 611, 611, 611,
  611, 278, 278, 500, 500, 350, 556, 1000, 333, 1000, 556, 333, 944, 611, 500, 667,
  278, 333, 556, 556, 556, 556, 280, 556, 333, 737, 370, 556, 584, 333, 737, 333,
  400, 584, 333, 333, 333, 611, 556, 278, 333, 333, 365, 556, 834, 834, 834, 611,
  722, 722, 722, 722, 722, 722, 1000, 722, 667, 667, 667, 667, 278, 278, 278, 278,
  722, 722, 778, 778, 778, 778, 778, 584, 778, 722, 722, 722, 722, 667, 667, 611,
  556, 556, 556, 556, 556, 556, 889, 556, 556, 556, 556, 556, 278, 278, 278, 278,
  611, 611, 611, 611, 611, 611, 611, 584, 611, 611, 611, 611, 611, 556, 611, 556
];

const PAGE_W = 595;   // A4 in points
const PAGE_H = 842;
const MARGIN = 50;
const BOTTOM = 64;    // keeps text clear of the footer

// Characters that exist in the PDF's "WinAnsi" alphabet but have different numbers than plain Latin-1
const SPECIAL = { '€': 128, '‚': 130, 'ƒ': 131, '„': 132, '…': 133, '†': 134, '‡': 135, 'ˆ': 136, '‰': 137, 'Š': 138,
  '‹': 139, 'Œ': 140, 'Ž': 142, '‘': 145, '’': 146, '“': 147, '”': 148, '•': 149, '–': 150, '—': 151, '˜': 152,
  '™': 153, 'š': 154, '›': 155, 'œ': 156, 'ž': 158, 'Ÿ': 159 };

// Turn any text into safe single-byte text. Unknown letters become "?"; line breaks and tabs become spaces.
function clean(text) {
  let out = '';
  for (const ch of String(text == null ? '' : text)) {
    const code = ch.codePointAt(0);
    if (ch === '\n') out += '\n';
    else if (ch === '\t' || ch === '\r') out += ' ';
    else if (SPECIAL[ch]) out += String.fromCharCode(SPECIAL[ch]);
    else if (code >= 32 && code <= 126) out += ch;
    else if (code >= 160 && code <= 255) out += ch;
    else out += '?';
  }
  return out;
}

function textWidth(text, size, bold) {
  const table = bold ? HELV_BOLD : HELV;
  let w = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    w += c >= 32 ? table[c - 32] : 0;
  }
  return (w * size) / 1000;
}

// Break text into lines no wider than maxWidth. Words longer than a line (like a long email) are cut.
function wrap(text, size, maxWidth, bold) {
  const lines = [];
  clean(text).split('\n').forEach((para) => {
    const words = para.split(' ');
    let line = '';
    words.forEach((word) => {
      while (textWidth(word, size, bold) > maxWidth) {
        // cut the word where it stops fitting
        let cut = word.length - 1;
        while (cut > 1 && textWidth(word.slice(0, cut), size, bold) > maxWidth) cut--;
        if (line) { lines.push(line); line = ''; }
        lines.push(word.slice(0, cut));
        word = word.slice(cut);
      }
      const attempt = line ? line + ' ' + word : word;
      if (line && textWidth(attempt, size, bold) > maxWidth) { lines.push(line); line = word; } else line = attempt;
    });
    lines.push(line);
  });
  return lines;
}

// Inside a PDF string, ( ) and \ must be escaped
const esc = (s) => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');

// Build a report.
//   opts: { title, subtitle?, footer, sections: [{ heading, note?, rows: [[label, value], ...] }] }
// Rows with an empty label print the value across the full width (used for small sub-headings).
// Returns a Buffer with the finished PDF file.
function buildPdf(opts) {
  const pages = [[]];            // each page is a list of drawing commands
  let y = PAGE_H - MARGIN;
  const cur = () => pages[pages.length - 1];

  function newPage() { pages.push([]); y = PAGE_H - MARGIN; }
  function need(h) { if (y - h < BOTTOM) newPage(); }
  function text(x, yy, str, size, bold, color) {
    cur().push('BT ' + color + ' rg /' + (bold ? 'F2' : 'F1') + ' ' + size + ' Tf ' + x.toFixed(2) + ' ' + yy.toFixed(2) + ' Td (' + esc(str) + ') Tj ET');
  }
  const MAROON = '0.478 0.071 0.098';
  const GOLD = '0.831 0.627 0.090';
  const INK = '0.173 0.122 0.122';
  const MUTED = '0.435 0.380 0.380';

  // Title block
  text(MARGIN, y - 20, clean(opts.title), 20, true, MAROON);
  y -= 30;
  if (opts.subtitle) {
    wrap(opts.subtitle, 10, PAGE_W - 2 * MARGIN, false).forEach((ln) => { text(MARGIN, y - 10, ln, 10, false, MUTED); y -= 14; });
  }
  cur().push(GOLD + ' RG 1.5 w ' + MARGIN + ' ' + (y - 6) + ' m ' + (PAGE_W - MARGIN) + ' ' + (y - 6) + ' l S');
  y -= 24;

  const LABEL_X = MARGIN, LABEL_W = 150;
  const VALUE_X = MARGIN + LABEL_W + 10, VALUE_W = PAGE_W - MARGIN - VALUE_X;

  (opts.sections || []).forEach((sec) => {
    need(60);
    text(MARGIN, y - 13, clean(sec.heading), 13, true, MAROON);
    y -= 22;
    if (sec.note) {
      wrap(sec.note, 9, PAGE_W - 2 * MARGIN, false).forEach((ln) => { need(13); text(MARGIN, y - 9, ln, 9, false, MUTED); y -= 13; });
      y -= 2;
    }
    (sec.rows || []).forEach((row) => {
      const label = row[0], value = row[1];
      if (!label) {
        const lines = wrap(value, 10, PAGE_W - 2 * MARGIN, true);
        need(lines.length * 14 + 6);
        y -= 4;
        lines.forEach((ln) => { text(MARGIN, y - 10, ln, 10, true, INK); y -= 14; });
        return;
      }
      const labelLines = wrap(label, 9, LABEL_W, true);
      const valueLines = wrap(value, 10, VALUE_W, false);
      const n = Math.max(labelLines.length, valueLines.length);
      need(n * 14 + 6);
      labelLines.forEach((ln, i) => text(LABEL_X, y - 10 - i * 14, ln, 9, true, MUTED));
      valueLines.forEach((ln, i) => text(VALUE_X, y - 10 - i * 14, ln, 10, false, INK));
      y -= n * 14 + 6;
    });
    y -= 12;
  });

  // Footer with page numbers (written last, when the page count is known)
  const total = pages.length;
  pages.forEach((cmds, i) => {
    const left = clean(opts.footer || '');
    const right = 'Page ' + (i + 1) + ' of ' + total;
    cmds.push('BT ' + MUTED + ' rg /F1 8 Tf ' + MARGIN + ' 34 Td (' + esc(left) + ') Tj ET');
    cmds.push('BT ' + MUTED + ' rg /F1 8 Tf ' + (PAGE_W - MARGIN - textWidth(right, 8, false)).toFixed(2) + ' 34 Td (' + right + ') Tj ET');
  });

  // Assemble the file. Every character is one byte (see clean), so string positions equal byte positions.
  const objects = [];
  const add = (body) => { objects.push(body); return objects.length; };
  add('<< /Type /Catalog /Pages 2 0 R >>');                                                                  // 1
  add(''); // 2: pages, filled in below
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');                  // 3
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');             // 4
  add('<< /Title (' + esc(clean(opts.title)) + ') /Producer (TechniConnect) >>');                            // 5
  const pageIds = [];
  pages.forEach((cmds) => {
    const stream = cmds.join('\n');
    const contentId = add('<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream');
    pageIds.push(add('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + PAGE_W + ' ' + PAGE_H + '] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ' + contentId + ' 0 R >>'));
  });
  objects[1] = '<< /Type /Pages /Kids [' + pageIds.map((id) => id + ' 0 R').join(' ') + '] /Count ' + pageIds.length + ' >>';

  let file = '%PDF-1.4\n';
  const offsets = [];
  objects.forEach((body, i) => { offsets.push(file.length); file += (i + 1) + ' 0 obj\n' + body + '\nendobj\n'; });
  const xref = file.length;
  file += 'xref\n0 ' + (objects.length + 1) + '\n0000000000 65535 f \n';
  offsets.forEach((o) => { file += String(o).padStart(10, '0') + ' 00000 n \n'; });
  file += 'trailer\n<< /Size ' + (objects.length + 1) + ' /Root 1 0 R /Info 5 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
  return Buffer.from(file, 'latin1');
}

// ---- Helpers for turning database values into readable report text ----
const LABELS = {
  student_id: 'Student ID', batch_year: 'Batch (graduation year)', contact_number: 'Contact number',
  is_verified: 'Verified by Alumni Affairs', show_in_directory: 'Listed in the alumni directory',
  allow_chat: 'Other alumni can chat with me', allow_entry_tracking: 'Campus gate entry alerts',
  show_photo: 'Photo shown to other alumni', privacy_settings: 'Details shared in the directory',
  name_at_graduation: 'Name at graduation', current_name: 'Current name', also_known_as: 'Also known as',
  alumni_number: 'Alumni number', claim_status: 'Record status', source: 'How the record was made',
  has_photo: 'Has a profile photo', created_at: 'Created', birthdate: 'Birthdate'
};
function prettyLabel(key) {
  if (LABELS[key]) return LABELS[key];
  const t = String(key).replace(/_/g, ' ').trim();
  return t.charAt(0).toUpperCase() + t.slice(1);
}

// Dates are shown in Philippine time, like the rest of the site
function showDate(v) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) {
    return new Date(v + 'T00:00:00Z').toLocaleDateString('en-PH', { timeZone: 'UTC', year: 'numeric', month: 'short', day: 'numeric' });
  }
  const d = new Date(v);
  return d.toLocaleString('en-PH', { timeZone: 'Asia/Manila', year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function showValue(v) {
  if (v === null || v === undefined || v === '') return 'Not provided';
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:?\d{2})?)?$/.test(v) && !isNaN(new Date(v))) return showDate(v);
  if (Array.isArray(v)) return v.length ? v.map(showValue).join(', ') : 'None';
  if (typeof v === 'object') {
    const lines = [];
    (function walk(o, prefix) {
      Object.keys(o).forEach((k) => {
        const val = o[k];
        if (val && typeof val === 'object' && !Array.isArray(val)) walk(val, prefix + prettyLabel(k) + ' > ');
        else lines.push(prefix + prettyLabel(k) + ': ' + showValue(val));
      });
    })(v, '');
    return lines.length ? lines.join('\n') : 'Not provided';
  }
  return String(v);
}

module.exports = { buildPdf, wrap, clean, textWidth, showValue, prettyLabel };
