// Document requests paid with QR Ph (Xendit).
//   Alumni side (mount at /alumni/documents, alumni only):
//     GET  /catalog        documents, fees, purposes and the payment mode
//     GET  /               my requests
//     POST /               new request { document_type, copies, purpose }; makes the QR code
//     GET  /:id            one request (with its QR code while unpaid)
//     POST /:id/qr         make a new QR code (after it expired, or if making one failed)
//     POST /:id/check      ask Xendit whether it was paid (backup for a missed webhook)
//     POST /:id/simulate   test or demo mode only: pretend the QR code was paid
//     POST /:id/cancel     cancel an unpaid request
//   Staff side (mount at /staff/documents, staff only):
//     GET  /               all requests (?status=...) plus counts per status
//     POST /:id/advance    paid -> processing -> ready -> released { note? }
//     POST /:id/mark-paid  paid at the window in cash, or a demo backup { note }
//     POST /:id/cancel     cancel an unpaid request { note }
const express = require('express');
const { createClient } = require('@supabase/supabase-js');
const H = require('../lib/helpers');
const D = require('../lib/documents');
const xendit = require('../lib/xendit');
const { attachQr, markPaid, docName } = require('../lib/payments');
const { sendMail } = require('../lib/mail');
const { audit } = require('../lib/audit');

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

const createLimiter = H.rateLimit(10, 60 * 60 * 1000); // 10 new requests per hour per IP
const qrLimiter = H.rateLimit(20, 60 * 60 * 1000);
const now = () => new Date().toISOString();
const cleanNote = (n) => String(n || '').trim().slice(0, 500);

// What the browser gets: the reference number and document name added, internal ids left out
function shape(r, withQr) {
  const out = {
    id: r.id,
    ref: D.refNo(r.id),
    document_type: r.document_type,
    document_name: docName(r),
    copies: r.copies,
    purpose: r.purpose,
    unit_fee: Number(r.unit_fee),
    amount: Number(r.amount),
    status: r.status,
    paid_via: r.paid_via || null,
    paid_at: r.paid_at || null,
    staff_note: r.staff_note || null,
    created_at: r.created_at,
    updated_at: r.updated_at
  };
  if (withQr) {
    out.qr_string = r.status === 'awaiting_payment' ? r.qr_string || null : null;
    out.payment_provider = r.payment_provider || null;
  }
  if (r.alumni_profiles) out.alumni = r.alumni_profiles;
  return out;
}

// =================== alumni ===================
const alumni = express.Router();

alumni.use(async (req, res, next) => {
  const { data, error } = await supabase
    .from('alumni_profiles').select('id, first_name, last_name, is_verified')
    .eq('user_id', req.session.user.id).limit(1);
  if (error || !data || !data.length) return res.status(404).json({ error: 'Profile not found. Document requests open once your account is set up.' });
  req.me = data[0];
  next();
});

async function ownRequest(req) {
  const { data } = await supabase
    .from('document_requests').select('*')
    .eq('id', req.params.id).eq('profile_id', req.me.id).limit(1);
  return data && data.length ? data[0] : null;
}

alumni.get('/catalog', (req, res) => {
  res.json({
    documents: D.DOCUMENTS,
    purposes: D.PURPOSES,
    max_copies: D.MAX_COPIES,
    mode: xendit.mode(),
    verified: !!req.me.is_verified
  });
});

alumni.get('/', async (req, res) => {
  const { data, error } = await supabase
    .from('document_requests').select('*')
    .eq('profile_id', req.me.id).order('created_at', { ascending: false }).limit(50);
  if (error) return res.status(500).json({ error: 'Server error.' });
  res.json((data || []).map((r) => shape(r, false)));
});

alumni.post('/', createLimiter, async (req, res) => {
  if (!req.me.is_verified) return res.status(403).json({ error: 'Document requests open once Alumni Affairs verifies your account.' });
  const b = req.body || {};
  // The price always comes from the server's fee list, never from the browser
  const price = D.priceFor(b.document_type, b.copies == null ? 1 : b.copies);
  if (!price) return res.status(400).json({ error: 'Choose a document and 1 to ' + D.MAX_COPIES + ' copies.' });
  const purpose = String(b.purpose || '').trim();
  if (!D.PURPOSES.includes(purpose)) return res.status(400).json({ error: 'Choose a purpose.' });

  const { data: open } = await supabase
    .from('document_requests').select('id')
    .eq('profile_id', req.me.id).eq('status', 'awaiting_payment');
  if (open && open.length >= D.MAX_OPEN_UNPAID) {
    return res.status(400).json({ error: 'You have ' + open.length + ' unpaid requests. Pay or cancel one before making another.' });
  }

  const { data: ins, error } = await supabase
    .from('document_requests')
    .insert([{
      profile_id: req.me.id, document_type: price.doc.code, copies: price.copies, purpose,
      unit_fee: price.unitFee, amount: price.amount, status: 'awaiting_payment'
    }])
    .select('*');
  if (error || !ins || !ins.length) return res.status(500).json({ error: 'Could not save the request.' });
  const row = ins[0];

  try {
    await attachQr(supabase, row);
  } catch (e) {
    console.error('[documents] QR for ' + D.refNo(row.id) + ' failed: ' + e.message);
    // The request is saved; the alumna can try making the QR code again from its page
    return res.status(502).json({ error: 'Your request was saved, but the QR code could not be made: ' + e.message, id: row.id });
  }
  res.status(201).json({ success: true, id: row.id });
});

alumni.get('/:id', async (req, res) => {
  const r = await ownRequest(req);
  if (!r) return res.status(404).json({ error: 'Request not found.' });
  res.json({ request: shape(r, true), mode: xendit.mode() });
});

alumni.post('/:id/qr', qrLimiter, async (req, res) => {
  const r = await ownRequest(req);
  if (!r) return res.status(404).json({ error: 'Request not found.' });
  if (r.status !== 'awaiting_payment') return res.status(400).json({ error: 'This request is already ' + r.status.replace('_', ' ') + '.' });
  // Retire the old QR code at Xendit first, so it can't be paid as well
  if (r.payment_provider === 'xendit' && r.payment_request_id && r.qr_string) {
    await xendit.cancelPaymentRequest(r.payment_request_id).catch(() => {});
  }
  try {
    await attachQr(supabase, r);
  } catch (e) {
    return res.status(502).json({ error: 'Could not make a QR code: ' + e.message });
  }
  res.json({ success: true });
});

// The webhook normally marks the request paid. This asks Xendit directly, which also makes
// payments work on a laptop that Xendit can't reach (localhost has no public webhook URL).
alumni.post('/:id/check', async (req, res) => {
  const r = await ownRequest(req);
  if (!r) return res.status(404).json({ error: 'Request not found.' });
  if (r.status !== 'awaiting_payment' || r.payment_provider !== 'xendit' || !r.payment_request_id || xendit.mode() === 'demo') {
    return res.json({ status: r.status });
  }
  try {
    const pr = await xendit.getPaymentRequest(r.payment_request_id);
    if (pr.status === 'SUCCEEDED') {
      const paidAmt = pr.latest_payment && pr.latest_payment.request_amount != null ? pr.latest_payment.request_amount : pr.request_amount;
      const result = await markPaid(supabase, { where: { id: r.id }, paymentId: pr.latest_payment_id || null, amount: paidAmt, via: 'qrph', req });
      return res.json({ status: result.ok ? 'paid' : r.status });
    }
    if (['EXPIRED', 'CANCELED', 'FAILED'].includes(pr.status)) {
      await supabase.from('document_requests').update({ qr_string: null, updated_at: now() }).eq('id', r.id).eq('status', 'awaiting_payment');
      return res.json({ status: r.status, qr_expired: true });
    }
    res.json({ status: r.status });
  } catch (e) {
    res.status(502).json({ error: 'Could not reach Xendit: ' + e.message });
  }
});

alumni.post('/:id/simulate', async (req, res) => {
  const m = xendit.mode();
  if (m === 'live') return res.status(403).json({ error: 'Simulated payments are turned off with a live Xendit key.' });
  const r = await ownRequest(req);
  if (!r) return res.status(404).json({ error: 'Request not found.' });
  if (r.status !== 'awaiting_payment') return res.status(400).json({ error: 'This request is already paid.' });
  if (!r.payment_request_id || !r.qr_string) return res.status(400).json({ error: 'Make a QR code first.' });

  try {
    if (m === 'demo' || r.payment_provider === 'demo') {
      await markPaid(supabase, { where: { id: r.id }, paymentId: 'demo-py-' + r.id + '-' + Date.now(), amount: Number(r.amount), via: 'qrph', req });
      return res.json({ status: 'paid' });
    }
    await xendit.simulatePayment(r.payment_request_id, Number(r.amount));
    res.json({ status: 'pending', message: 'Xendit is processing the test payment. This page updates when it goes through.' });
  } catch (e) {
    res.status(502).json({ error: 'Simulation failed: ' + e.message });
  }
});

alumni.post('/:id/cancel', async (req, res) => {
  const r = await ownRequest(req);
  if (!r) return res.status(404).json({ error: 'Request not found.' });
  if (r.status !== 'awaiting_payment') return res.status(400).json({ error: 'Only unpaid requests can be cancelled. Open a support ticket for help with a paid request.' });
  const reason = cleanNote(req.body && req.body.reason);
  const { data, error } = await supabase
    .from('document_requests')
    .update({ status: 'cancelled', qr_string: null, staff_note: reason ? 'Cancelled by the alumna: ' + reason : null, updated_at: now() })
    .eq('id', r.id).eq('status', 'awaiting_payment').select('id');
  if (error) return res.status(500).json({ error: 'Could not cancel.' });
  if (!data || !data.length) return res.status(409).json({ error: 'This request was just paid, so it was not cancelled.' });
  if (r.payment_provider === 'xendit' && r.payment_request_id) xendit.cancelPaymentRequest(r.payment_request_id).catch(() => {});
  res.json({ success: true });
});

// =================== staff ===================
const staff = express.Router();

staff.get('/', async (req, res) => {
  let q = supabase
    .from('document_requests')
    .select('*, alumni_profiles(first_name, middle_name, last_name, student_id, batch_year, program, college)')
    .order('created_at', { ascending: false }).limit(200);
  if (D.STATUSES.includes(req.query.status)) q = q.eq('status', req.query.status);
  const [{ data, error }, { data: all }] = await Promise.all([
    q,
    supabase.from('document_requests').select('status').limit(5000)
  ]);
  if (error) return res.status(500).json({ error: 'Server error.' });
  const counts = {};
  (all || []).forEach((x) => { counts[x.status] = (counts[x.status] || 0) + 1; });
  res.json({ requests: (data || []).map((r) => shape(r, false)), counts, mode: xendit.mode() });
});

async function getRequest(id) {
  const { data } = await supabase
    .from('document_requests').select('*, alumni_profiles(first_name, email, users(email))')
    .eq('id', id).limit(1);
  return data && data.length ? data[0] : null;
}

staff.post('/:id/advance', async (req, res) => {
  const r = await getRequest(req.params.id);
  if (!r) return res.status(404).json({ error: 'Request not found.' });
  const next = D.NEXT_STATUS[r.status];
  if (!next) return res.status(400).json({ error: 'A request that is ' + r.status.replace('_', ' ') + ' cannot move forward.' });
  const note = cleanNote(req.body && req.body.note);
  const patch = { status: next, handled_by: req.session.user.id, updated_at: now() };
  if (note) patch.staff_note = note;
  const { data, error } = await supabase
    .from('document_requests').update(patch).eq('id', r.id).eq('status', r.status).select('id');
  if (error) return res.status(500).json({ error: 'Update failed.' });
  if (!data || !data.length) return res.status(409).json({ error: 'Someone else updated this request. Refresh and try again.' });
  await audit(req, 'document.' + next, 'document_request', r.id, note ? { note } : {});

  if (next === 'ready') {
    const prof = r.alumni_profiles || {};
    // Awaited on purpose: on serverless hosts (Vercel) the function can freeze right after the
    // response, so a mail that is not awaited may never leave. sendMail never throws.
    await sendMail({
      to: (prof.users && prof.users.email) || prof.email,
      subject: 'TechniConnect: ' + D.refNo(r.id) + ' is ready for pickup',
      text: 'Hi ' + (prof.first_name || 'there') + ',\n\nYour ' + docName(r) + (r.copies > 1 ? ' (' + r.copies + ' copies)' : '') +
        ' is ready. Bring a valid ID and your reference number ' + D.refNo(r.id) + ' to the registrar\'s window.' +
        (note ? '\n\nNote from the registrar: ' + note : '')
    });
  }
  res.json({ success: true, status: next });
});

staff.post('/:id/mark-paid', async (req, res) => {
  const note = cleanNote(req.body && req.body.note);
  if (!note) return res.status(400).json({ error: 'Write how it was paid, for example the official receipt number.' });
  const r = await getRequest(req.params.id);
  if (!r) return res.status(404).json({ error: 'Request not found.' });
  if (r.status !== 'awaiting_payment') return res.status(400).json({ error: 'This request is already paid.' });
  try {
    await markPaid(supabase, { where: { id: r.id }, paymentId: null, amount: null, via: 'manual', req });
    await supabase.from('document_requests').update({ staff_note: note, handled_by: req.session.user.id }).eq('id', r.id);
    if (r.payment_provider === 'xendit' && r.payment_request_id) xendit.cancelPaymentRequest(r.payment_request_id).catch(() => {});
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
  res.json({ success: true });
});

staff.post('/:id/cancel', async (req, res) => {
  const note = cleanNote(req.body && req.body.note);
  if (!note) return res.status(400).json({ error: 'Write the reason for cancelling. The alumna sees it.' });
  const r = await getRequest(req.params.id);
  if (!r) return res.status(404).json({ error: 'Request not found.' });
  if (r.status !== 'awaiting_payment') return res.status(400).json({ error: 'Only unpaid requests can be cancelled here.' });
  const { data, error } = await supabase
    .from('document_requests')
    .update({ status: 'cancelled', qr_string: null, staff_note: note, handled_by: req.session.user.id, updated_at: now() })
    .eq('id', r.id).eq('status', 'awaiting_payment').select('id');
  if (error) return res.status(500).json({ error: 'Could not cancel.' });
  if (!data || !data.length) return res.status(409).json({ error: 'This request was just paid, so it was not cancelled.' });
  if (r.payment_provider === 'xendit' && r.payment_request_id) xendit.cancelPaymentRequest(r.payment_request_id).catch(() => {});
  await audit(req, 'document.cancel', 'document_request', r.id, { note });
  res.json({ success: true });
});

module.exports = { alumni, staff };
