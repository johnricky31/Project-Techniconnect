// "Download my data" is a PDF now. The PDF maker is tested directly (no database),
// and the route is tested with an in-memory database so it runs offline.
const express = require('express');
const request = require('supertest');

jest.mock('@supabase/supabase-js', () => {
  const { createFakeSupabase } = require('./helpers/fake-supabase');
  const fake = createFakeSupabase();
  return { createClient: () => fake, __fake: fake };
});

describe('PDF maker', () => {
  const { buildPdf, wrap, clean, textWidth, showValue, prettyLabel } = require('../lib/pdf');

  test('makes a real PDF file', () => {
    const buf = buildPdf({ title: 'Test (report)', footer: 'foot', sections: [{ heading: 'A', rows: [['Name', 'Ana']] }] });
    const text = buf.toString('latin1');
    expect(text.startsWith('%PDF-1.4')).toBe(true);
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true);
    expect(text).toContain('(Ana) Tj');
  });

  test('brackets and backslashes in text cannot break the file', () => {
    const text = buildPdf({ title: 'T', sections: [{ heading: 'H', rows: [['Note', 'a (b) \\ c']] }] }).toString('latin1');
    expect(text).toContain('a \\(b\\) \\\\ c');
  });

  test('long text wraps inside the column and a very long word is cut', () => {
    const lines = wrap('word '.repeat(60), 10, 200, false);
    expect(lines.length).toBeGreaterThan(1);
    lines.forEach((ln) => expect(textWidth(ln, 10, false)).toBeLessThanOrEqual(200));
    const cut = wrap('x'.repeat(200), 10, 100, false);
    cut.forEach((ln) => expect(textWidth(ln, 10, false)).toBeLessThanOrEqual(100));
  });

  test('keeps Filipino letters and replaces letters it cannot draw', () => {
    expect(clean('Peña Ñoño')).toBe('Peña Ñoño');
    expect(clean('漢字')).toBe('??');
  });

  test('long reports flow onto more pages', () => {
    const rows = Array.from({ length: 120 }, (_, i) => ['Row ' + i, 'value ' + i]);
    const text = buildPdf({ title: 'T', sections: [{ heading: 'H', rows }] }).toString('latin1');
    expect((text.match(/\/Type \/Page /g) || []).length).toBeGreaterThan(1);
    expect(text).toMatch(/Page 1 of \d+/);
  });

  test('values are written in plain words', () => {
    expect(showValue(null)).toBe('Not provided');
    expect(showValue(true)).toBe('Yes');
    expect(showValue([])).toBe('None');
    expect(showValue('2012-05-17')).toBe('May 17, 2012');
    expect(showValue('2026-11-15T13:37:13+00:00')).toContain('9:37'); // Philippine time is UTC+8
    expect(prettyLabel('batch_year')).toBe('Batch (graduation year)');
    expect(prettyLabel('some_new_field')).toBe('Some new field');
  });
});

describe('GET /alumni/settings/export', () => {
  let app, fake;

  beforeEach(() => {
    jest.resetModules();
    fake = require('@supabase/supabase-js').__fake;
    fake.reset();
    fake.seed('users', [{ id: 10, email: 'ana@example.com', role: 'alumni' }, { id: 11, email: 'ben@example.com', role: 'alumni' }]);
    fake.seed('alumni_profiles', [
      { id: 1, user_id: 10, first_name: 'Ana', last_name: 'Reyes', batch_year: 2012, photo_path: 'alumni-1/secret.jpg' },
      { id: 2, user_id: 11, first_name: 'Benedicto', last_name: 'Villanueva', batch_year: 2015 }
    ]);
    const router = require('../routes/alumni-settings');
    app = express();
    app.use((req, res, next) => { req.session = { user: { id: 10, role: 'alumni' } }; next(); });
    app.use('/alumni/settings', router);
  });

  test('sends a PDF download of my own data only', async () => {
    const res = await request(app).get('/alumni/settings/export').buffer(true).parse((r, cb) => {
      const chunks = []; r.on('data', (c) => chunks.push(c)); r.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/application\/pdf/);
    expect(res.headers['content-disposition']).toMatch(/techniconnect-my-data\.pdf/);
    expect(res.headers['cache-control']).toBe('no-store');
    const text = res.body.toString('latin1');
    expect(text.startsWith('%PDF-')).toBe(true);
    expect(text).toContain('Reyes');
    expect(text).not.toContain('Villanueva'); // another alumna's data never appears
    expect(text).not.toContain('secret.jpg'); // storage paths stay out
  });
});
