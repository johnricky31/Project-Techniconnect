/* ==========================================================
   TechniConnect - shared UI helpers
   Save as: public/js/ui.js  (load BEFORE each page's own script)
   Pure presentation helpers: no network calls, no business logic.
   ========================================================== */
(function () {
  'use strict';

  // Escape text before putting it in innerHTML (prevents XSS)
  function escapeHtml(s) {
    if (s == null) return '';
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // "Maria Santos" -> "MS" (for avatar circles)
  function initials(first, last) {
    var a = String(first || '').trim().charAt(0);
    var b = String(last || '').trim().charAt(0);
    return (a + b).toUpperCase() || '?';
  }

  // Toast notification: one live region, announced by screen readers
  function notify(message, type) {
    type = type === 'error' ? 'error' : 'success';
    var region = document.getElementById('toastRegion');
    if (!region) {
      region = document.createElement('div');
      region.id = 'toastRegion';
      region.className = 'toast-region';
      region.setAttribute('aria-live', 'polite');
      document.body.appendChild(region);
    }
    var el = document.createElement('div');
    el.className = 'flash ' + type + ' toast';
    el.setAttribute('role', type === 'error' ? 'alert' : 'status');
    // Inline SVG icons (the old code escaped the HTML entity, so it showed as text like "&#10003;")
    var icon = type === 'error'
      ? '<svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 5l10 10M15 5L5 15"/></svg>'
      : '<svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M4 10.5l4 4 8-9"/></svg>';
    el.innerHTML =
      '<span class="tc-icon toast-icon" aria-hidden="true">' + icon + '</span>' +
      '<span class="toast-msg">' + escapeHtml(message) + '</span>';
    region.appendChild(el);
    // Dismiss with the out animation, then remove from DOM
    var hold = type === 'error' ? 6000 : 3500;
    setTimeout(function () {
      el.classList.add('toast--dismiss');
      setTimeout(function () { el.remove(); }, 300);
    }, hold);
  }

  // Modal helpers: remember the trigger, move focus in, give it back on close
  var FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

  function openModal(el, focusEl) {
    el._returnFocus = document.activeElement;
    el.classList.remove('hidden');
    document.body.classList.add('modal-open');
    var target = focusEl || el.querySelector(FOCUSABLE);
    if (target) target.focus();
  }

  function closeModalEl(el) {
    el.classList.add('hidden');
    document.body.classList.remove('modal-open');
    if (el._returnFocus && el._returnFocus.focus) el._returnFocus.focus();
  }

  // Escape closes the open modal; Tab stays inside it
  document.addEventListener('keydown', function (e) {
    var open = document.querySelector('.modal-backdrop:not(.hidden)');
    if (!open) return;
    if (e.key === 'Escape') { closeModalEl(open); return; }
    if (e.key !== 'Tab') return;
    var items = Array.prototype.filter.call(open.querySelectorAll(FOCUSABLE), function (n) { return n.offsetParent !== null; });
    if (!items.length) return;
    var first = items[0], last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  });

  // Show/Hide password button (text, not emoji, so it is consistent and readable by screen readers)
  function bindPasswordToggle(buttonId, inputId) {
    var btn = document.getElementById(buttonId);
    var input = document.getElementById(inputId);
    if (!btn || !input) return;
    btn.addEventListener('click', function () {
      var hide = input.type === 'password';
      input.type = hide ? 'text' : 'password';
      btn.textContent = hide ? 'Hide' : 'Show';
      btn.setAttribute('aria-pressed', hide ? 'true' : 'false');
    });
  }

  // In-page replacement for prompt(). The browser's prompt() is blocked inside VS Code's built-in
  // browser and other embedded views (it returns null at once), so buttons that relied on it did nothing.
  // Usage: const text = await askText({ title, label, okLabel, danger }); text is null when cancelled.
  function askText(opts) {
    opts = opts || {};
    return new Promise(function (resolve) {
      var wrap = document.createElement('div');
      wrap.className = 'modal-backdrop hidden';
      wrap.setAttribute('role', 'dialog');
      wrap.setAttribute('aria-modal', 'true');
      wrap.setAttribute('aria-labelledby', 'ask-title');
      wrap.innerHTML =
        '<div class="card modal-card">' +
          '<h2 class="section-title" id="ask-title"></h2>' +
          '<div class="ask-choices tc-actions" hidden></div>' +
          '<div class="form-group"><label for="ask-input" id="ask-label"></label><textarea id="ask-input" rows="3" maxlength="500" aria-describedby="ask-error"></textarea>' +
          '<div class="field-error" id="ask-error"></div></div>' +
          '<div class="tc-actions modal-actions">' +
            '<button type="button" class="button ghost btn-small" data-cancel>Cancel</button>' +
            '<button type="button" class="button btn-small" data-ok></button>' +
          '</div>' +
        '</div>';
      document.body.appendChild(wrap);
      wrap.querySelector('#ask-title').textContent = opts.title || 'Enter details';
      wrap.querySelector('#ask-label').textContent = opts.label || '';
      var input = wrap.querySelector('#ask-input');
      input.placeholder = opts.placeholder || '';
      var ok = wrap.querySelector('[data-ok]');
      ok.textContent = opts.okLabel || 'OK';
      ok.classList.add(opts.danger ? 'danger' : 'primary');

      var done = false;
      function finish(value) {
        if (done) return; done = true;
        var back = wrap._returnFocus;
        wrap.remove();
        document.body.classList.remove('modal-open');
        if (back && back.focus) back.focus();
        resolve(value);
      }
      // Ready-made answers (opts.choices) fill the box; staff can still edit the text
      if (opts.choices && opts.choices.length) {
        var box = wrap.querySelector('.ask-choices');
        box.hidden = false;
        opts.choices.forEach(function (c) {
          var b = document.createElement('button');
          b.type = 'button';
          b.className = 'decade-chip';
          b.textContent = c.label;
          b.addEventListener('click', function () { input.value = c.text; input.focus(); clearAskError(); });
          box.appendChild(b);
        });
      }
      var err = wrap.querySelector('#ask-error');
      function clearAskError() { err.classList.remove('visible'); input.removeAttribute('aria-invalid'); input.classList.remove('input-error'); }
      input.addEventListener('input', clearAskError);
      ok.onclick = function () {
        var v = input.value.trim();
        // opts.required: an empty answer is not accepted
        if (opts.required && !v) {
          err.textContent = opts.requiredMessage || 'This is required.';
          err.classList.add('visible');
          input.setAttribute('aria-invalid', 'true');
          input.classList.add('input-error');
          input.focus();
          return;
        }
        finish(v);
      };
      wrap.querySelector('[data-cancel]').onclick = function () { finish(null); };
      wrap.addEventListener('click', function (e) { if (e.target === wrap) finish(null); });
      wrap.addEventListener('keydown', function (e) { if (e.key === 'Escape') { e.stopPropagation(); finish(null); } });
      openModal(wrap, input);
    });
  }

  // On phones, CSS turns table rows into labelled cards. The labels come from the
  // column headings, so copy each heading into data-label on its cells. Tables are
  // built by page scripts at any time, so watch the page and label new ones.
  function labelTables(root) {
    var tables = (root || document).querySelectorAll('table');
    Array.prototype.forEach.call(tables, function (table) {
      var heads = table.querySelectorAll('thead th');
      if (!heads.length) return;
      var names = Array.prototype.map.call(heads, function (th) { return th.textContent.replace(/[↑↓▲▼]/g, '').trim(); });
      Array.prototype.forEach.call(table.querySelectorAll('tbody tr'), function (tr) {
        Array.prototype.forEach.call(tr.children, function (cell, i) {
          if (names[i] && !cell.hasAttribute('data-label')) cell.setAttribute('data-label', names[i]);
        });
      });
    });
  }
  var labelQueued = false;
  function queueLabels() {
    if (labelQueued) return;
    labelQueued = true;
    (window.requestAnimationFrame || setTimeout)(function () { labelQueued = false; labelTables(); });
  }
  if ('MutationObserver' in window) {
    var startLabels = function () {
      labelTables();
      new MutationObserver(queueLabels).observe(document.body, { childList: true, subtree: true });
    };
    if (document.body) startLabels(); else document.addEventListener('DOMContentLoaded', startLabels);
  }

  // Shows "Caps Lock is on" under a password field while it is on
  function capsLockHint(inputId) {
    var input = document.getElementById(inputId);
    if (!input) return;
    var hint = document.createElement('p');
    hint.className = 'hint caps-hint hidden';
    hint.id = inputId + '-caps';
    hint.setAttribute('role', 'status');
    hint.textContent = 'Caps Lock is on.';
    var wrap = input.closest('.password-wrap') || input;
    wrap.insertAdjacentElement('afterend', hint);
    var check = function (e) {
      if (!e.getModifierState) return;
      hint.classList.toggle('hidden', !e.getModifierState('CapsLock'));
    };
    input.addEventListener('keydown', check);
    input.addEventListener('keyup', check);
    input.addEventListener('blur', function () { hint.classList.add('hidden'); });
  }

  // Keeps a button disabled for a few seconds with a visible countdown,
  // so people don't send the same email or code many times in a row
  function cooldown(btn, seconds, label) {
    var left = seconds;
    btn.disabled = true;
    var tick = function () {
      if (left <= 0) { btn.disabled = false; btn.textContent = label; return; }
      btn.textContent = label + ' again in ' + left + ' s';
      left -= 1;
      setTimeout(tick, 1000);
    };
    tick();
  }

  // A code box that only keeps digits, including when a whole code is pasted
  function digitsOnly(input, length) {
    if (!input) return;
    // Let a pasted "123 456" in first; the digits are trimmed to length below
    input.removeAttribute('maxlength');
    input.addEventListener('input', function () {
      var clean = input.value.replace(/\D/g, '').slice(0, length || 6);
      if (clean !== input.value) input.value = clean;
    });
  }

  // Keeps an unfinished form in this browser tab, so a refresh or a wrong click
  // doesn't lose a long post. sessionStorage clears when the tab closes, which
  // suits shared office computers. Returns a function that clears the draft.
  function keepDraft(formId, fieldIds) {
    var form = document.getElementById(formId);
    if (!form) return function () {};
    var key = 'tc-draft-' + formId;
    var fields = fieldIds.map(function (id) { return document.getElementById(id); }).filter(Boolean);
    try {
      var saved = JSON.parse(sessionStorage.getItem(key) || 'null');
      if (saved) {
        fields.forEach(function (f) { if (saved[f.id] != null && !f.value) f.value = saved[f.id]; });
        notify('Your unfinished draft was restored.');
      }
    } catch (e) { /* storage blocked */ }
    var save = function () {
      var data = {}, any = false;
      fields.forEach(function (f) { data[f.id] = f.value; if (f.value.trim()) any = true; });
      try { if (any) sessionStorage.setItem(key, JSON.stringify(data)); else sessionStorage.removeItem(key); } catch (e) { /* ignore */ }
    };
    form.addEventListener('input', save);
    form.addEventListener('change', save);
    return function () { try { sessionStorage.removeItem(key); } catch (e) { /* ignore */ } };
  }

  // Ctrl+K (Cmd+K on Mac) opens a "Go to" box on signed-in pages: type a few
  // letters of a tab, section or page and press Enter. It only lists links and
  // tabs already on the page, so it can't reach anything the user couldn't click.
  function jumpTargets() {
    var nodes = document.querySelectorAll('.navbar-links a[href], .tab-bar .tab-btn, .subnav a[href]');
    var seen = {};
    return Array.prototype.filter.call(nodes, function (n) {
      var label = n.textContent.replace(/\(\d+\)/, '').replace(/\s+/g, ' ').trim();
      if (!label || /log ?out/i.test(label) || /logout/.test(n.getAttribute('href') || '') || seen[label.toLowerCase()]) return false;
      seen[label.toLowerCase()] = true;
      n._jumpLabel = label;
      return true;
    });
  }
  function openJump() {
    if (document.querySelector('.modal-backdrop:not(.hidden)')) return;
    var targets = jumpTargets();
    if (!targets.length) return;
    var wrap = document.createElement('div');
    wrap.className = 'modal-backdrop hidden jump';
    wrap.setAttribute('role', 'dialog');
    wrap.setAttribute('aria-modal', 'true');
    wrap.setAttribute('aria-label', 'Go to');
    wrap.innerHTML = '<div class="card modal-card jump-card">' +
      '<label class="sr-only" for="jump-input">Go to a section</label>' +
      '<input id="jump-input" type="search" role="combobox" aria-expanded="true" aria-controls="jump-list" aria-autocomplete="list" placeholder="Go to a section or page" autocomplete="off">' +
      '<ul id="jump-list" role="listbox" aria-label="Sections"></ul>' +
      '<p class="hint">Arrow keys to move, Enter to open, Esc to close.</p></div>';
    document.body.appendChild(wrap);
    var input = wrap.querySelector('#jump-input'), list = wrap.querySelector('#jump-list');
    var shown = [], active = 0;
    function close() { wrap.remove(); document.body.classList.remove('modal-open'); if (wrap._returnFocus && wrap._returnFocus.focus) wrap._returnFocus.focus(); }
    function draw() {
      var q = input.value.trim().toLowerCase();
      shown = targets.filter(function (t) { return t._jumpLabel.toLowerCase().indexOf(q) !== -1; });
      active = Math.min(active, Math.max(0, shown.length - 1));
      list.innerHTML = shown.length ? shown.map(function (t, i) {
        return '<li role="option" id="jump-opt-' + i + '" aria-selected="' + (i === active) + '" data-i="' + i + '">' + escapeHtml(t._jumpLabel) + '</li>';
      }).join('') : '<li class="jump-empty">Nothing matches</li>';
      if (shown.length) input.setAttribute('aria-activedescendant', 'jump-opt-' + active); else input.removeAttribute('aria-activedescendant');
    }
    function pick(i) {
      var t = shown[i];
      if (!t) return;
      close();
      t.click();
    }
    input.addEventListener('input', function () { active = 0; draw(); });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown') { e.preventDefault(); active = Math.min(shown.length - 1, active + 1); draw(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); active = Math.max(0, active - 1); draw(); }
      else if (e.key === 'Enter') { e.preventDefault(); pick(active); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    });
    list.addEventListener('click', function (e) { var li = e.target.closest('[data-i]'); if (li) pick(+li.dataset.i); });
    wrap.addEventListener('click', function (e) { if (e.target === wrap) close(); });
    draw();
    openModal(wrap, input);
  }
  document.addEventListener('keydown', function (e) {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k' && document.body.classList.contains('app')) {
      e.preventDefault();
      openJump();
    }
  });

  // One photo picker for every form: checks type and size in the browser
  // (the server checks again) and shows a preview before anything is uploaded.
  // Returns { reset } to clear it after a successful post.
  function photoPicker(inputId, boxId, altText) {
    var input = document.getElementById(inputId), box = document.getElementById(boxId);
    if (!input || !box) return { reset: function () {} };
    function clear() {
      var old = box.querySelector('img');
      if (old && old.src.indexOf('blob:') === 0) URL.revokeObjectURL(old.src);
      box.innerHTML = '';
      box.hidden = true;
    }
    input.addEventListener('change', function () {
      clear();
      var f = input.files[0];
      if (!f) return;
      if (f.size > 5 * 1024 * 1024 || !/^image\/(jpeg|png|webp)$/.test(f.type)) {
        notify('Pick a JPG, PNG or WebP of 5 MB or smaller.', 'error');
        input.value = '';
        return;
      }
      var img = document.createElement('img');
      img.className = 'photo-preview';
      img.alt = altText || 'Preview of the chosen photo';
      img.src = URL.createObjectURL(f);
      box.appendChild(img);
      box.hidden = false;
    });
    return { reset: function () { input.value = ''; clear(); } };
  }

  // One avatar everywhere: the photo when the server sent one (it only does when
  // the owner allowed it), otherwise initials. If the link has expired, fall back to initials.
  function avatarHtml(first, last, photoUrl, extraClass) {
    var cls = 'avatar' + (extraClass ? ' ' + extraClass : '');
    var ini = escapeHtml(initials(first, last));
    if (!photoUrl) return '<span class="' + cls + '" aria-hidden="true">' + ini + '</span>';
    return '<span class="' + cls + ' has-photo" aria-hidden="true" data-initials="' + ini + '">' +
      '<img src="' + escapeHtml(photoUrl) + '" alt="" loading="lazy" decoding="async" onerror="this.parentNode.textContent=this.parentNode.dataset.initials;this.parentNode.classList.remove(\'has-photo\')"></span>';
  }

  window.escapeHtml = escapeHtml;
  window.avatarHtml = avatarHtml;
  window.photoPicker = photoPicker;
  window.keepDraft = keepDraft;
  window.capsLockHint = capsLockHint;
  window.cooldown = cooldown;
  window.digitsOnly = digitsOnly;
  window.askText = askText;
  window.initials = initials;
  window.notify = notify;
  window.openModal = openModal;
  window.closeModalEl = closeModalEl;
  window.bindPasswordToggle = bindPasswordToggle;
})();