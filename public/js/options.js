const COLLEGES = [
  'College of Engineering and Architecture',
  'College of Management, Business and Accountancy',
  'College of Arts, Sciences and Education',
  'College of Nursing and Allied Health Sciences',
  'College of Computer Studies',
  'College of Criminal Justice'
];

const PROGRAMS = [
  // College of Engineering and Architecture
  'BS Architecture',
  'BS Chemical Engineering',
  'BS Civil Engineering',
  'BS Computer Engineering',
  'BS Electrical Engineering',
  'BS Electronics Engineering',
  'BS Industrial Engineering',
  'BS Mechanical Engineering',
  'BS Mechanical Engineering with Computational Science',
  'BS Mechanical Engineering with Mechatronics',
  'BS Mining Engineering',
  // College of Management, Business and Accountancy
  'BS Accountancy',
  'BS Accounting Information Systems',
  'BS Management Accounting',
  'BS Business Administration',
  'BS Hospitality Management',
  'BS Tourism Management',
  'BS Office Administration',
  'Bachelor in Public Administration',
  // College of Arts, Sciences and Education
  'AB Communication',
  'AB English Language with Applied Linguistics',
  'Bachelor of Elementary Education',
  'Bachelor of Secondary Education',
  'Bachelor of Multimedia Arts',
  'BS Biology',
  'BS Math with Applied Industrial Mathematics',
  'BS Psychology',
  'Bachelor of Special Needs Education (Generalist)',
  // College of Nursing and Allied Health Sciences
  'BS Nursing',
  'BS Pharmacy',
  'BS Medical Technology/Medical Laboratory Science',
  // College of Computer Studies
  'BS Computer Science',
  'BS Information Technology',
  // College of Criminal Justice
  'BS Criminology'
];

// Programs grouped by college, built from the list above (same order, same names).
// Used to narrow the Program list once someone picks a college.
const PROGRAMS_BY_COLLEGE = (function () {
  const cuts = {
    'College of Engineering and Architecture': ['BS Architecture', 'BS Mining Engineering'],
    'College of Management, Business and Accountancy': ['BS Accountancy', 'Bachelor in Public Administration'],
    'College of Arts, Sciences and Education': ['AB Communication', 'Bachelor of Special Needs Education (Generalist)'],
    'College of Nursing and Allied Health Sciences': ['BS Nursing', 'BS Medical Technology/Medical Laboratory Science'],
    'College of Computer Studies': ['BS Computer Science', 'BS Information Technology'],
    'College of Criminal Justice': ['BS Criminology', 'BS Criminology']
  };
  const map = {};
  Object.keys(cuts).forEach(function (c) {
    const from = PROGRAMS.indexOf(cuts[c][0]);
    const to = PROGRAMS.indexOf(cuts[c][1]);
    map[c] = from >= 0 && to >= from ? PROGRAMS.slice(from, to + 1) : PROGRAMS.slice();
  });
  return map;
})();

// The programs to offer for a college; every program when no college is picked.
function programsFor(college) {
  return (college && PROGRAMS_BY_COLLEGE[college]) || PROGRAMS;
}

// Builds <option> tags. A saved value not in the list is kept so old data doesn't disappear.
function optionsHtml(list, selected, placeholder) {
  const opts = list.slice();
  if (selected && !opts.includes(selected)) opts.unshift(selected);
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  return '<option value="">' + (placeholder || 'Select...') + '</option>' +
    opts.map(o => `<option value="${esc(o)}"${o === selected ? ' selected' : ''}>${esc(o)}</option>`).join('');
}