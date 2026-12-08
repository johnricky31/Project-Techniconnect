// Xendit webhook: Xendit calls this when a QR Ph payment goes through (or a QR code expires).
//   POST /payments/xendit/webhook   (public; checked with the x-callback-token header)
// Set the URL in the Xendit Dashboard > Settings > Webhooks, under Payments API v3:
//   https://YOUR-APP.vercel.app/payments/xendit/webhook
// and copy the "Webhook verification token" from that page into XENDIT_WEBHOOK_TOKEN.
const express = require('express');
const { createClient } = require('@supabase/supabase-js');
const H = require('../lib/helpers');
const { markPaid, clearQr } = require('../lib/payments');

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
const router = express.Router();

// What was actually paid: the captured amount, or the requested amount if no captures are listed
function paidAmount(data) {
  const caps = Array.isArray(data.captures) ? data.captures : [];
  if (caps.length) return caps.reduce((s, c) => s + Number(c.capture_amount || 0), 0);
  return data.request_amount != null ? Number(data.request_amount) : null;
}

router.post('/xendit/webhook', async (req, res) => {
  const token = String(process.env.XENDIT_WEBHOOK_TOKEN || '');
  if (!token) return res.status(503).json({ error: 'XENDIT_WEBHOOK_TOKEN is not set on the server.' });
  if (!H.safeEqual(req.get('x-callback-token') || '', token)) return res.status(401).json({ error: 'Invalid callback token.' });

  const event = req.body && req.body.event;
  const data = (req.body && req.body.data) || {};
  try {
    if (event === 'payment.capture' && data.status === 'SUCCEEDED') {
      const base = { paymentId: data.payment_id, amount: paidAmount(data), via: 'qrph' };
      let result = await markPaid(supabase, { ...base, where: { paymentRequestId: data.payment_request_id } });
      // Paid on an older QR code that was replaced: match it by our reference number instead
      const m = /^DOC-(\d+)$/.exec(String(data.reference_id || ''));
      if (result.reason === 'not_found' && m) {
        result = await markPaid(supabase, { ...base, where: { id: parseInt(m[1], 10) } });
      }
      if (!result.ok) console.error('[webhook] payment ' + data.payment_id + ' not applied: ' + result.reason);
    } else if (event === 'payment_request.expiry' && data.payment_request_id) {
      await clearQr(supabase, data.payment_request_id);
    }
    // Other events (payment.failure and so on) need no action. Always answer 200 so Xendit stops retrying.
    res.json({ received: true });
  } catch (e) {
    console.error('[webhook] ' + e.message);
    res.status(500).json({ error: 'Could not process the webhook. Xendit will retry.' }); // a database hiccup: let Xendit retry
  }
});

module.exports = router;
