// Pure checks for lib/media.js (no database needed)
const M = require('../lib/media');

describe('shared photo helpers', () => {
  test('accepts JPG, PNG and WebP by their first bytes only', () => {
    expect(M.isPhoto(Buffer.from([0xff, 0xd8, 0xff, 0xe1]))).toMatchObject({ ext: 'jpg' });
    expect(M.isPhoto(Buffer.from([0x89, 0x50, 0x4e, 0x47]))).toMatchObject({ ext: 'png' });
    expect(M.isPhoto(Buffer.from('RIFF\0\0\0\0WEBPVP8 '))).toMatchObject({ ext: 'webp' });
    expect(M.isPhoto(Buffer.from('GIF89a'))).toBeNull();
    expect(M.isPhoto(Buffer.from('<svg onload=alert(1)>'))).toBeNull();
  });
  test('file names are random and grouped by record', () => {
    expect(M.photoPath('event', 3, 'png')).toMatch(/^event-3\/[0-9a-f]{24}\.png$/);
  });
  test('signRows swaps the path for a link and hides the path', async () => {
    const fake = { storage: { from: () => ({ createSignedUrls: async (p) => ({ data: p.map((x) => ({ path: x, signedUrl: 'https://s/' + x })) }) }) } };
    const out = await M.signRows(fake, 'post-photos', [{ id: 1, photo_path: 'event-1/a.jpg' }, { id: 2, photo_path: null }], 'photo_path', 'photo_url');
    expect(out).toEqual([{ id: 1, photo_url: 'https://s/event-1/a.jpg' }, { id: 2, photo_url: null }]);
  });
  test('savePhoto refuses a file that is not an image', async () => {
    const r = await M.savePhoto({}, { bucket: 'b', table: 't', id: 1, prefix: 'x', pathColumn: 'p', file: { buffer: Buffer.from('%PDF-1.4') } });
    expect(r.error).toBeTruthy();
  });
});
