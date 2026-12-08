// Profile photo privacy: proves a hidden photo never reaches other alumni,
// and that the new endpoints refuse anyone who is not signed in.
const request = require('supertest');
const M = require('../lib/media');
const app = require('../server');

const fakeStorage = {
  storage: { from: () => ({ createSignedUrls: async (paths) => ({ data: paths.map((p) => ({ path: p, signedUrl: 'https://signed/' + p })) }) }) }
};

describe('profile photos for other people', () => {
  test('a photo is only linked when the owner turned it on', async () => {
    const out = await M.signProfilePhotos(fakeStorage, [
      { id: 1, first_name: 'A', photo_path: 'alumni-1/a.jpg', show_photo: true },
      { id: 2, first_name: 'B', photo_path: 'alumni-2/b.jpg', show_photo: false },
      { id: 3, first_name: 'C', photo_path: null, show_photo: true }
    ]);
    expect(out[0].photo_url).toBe('https://signed/alumni-1/a.jpg');
    expect(out[1].photo_url).toBeNull();
    expect(out[2].photo_url).toBeNull();
    // Neither the storage path nor the switch leaves the server
    out.forEach((r) => { expect(r).not.toHaveProperty('photo_path'); expect(r).not.toHaveProperty('show_photo'); });
  });
});

describe('photo and data endpoints need a signed-in alumna', () => {
  test('upload is refused without a session', async () => {
    const res = await request(app).post('/alumni/settings/photo');
    expect([302, 401, 403]).toContain(res.status); // 302 = sent to the login page
  });
  test('remove is refused without a session', async () => {
    const res = await request(app).delete('/alumni/settings/photo');
    expect([302, 401, 403]).toContain(res.status); // 302 = sent to the login page
  });
  test('data export is refused without a session', async () => {
    const res = await request(app).get('/alumni/settings/export');
    expect([302, 401, 403]).toContain(res.status); // 302 = sent to the login page
  });
});
