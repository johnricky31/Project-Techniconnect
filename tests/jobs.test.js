// Pure checks for lib/jobs.js (no database needed)
const J = require('../lib/jobs');

describe('job offer details', () => {
  test('keeps only real day names, in week order', () => {
    expect(J.readDetails({ work_days: 'Fri,Mon,Funday,Tue' }).value.work_days).toEqual(['Mon', 'Tue', 'Fri']);
  });
  test('needs both times or neither', () => {
    expect(J.readDetails({ work_start: '08:00' }).error).toBeTruthy();
    expect(J.readDetails({ work_start: '08:00', work_end: '17:00' }).value).toMatchObject({ work_start: '08:00', work_end: '17:00' });
    expect(J.readDetails({}).value).toMatchObject({ work_start: null, work_end: null, map_query: null });
  });
  test('rejects bad times and overlong map text', () => {
    expect(J.readDetails({ work_start: '25:00', work_end: '17:00' }).error).toBeTruthy();
    expect(J.readDetails({ map_query: 'x'.repeat(201) }).error).toBeTruthy();
  });
  test('photo check reads the first bytes, not the name', () => {
    expect(J.isPhoto(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toMatchObject({ ext: 'jpg' });
    expect(J.isPhoto(Buffer.from([0x89, 0x50, 0x4e, 0x47]))).toMatchObject({ ext: 'png' });
    expect(J.isPhoto(Buffer.from('%PDF-1.7'))).toBeNull();
    expect(J.isPhoto(Buffer.from('MZ\x90\x00'))).toBeNull();
  });
  test('photo paths are random and tied to the job id', () => {
    const a = J.photoPath(7, 'jpg'), b = J.photoPath(7, 'jpg');
    expect(a).toMatch(/^job-7\/[0-9a-f]{24}\.jpg$/);
    expect(a).not.toBe(b);
  });
  test('signed links replace the raw storage path', async () => {
    const fake = { storage: { from: () => ({ createSignedUrls: async (paths) => ({ data: paths.map((p) => ({ path: p, signedUrl: 'https://signed/' + p })) }) }) } };
    const out = await J.attachPhotoUrls(fake, [{ id: 1, company_photo_path: 'job-1/a.jpg' }, { id: 2, company_photo_path: null }]);
    expect(out[0]).toEqual({ id: 1, company_photo_url: 'https://signed/job-1/a.jpg' });
    expect(out[1].company_photo_url).toBeNull();
    expect('company_photo_path' in out[0]).toBe(false);
  });
});
