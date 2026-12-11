// Payment steps shared by the alumni routes, the staff routes and the Xendit webhook.
const xendit = require('./xendit');
const { sendMail } = require('./mail');
const { audit } = require('./audit');
const { findDocument, refNo } = require('./documents');

const docName = (row) => (findDocument(row.document_type) || {}).name || row.document_type;
const peso = (n) => 'PHP ' + Number(n).toFixed(2);

// Make a QR Ph code for an unpaid request and save it on the row.
// Demo mode (no Xendit key) makes a fake code so the screens can still be shown.
async function attachQr(supabase, row) {
  let paymentRequestId, qrString, provider;
  if (xendit.mode() === 'demo') {
    provider = 'demo';
    paymentRequestId = 'demo-' + row.id + '-' + Date.now();
    qrString = 'TECHNICONNECT DEMO QR, NOT PAYABLE | ' + refNo(row.id) + ' | ' + peso(row.amount);
  } else {
    provider = 'xendit';
    const pr = await xendit.createQrPayment({
      referenceId: refNo(row.id),
      amount: Number(row.amount),
      description: docName(row) + (row.copies > 1 ? ' x' + row.copies : '') + ' (' + refNo(row.id) + ')',
      metadata: { document_request_id: String(row.id) }
    });
    paymentRequestId = pr.id;
    qrString = pr.qrString;
  }
  const { error } = await supabase
    .from('document_requests')
    .update({ payment_provider: provider, payment_request_id: paymentRequestId, qr_string: qrString, updated_at: new Date().toISOString() })
    .eq('id', row.id)
    .eq('status', 'awaiting_payment');
  if (error) throw new Error('Could not save the QR code.');
  return { paymentRequestId, qrString, provider };
}

// Mark a request paid. Safe to call twice for the same payment: the second call changes nothing.
//   where:  { id } or { paymentRequestId }
//   amount: what was actually paid (null for manual payments, which staff confirm themselves)
// Returns { ok, already?, reason?, row? }
async function markPaid(supabase, { where, paymentId, amount, via, req }) {
  let q = supabase
    .from('document_requests')
    .select('*, alumni_profiles(first_name, email, users(email))')
    .limit(1);
  q = where.id != null ? q.eq('id', where.id) : q.eq('payment_request_id', where.paymentRequestId);
  const { data, error } = await q;
  if (error) throw new Error('Database error while recording a payment.');
  const row = data && data[0];
  if (!row) return { ok: false, reason: 'not_found' };
  if (row.status !== 'awaiting_payment') return { ok: true, already: true, row };
  if (amount != null && Number(amount) + 0.001 < Number(row.amount)) {
    console.error('[payments] ' + refNo(row.id) + ' paid ' + amount + ' but costs ' + row.amount + '. Not marked paid.');
    return { ok: false, reason: 'amount_mismatch', row };
  }

  const now = new Date().toISOString();
  const { data: upd, error: updErr } = await supabase
    .from('document_requests')
    .update({ status: 'paid', paid_at: now, paid_via: via, payment_id: paymentId || null, qr_string: null, updated_at: now })
    .eq('id', row.id)
    .eq('status', 'awaiting_payment')
    .select('id');
  if (updErr) throw new Error('Database error while recording a payment.');
  if (!upd || !upd.length) return { ok: true, already: true, row }; // another call got there first

  await audit(req || null, via === 'manual' ? 'document.mark_paid' : 'document.paid', 'document_request', row.id, {
    amount: row.amount, via, payment_id: paymentId || null
  });

  const prof = row.alumni_profiles || {};
  // Awaited on purpose so the mail is not lost on serverless hosts. sendMail never throws.
  await sendMail({
    to: (prof.users && prof.users.email) || prof.email,
    subject: 'TechniConnect: payment received for ' + refNo(row.id),
    text: 'Hi ' + (prof.first_name || 'there') + ',\n\nWe received your payment of ' + peso(row.amount) + ' for ' +
      docName(row) + (row.copies > 1 ? ' (' + row.copies + ' copies)' : '') + '.\n\nReference: ' + refNo(row.id) +
      '\n\nThe registrar will now prepare your document. You can follow its status in the Documents tab of your TechniConnect dashboard.'
  });
  return { ok: true, row: { ...row, status: 'paid', paid_at: now, paid_via: via } };
}

// The QR code expired or was cancelled at Xendit: hide it so the alumna can make a new one.
// payment_request_id stays, so a payment that still arrives for it is matched to the request.
async function clearQr(supabase, paymentRequestId) {
  return supabase
    .from('document_requests')
    .update({ qr_string: null, updated_at: new Date().toISOString() })
    .eq('payment_request_id', paymentRequestId)
    .eq('status', 'awaiting_payment');
}

module.exports = { attachQr, markPaid, clearQr, docName, peso };
