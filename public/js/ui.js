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
    el.className = 'flash ' + type;
    el.setAttribute('role', type === 'error' ? 'alert' : 'status');
    el.textContent = message;
    region.appendChild(el);
    setTimeout(function () { el.remove(); }, type === 'error' ? 6000 : 3500);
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
        '<div class="card" style="max-width:480px;">' +
          '<h2 class="section-title" id="ask-title"></h2>' +
          '<div class="form-group"><label for="ask-input" id="ask-label"></label><textarea id="ask-input" rows="3" maxlength="500"></textarea></div>' +
          '<div style="display:flex;gap:0.75rem;justify-content:flex-end;flex-wrap:wrap;">' +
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
      ok.onclick = function () { finish(input.value.trim()); };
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

  window.escapeHtml = escapeHtml;
  window.askText = askText;
  window.initials = initials;
  window.notify = notify;
  window.openModal = openModal;
  window.closeModalEl = closeModalEl;
  window.bindPasswordToggle = bindPasswordToggle;
})();