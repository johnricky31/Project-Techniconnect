// Small Xendit client for QR Ph, using Payments API v3 (POST /v3/payment_requests).
// Docs: https://docs.xendit.co/apidocs/create-payment-request
//
// Settings (.env):
//   XENDIT_SECRET_KEY     secret API key. A key starting with xnd_development_ is test mode.
//   XENDIT_WEBHOOK_TOKEN  "Webhook verification token" from Dashboard > Settings > Webhooks
//
// With no XENDIT_SECRET_KEY the app runs in "demo" mode: it shows a fake QR code and the
// Simulate button marks the request paid without calling Xendit. Good for offline demos.
const BASE_URL = 'https://api.xendit.co';
const API_VERSION = '2024-11-11';

const secretKey = () => String(process.env.XENDIT_SECRET_KEY || '').trim();

// 'demo' (no key), 'test' (development key) or 'live' (production key)
function mode() {
  const k = secretKey();
  if (!k) return 'demo';
  return k.startsWith('xnd_production') ? 'live' : 'test';
}

async function call(method, path, body) {
  const res = await fetch(BASE_URL + path, {
    method,
    headers: {
      Authorization: 'Basic ' + Buffer.from(secretKey() + ':').toString('base64'),
      'api-version': API_VERSION,
      'Content-Type': 'application/json'
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.message || data.error_code || 'Xendit request failed (' + res.status + ').');
    err.status = res.status;
    err.code = data.error_code;
    throw err;
  }
  return data;
}

// The QR string sits in actions[] as { type: 'PRESENT_TO_CUSTOMER', descriptor: 'QR_STRING', value }
function qrStringOf(pr) {
  const a = (pr.actions || []).find((x) => x.descriptor === 'QR_STRING');
  return a ? a.value : null;
}

async function createQrPayment({ referenceId, amount, description, metadata }) {
  const pr = await call('POST', '/v3/payment_requests', {
    reference_id: referenceId,
    type: 'PAY',
    country: 'PH',
    currency: 'PHP',
    request_amount: amount,
    capture_method: 'AUTOMATIC',
    channel_code: 'QRPH',
    description,
    metadata
  });
  const qr = qrStringOf(pr);
  if (!qr) throw new Error('Xendit did not return a QR code. Check that QR Ph is enabled on your Xendit account.');
  return { id: pr.payment_request_id, qrString: qr, status: pr.status };
}

const getPaymentRequest = (id) => call('GET', '/v3/payment_requests/' + encodeURIComponent(id));

// Test mode only. Xendit answers PENDING, then sends the payment.capture webhook.
function simulatePayment(id, amount) {
  if (mode() !== 'test') throw new Error('Simulated payments only work with a Xendit test key.');
  return call('POST', '/v3/payment_requests/' + encodeURIComponent(id) + '/simulate', { amount });
}

const cancelPaymentRequest = (id) => call('POST', '/v3/payment_requests/' + encodeURIComponent(id) + '/cancel');

module.exports = { mode, createQrPayment, getPaymentRequest, simulatePayment, cancelPaymentRequest, qrStringOf };
