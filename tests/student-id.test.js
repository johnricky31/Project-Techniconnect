// Pure helper tests: no database needed.
const H = require('../lib/helpers');

describe('student ID format (YY-####-###)', () => {
  it('accepts the dashed form and the same digits without dashes', () => {
    expect(H.formatStudentId('21-1234-567')).toBe('21-1234-567');
    expect(H.formatStudentId('211234567')).toBe('21-1234-567');
    expect(H.formatStudentId(' 21 1234 567 ')).toBe('21-1234-567');
  });

  it('rejects anything that is not 9 digits', () => {
    ['', null, '2020-0001', '21-1234-56', '21-1234-5678', 'AB-1234-567', '21/1234/567'].forEach((bad) => {
      expect(H.formatStudentId(bad)).toBeNull();
    });
  });

  it('checks the year enrolled against the batch year', () => {
    expect(H.studentIdFitsBatch('21-1234-567', 2025)).toBe(true);  // enrolled 2021
    expect(H.studentIdFitsBatch('98-1234-567', 2002)).toBe(true);  // enrolled 1998, not 2098
    expect(H.studentIdFitsBatch('25-1234-567', 2025)).toBe(false); // graduated the year they enrolled
    expect(H.studentIdFitsBatch('05-1234-567', 2025)).toBe(false); // 20 years is not believable
    expect(H.studentIdFitsBatch('21-1234-567', '')).toBe(true);    // no batch given, nothing to compare
  });
});
