/* ==========================================================
   TechniConnect - registration in five short steps, then a review
   Save as: public/js/register-steps.js (loaded after register.html's own script)

   Progressive: without this script every fieldset shows and the form works as before.
   The page's own script still owns validation and the submit request; this file only
   shows one fieldset at a time, checks that step before moving on, and adds a review.
   Nothing here is sent anywhere; the ID preview stays in the browser.
   ========================================================== */
(function () {
  'use strict';
  var form = document.getElementById('registerForm');
  if (!form) return;
  var $ = function (id) { return document.getElementById(id); };
  var sets = Array.prototype.slice.call(form.querySelectorAll('fieldset'));
  if (sets.length < 2) return;

  var names = sets.map(function (fs) {
    var lg = fs.querySelector('legend');
    return lg ? lg.textContent.replace(/^\s*\d+\s*/, '').trim() : 'Step';
  });
  names.push('Review');
  var current = 0;
  var submitBtn = $('regBtn');
  var consent = form.querySelector('.flash.info');

  // ---------- the progress list above the form ----------
  var progress = document.createElement('ol');
  progress.className = 'form-steps';
  progress.setAttribute('aria-label', 'Registration steps');
  progress.innerHTML = names.map(function (n, i) {
    return '<li data-step="' + i + '"><span class="form-steps-num" aria-hidden="true">' + (i + 1) + '</span><span class="form-steps-name">' + escapeHtml(n) + '</span></li>';
  }).join('');
  form.insertBefore(progress, form.firstChild);

  // A live line for screen readers: "Step 2 of 6, Personal details"
  var live = document.createElement('p');
  live.className = 'sr-only';
  live.setAttribute('aria-live', 'polite');
  form.insertBefore(live, progress.nextSibling);

  // ---------- the review step ----------
  var review = document.createElement('section');
  review.className = 'form-review';
  review.setAttribute('aria-labelledby', 'reviewTitle');
  review.innerHTML = '<h2 class="section-title" id="reviewTitle" tabindex="-1">Check your details</h2>' +
    '<p class="small">Alumni Affairs compares these with your ID. Fix anything that does not match before you submit.</p>' +
    '<div id="reviewList"></div>';
  form.insertBefore(review, consent || submitBtn);

  // ---------- Back and Next ----------
  var nav = document.createElement('div');
  nav.className = 'form-step-nav';
  nav.innerHTML = '<button type="button" class="button ghost" data-back>Back</button>' +
    '<button type="button" class="button primary" data-next>Next</button>';
  form.insertBefore(nav, consent || submitBtn);
  var backBtn = nav.querySelector('[data-back]');
  var nextBtn = nav.querySelector('[data-next]');

  // ---------- password checklist ----------
  var pw = $('reg-password'), confirmPw = $('reg-confirm');
  var checklist = document.createElement('ul');
  checklist.className = 'pw-checklist';
  checklist.setAttribute('aria-live', 'polite');
  checklist.innerHTML = '<li data-rule="len">8 characters or more</li><li data-rule="match">Both passwords match</li>';
  var pwGroup = confirmPw.closest('.grid-2') || confirmPw.closest('.form-group');
  pwGroup.parentNode.insertBefore(checklist, pwGroup.nextSibling);
  function updateChecklist() {
    var len = pw.value.length >= 8;
    var match = !!confirmPw.value && confirmPw.value === pw.value;
    checklist.querySelector('[data-rule="len"]').classList.toggle('met', len);
    checklist.querySelector('[data-rule="match"]').classList.toggle('met', match);
  }
  pw.addEventListener('input', updateChecklist);
  confirmPw.addEventListener('input', updateChecklist);

  // ---------- programs narrowed to the chosen college ----------
  var college = $('reg-college'), program = $('reg-program');
  if (college && program && typeof programsFor === 'function') {
    college.addEventListener('change', function () {
      var keep = program.value;
      var list = programsFor(college.value);
      program.innerHTML = optionsHtml(list, list.indexOf(keep) >= 0 ? keep : '', college.value ? 'Select program' : 'Select program');
    });
  }

  // ---------- ID: a local preview, never uploaded before Submit ----------
  var fileInput = $('reg-id');
  var preview = document.createElement('figure');
  preview.className = 'id-preview';
  preview.hidden = true;
  fileInput.parentNode.insertBefore(preview, $('err-file'));
  var previewUrl = null;
  function showPreview() {
    if (previewUrl) { URL.revokeObjectURL(previewUrl); previewUrl = null; }
    var f = fileInput.files && fileInput.files[0];
    if (!f) { preview.hidden = true; preview.innerHTML = ''; return; }
    if (/^image\//.test(f.type)) {
      previewUrl = URL.createObjectURL(f);
      preview.innerHTML = '<img src="' + previewUrl + '" alt="Preview of the ID you chose">' +
        '<figcaption>Only you can see this preview. The file is sent when you submit.</figcaption>';
    } else {
      preview.innerHTML = '<p class="id-preview-file"><svg class="icon" aria-hidden="true"><use href="/img/icons.svg#file-text"/></svg>' + escapeHtml(f.name) + '</p>' +
        '<figcaption>PDF files show no preview. Check that it is the right file.</figcaption>';
    }
    preview.hidden = false;
  }
  fileInput.addEventListener('change', function () { setTimeout(showPreview, 0); });
  ['dragenter', 'dragover'].forEach(function (t) { fileInput.addEventListener(t, function () { fileInput.classList.add('is-dragging'); }); });
  ['dragleave', 'drop'].forEach(function (t) { fileInput.addEventListener(t, function () { fileInput.classList.remove('is-dragging'); }); });

  // ---------- checking one step ----------
  // The page's script validates on blur, so a blur on each field runs its own rule.
  function stepIsValid(i) {
    if (i >= sets.length) return true;
    var fs = sets[i];
    fs.querySelectorAll('input, select, textarea').forEach(function (el) {
      if (el.type !== 'file') el.dispatchEvent(new Event('blur'));
    });
    if (fs.contains(fileInput) && !(fileInput.files && fileInput.files[0])) {
      $('err-file').textContent = 'Upload your government-issued ID.';
      fileInput.classList.add('input-error');
      fileInput.setAttribute('aria-invalid', 'true');
      $('err-file').classList.add('visible');
    }
    var bad = fs.querySelector('.input-error');
    if (bad) { bad.focus(); return false; }
    return true;
  }

  // ---------- the review list ----------
  function val(id) { var el = $(id); return el ? el.value.trim() : ''; }
  function buildReview() {
    var f = fileInput.files && fileInput.files[0];
    var groups = [
      { step: 0, rows: [['Email', val('reg-email')], ['Password', pw.value ? 'Set' : '']] },
      { step: 1, rows: [['Name', [val('reg-first'), val('reg-middle'), val('reg-last')].filter(Boolean).join(' ')]] },
      { step: 2, rows: [['Student ID', val('reg-student')], ['Batch year', val('reg-batch')], ['College', val('reg-college')], ['Program', val('reg-program')]] },
      { step: 3, rows: [['Contact number', val('reg-contact')], ['Address', val('reg-address')]] },
      { step: 4, rows: [['ID document', f ? f.name : '']] }
    ];
    $('reviewList').innerHTML = groups.map(function (g) {
      return '<div class="review-group"><div class="review-head"><h3>' + escapeHtml(names[g.step]) + '</h3>' +
        '<button type="button" class="link-button" data-edit="' + g.step + '">Edit<span class="sr-only"> ' + escapeHtml(names[g.step]) + '</span></button></div>' +
        '<dl>' + g.rows.map(function (r) {
          return '<div><dt>' + escapeHtml(r[0]) + '</dt><dd>' + (r[1] ? escapeHtml(r[1]) : '<span class="small">Not given</span>') + '</dd></div>';
        }).join('') + '</dl></div>';
    }).join('');
  }
  $('reviewList').addEventListener('click', function (e) {
    var b = e.target.closest('[data-edit]');
    if (b) go(Number(b.dataset.edit), true);
  });

  // ---------- moving between steps ----------
  function go(i, focus) {
    current = Math.max(0, Math.min(i, names.length - 1));
    var onReview = current === sets.length;
    sets.forEach(function (fs, n) { fs.hidden = n !== current; });
    review.hidden = !onReview;
    if (onReview) buildReview();
    submitBtn.hidden = !onReview;
    if (consent) consent.hidden = !onReview;
    nextBtn.hidden = onReview;
    backBtn.disabled = current === 0;
    progress.querySelectorAll('li').forEach(function (li, n) {
      li.classList.toggle('done', n < current);
      if (n === current) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current');
    });
    live.textContent = 'Step ' + (current + 1) + ' of ' + names.length + ', ' + names[current];
    if (focus) {
      var target = onReview ? $('reviewTitle') : sets[current].querySelector('input:not([type="hidden"]), select, textarea');
      if (target) target.focus();
      progress.scrollIntoView({ block: 'nearest' });
    }
  }
  nextBtn.addEventListener('click', function () { if (stepIsValid(current)) go(current + 1, true); });
  backBtn.addEventListener('click', function () { go(current - 1, true); });

  // Enter inside a field moves to the next step instead of submitting early
  form.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter' || current === sets.length) return;
    var t = e.target;
    if (t.tagName === 'TEXTAREA' || t.type === 'button' || t.type === 'submit' || t.type === 'file') return;
    e.preventDefault();
    nextBtn.click();
  });

  // If the page's own submit check finds a problem, open the step that holds it
  form.addEventListener('submit', function () {
    setTimeout(function () {
      var bad = form.querySelector('.input-error');
      if (!bad) return;
      var i = sets.findIndex(function (fs) { return fs.contains(bad); });
      if (i >= 0) { go(i); bad.focus(); }
    }, 0);
  });

  form.classList.add('is-stepped');
  go(0, false);
})();
