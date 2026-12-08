// Document requests + QR Ph payments. Uses an in-memory database and a fake Xendit, so it runs offline.
const express = require('express');
const request = require('supertest');

jest.mock('@supabase/supabase-js', () => {
  const { createFakeSupabase } = require('./helpers/fake-supabase');
  const fake = createFakeSupabase();
  return { createClient: () => fake, __fake: fake };
});
jest.mock('../lib/mail', () => ({ sendMail: jest.fn(async () => true) }));

let fake, sendMail, app, sessionUser;

// Fresh modules for every test, so the per-IP rate limits start from zero each time
function makeApp() {
  jest.resetModules();
  fake = require('@supabase/supabase-js').__fake;
  sendMail = require('../lib/mail').sendMail;
  const documents = require('../routes/documents');
  const payments = require('../routes/payments');
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { req.session = { user: sessionUser }; next(); });
  app.use('/alumni/documents', documents.alumni);
  app.use('/staff/documents', documents.staff);
  app.use('/payments', payments);
  return app;
}
const asAlumna = () => { sessionUser = { id: 10, role: 'alumni' }; };
const asStaff = () => { sessionUser = { id: 1, role: 'staff' }; };
const rows = () => fake.db.document_requests || [];

// Fake Xendit API: records calls and answers like Payments API v3
let xenditCalls;
let xenditStatus;
function fakeXendit() {
  xenditCalls = [];
  xenditStatus = 'REQUIRES_ACTION';
  global.fetch = jest.fn(async (url, opts) => {
    const body = opts.body ? JSON.parse(opts.body) : null;
    xenditCalls.push({ url, method: opts.method, body, headers: opts.headers });
    let json = {};
    if (opts.method === 'POST' && url.endsWith('/v3/payment_requests')) {
      json = {
        payment_request_id: 'pr-' + body.reference_id, reference_id: body.reference_id, status: 'REQUIRES_ACTION',
        request_amount: body.request_amount,
        actions: [{ type: 'PRESENT_TO_CUSTOMER', descriptor: 'QR_STRING', value: '000201010212QRPH' + body.reference_id }]
      };
    } else if (url.endsWith('/simulate')) {
      json = { status: 'PENDING', message: 'processing' };
    } else if (opts.method === 'GET') {
      json = { status: xenditStatus, request_amount: 150, latest_payment_id: 'py-checked' };
    }
    return { ok: true, status: 200, json: async () => json };
  });
}

beforeEach(() => {
  app = makeApp();
  fake.seed('users', [{ id: 10, email: 'ana@example.com', role: 'alumni' }, { id: 11, email: 'ben@example.com', role: 'alumni' }, { id: 1, email: 'staff@cit.edu', role: 'staff' }]);
  fake.seed('alumni_profiles', [
    { id: 100, user_id: 10, first_name: 'Ana', last_name: 'Cruz', is_verified: true, email: 'ana@example.com' },
    { id: 101, user_id: 11, first_name: 'Ben', last_name: 'Reyes', is_verified: false }
  ]);
  delete process.env.XENDIT_SECRET_KEY;
  process.env.XENDIT_WEBHOOK_TOKEN = 'secret-token';
  fakeXendit();
  asAlumna();
});

async function newRequest(body) {
  return request(app).post('/alumni/documents').send(Object.assign({ document_type: 'tor', copies: 2, purpose: 'Employment' }, body || {}));
}

describe('alumni: making a request', () => {
  it('prices the request on the server and makes a QR code (demo mode)', async () => {
    const res = await newRequest({ amount: 1 }); // a made-up amount from the browser is ignored
    expect(res.status).toBe(201);
    const r = rows()[0];
    expect(Number(r.amount)).toBe(300);
    expect(r.status).toBe('awaiting_payment');
    expect(r.payment_provider).toBe('demo');
    expect(r.qr_string).toMatch(/DEMO/);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('calls Xendit with QRPH when a test key is set', async () => {
    process.env.XENDIT_SECRET_KEY = 'xnd_development_abc';
    const res = await newRequest();
    expect(res.status).toBe(201);
    const call = xenditCalls[0];
    expect(call.url).toBe('https://api.xendit.co/v3/payment_requests');
    expect(call.headers['api-version']).toBe('2024-11-11');
    expect(call.body).toMatchObject({ channel_code: 'QRPH', currency: 'PHP', country: 'PH', type: 'PAY', request_amount: 300, reference_id: 'DOC-000001' });
    expect(rows()[0].payment_request_id).toBe('pr-DOC-000001');
    expect(rows()[0].qr_string).toBe('000201010212QRPHDOC-000001');
  });

  it('rejects unknown documents, bad copies and missing purpose', async () => {
    expect((await newRequest({ document_type: 'fake' })).status).toBe(400);
    expect((await newRequest({ copies: 9 })).status).toBe(400);
    expect((await newRequest({ purpose: '' })).status).toBe(400);
    expect(rows()).toHaveLength(0);
  });

  it('blocks accounts that are not verified yet', async () => {
    sessionUser = { id: 11, role: 'alumni' };
    expect((await newRequest()).status).toBe(403);
  });

  it('limits unpaid requests to 3', async () => {
    for (let i = 0; i < 3; i++) expect((await newRequest()).status).toBe(201);
    expect((await newRequest()).status).toBe(400);
  });

  it('keeps alumni out of each other\'s requests', async () => {
    await newRequest();
    sessionUser = { id: 11, role: 'alumni' };
    expect((await request(app).get('/alumni/documents/1')).status).toBe(404);
  });
});

describe('paying', () => {
  it('demo mode: Simulate marks it paid and emails a receipt', async () => {
    await newRequest();
    const res = await request(app).post('/alumni/documents/1/simulate');
    expect(res.body.status).toBe('paid');
    expect(rows()[0]).toMatchObject({ status: 'paid', paid_via: 'qrph', qr_string: null });
    expect(sendMail).toHaveBeenCalledWith(expect.objectContaining({ to: 'ana@example.com' }));
  });

  it('test mode: Simulate asks Xendit, and the webhook marks it paid', async () => {
    process.env.XENDIT_SECRET_KEY = 'xnd_development_abc';
    await newRequest({ copies: 1 });
    const sim = await request(app).post('/alumni/documents/1/simulate');
    expect(sim.body.status).toBe('pending');
    expect(xenditCalls[1].url).toBe('https://api.xendit.co/v3/payment_requests/pr-DOC-000001/simulate');
    expect(rows()[0].status).toBe('awaiting_payment');

    const hook = {
      event: 'payment.capture',
      data: { payment_id: 'py-1', payment_request_id: 'pr-DOC-000001', reference_id: 'DOC-000001', status: 'SUCCEEDED', request_amount: 150, captures: [{ capture_id: 'c1', capture_amount: 150 }] }
    };
    const res = await request(app).post('/payments/xendit/webhook').set('x-callback-token', 'secret-token').send(hook);
    expect(res.status).toBe(200);
    expect(rows()[0]).toMatchObject({ status: 'paid', payment_id: 'py-1' });

    // Xendit can send the same webhook again: nothing changes and no second email
    sendMail.mockClear();
    await request(app).post('/payments/xendit/webhook').set('x-callback-token', 'secret-token').send(hook);
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('simulate is refused with a live key', async () => {
    await newRequest();
    process.env.XENDIT_SECRET_KEY = 'xnd_production_abc';
    expect((await request(app).post('/alumni/documents/1/simulate')).status).toBe(403);
  });

  it('webhook rejects a wrong token', async () => {
    const res = await request(app).post('/payments/xendit/webhook').set('x-callback-token', 'nope').send({ event: 'payment.capture', data: {} });
    expect(res.status).toBe(401);
  });

  it('webhook does not mark a short payment as paid', async () => {
    process.env.XENDIT_SECRET_KEY = 'xnd_development_abc';
    await newRequest({ copies: 2 }); // 300
    await request(app).post('/payments/xendit/webhook').set('x-callback-token', 'secret-token')
      .send({ event: 'payment.capture', data: { payment_id: 'py-2', payment_request_id: 'pr-DOC-000001', status: 'SUCCEEDED', request_amount: 150 } });
    expect(rows()[0].status).toBe('awaiting_payment');
  });

  it('a payment on a replaced QR code is still matched by reference number', async () => {
    process.env.XENDIT_SECRET_KEY = 'xnd_development_abc';
    await newRequest({ copies: 1 });
    rows()[0].payment_request_id = 'pr-newer';
    await request(app).post('/payments/xendit/webhook').set('x-callback-token', 'secret-token')
      .send({ event: 'payment.capture', data: { payment_id: 'py-3', payment_request_id: 'pr-old', reference_id: 'DOC-000001', status: 'SUCCEEDED', request_amount: 150 } });
    expect(rows()[0].status).toBe('paid');
  });

  it('expiry webhook hides the QR code so a new one can be made', async () => {
    process.env.XENDIT_SECRET_KEY = 'xnd_development_abc';
    await newRequest();
    await request(app).post('/payments/xendit/webhook').set('x-callback-token', 'secret-token')
      .send({ event: 'payment_request.expiry', data: { payment_request_id: 'pr-DOC-000001' } });
    expect(rows()[0].qr_string).toBeNull();
    expect((await request(app).post('/alumni/documents/1/qr')).status).toBe(200);
    expect(rows()[0].qr_string).toBeTruthy();
  });

  it('check asks Xendit and marks it paid when the webhook never came', async () => {
    process.env.XENDIT_SECRET_KEY = 'xnd_development_abc';
    await newRequest({ copies: 1 });
    xenditStatus = 'SUCCEEDED';
    const res = await request(app).post('/alumni/documents/1/check');
    expect(res.body.status).toBe('paid');
    expect(rows()[0].payment_id).toBe('py-checked');
  });

  it('an unpaid request can be cancelled, a paid one cannot', async () => {
    await newRequest();
    await newRequest();
    expect((await request(app).post('/alumni/documents/1/cancel').send({ reason: 'wrong document' })).status).toBe(200);
    expect(rows()[0].status).toBe('cancelled');
    await request(app).post('/alumni/documents/2/simulate');
    expect((await request(app).post('/alumni/documents/2/cancel')).status).toBe(400);
  });
});

describe('staff', () => {
  it('moves a paid request through each step and emails when ready', async () => {
    await newRequest();
    await request(app).post('/alumni/documents/1/simulate');
    asStaff();
    const list = await request(app).get('/staff/documents?status=paid');
    expect(list.body.requests).toHaveLength(1);
    expect(list.body.counts.paid).toBe(1);

    sendMail.mockClear();
    expect((await request(app).post('/staff/documents/1/advance')).body.status).toBe('processing');
    expect((await request(app).post('/staff/documents/1/advance').send({ note: 'Window 3' })).body.status).toBe('ready');
    expect(sendMail).toHaveBeenCalledWith(expect.objectContaining({ subject: expect.stringContaining('ready for pickup') }));
    expect((await request(app).post('/staff/documents/1/advance')).body.status).toBe('released');
    expect((await request(app).post('/staff/documents/1/advance')).status).toBe(400);
  });

  it('cannot skip payment by advancing an unpaid request', async () => {
    await newRequest();
    asStaff();
    expect((await request(app).post('/staff/documents/1/advance')).status).toBe(400);
  });

  it('mark as paid needs a note and records a manual payment', async () => {
    await newRequest();
    asStaff();
    expect((await request(app).post('/staff/documents/1/mark-paid').send({})).status).toBe(400);
    expect((await request(app).post('/staff/documents/1/mark-paid').send({ note: 'OR 123456' })).status).toBe(200);
    expect(rows()[0]).toMatchObject({ status: 'paid', paid_via: 'manual', staff_note: 'OR 123456' });
  });
});
