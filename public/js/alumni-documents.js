/* Alumni dashboard: Documents tab (request a document, pay with QR Ph, follow its status).
 * Loaded by ONE line at the bottom of alumni-dashboard.html, after alumni-extras.js:
 *   <script src="/js/alumni-documents.js"></script>
 * It adds its own tab and a "Request a document" shortcut on Home.
 */
(function () {
  'use strict';

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var esc = window.escapeHtml;
  var toast = window.notify;
  var tabBar = $('.tab-bar');
  var container = $('.container');
  if (!tabBar || !container || typeof window.switchTab !== 'function') return; // not the alumni dashboard

  async function api(path, opts) {
    var o = Object.assign({ headers: {} }, opts || {});
    if (o.body && typeof o.body !== 'string') {
      o.body = JSON.stringify(o.body);
      o.headers['Content-Type'] = 'application/json';
    }
    var res = await fetch(path, o);
    var ct = res.headers.get('content-type') || '';
    var data = ct.indexOf('json') !== -1 ? await res.json().catch(function () { return {}; }) : { error: await res.text() };
    if (!res.ok) {
      var err = new Error(data.error || 'Request failed.');
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  var skeleton = '<div class="tc-skeleton"></div><div class="tc-skeleton"></div>';
  function emptyState(title, text) { return '<div class="tc-empty"><strong>' + esc(title) + '</strong>' + esc(text) + '</div>'; }
  function money(n) { return '₱' + Number(n).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function date(d) { return d ? new Date(d).toLocaleDateString('en-PH', { dateStyle: 'medium', timeZone: 'Asia/Manila' }) : ''; }
  function dateTime(d) { return d ? new Date(d).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Manila' }) : ''; }
  function icon(name) { return '<svg class="icon" aria-hidden="true"><use href="/img/icons.svg#' + name + '"/></svg>'; }

  var STATUS_LABEL = {
    awaiting_payment: 'Awaiting payment', paid: 'Paid', processing: 'Being prepared',
    ready: 'Ready for pickup', released: 'Released', cancelled: 'Cancelled'
  };
  function statusChip(s) {
    var cls = s === 'awaiting_payment' ? 'wait' : s === 'cancelled' ? 'stop' : 'ok';
    return '<span class="tc-state ' + cls + '">' + esc(STATUS_LABEL[s] || s) + '</span>';
  }
  // Where the request is: paid, being prepared, ready, released
  function steps(status) {
    var order = ['awaiting_payment', 'paid', 'processing', 'ready', 'released'];
    var names = ['Pay', 'Paid', 'Being prepared', 'Ready for pickup', 'Released'];
    var at = order.indexOf(status);
    return '<ol class="form-steps" aria-label="Request progress">' + names.map(function (n, i) {
      var done = i < at || (i === at && status === 'released');
      return '<li' + (done ? ' class="done"' : '') + (i === at && !done ? ' aria-current="step"' : '') + '><span class="form-steps-num" aria-hidden="true">' + (i + 1) + '</span><span class="form-steps-name">' + n + '</span></li>';
    }).join('') + '</ol>';
  }

  // ---------- the tab ----------
  if (typeof TABS !== 'undefined' && TABS.indexOf('documents') === -1) TABS.push('documents');
  var btn = document.createElement('button');
  btn.className = 'tab-btn';
  btn.id = 'tabbtn-documents';
  btn.textContent = 'Documents';
  btn.setAttribute('role', 'tab');
  btn.setAttribute('aria-selected', 'false');
  btn.setAttribute('aria-controls', 'tab-documents');
  btn.tabIndex = -1;
  btn.setAttribute('onclick', "switchTab('documents')");
  tabBar.appendChild(btn);

  var panel = document.createElement('div');
  panel.className = 'tab-panel';
  panel.id = 'tab-documents';
  panel.setAttribute('role', 'tabpanel');
  panel.setAttribute('aria-labelledby', 'tabbtn-documents');
  panel.innerHTML = '<section class="card"><div id="xd-root">' + skeleton + '</div></section>';
  var panels = container.querySelectorAll('.tab-panel');
  var last = panels[panels.length - 1];
  last.parentNode.insertBefore(panel, last.nextSibling);

  // Shortcut on Home
  var quick = $('.quick-list');
  if (quick) {
    var li = document.createElement('li');
    li.innerHTML = '<button type="button" class="quick" onclick="switchTab(\'documents\')">' + icon('file-text') + '<span>Request a document</span>' + icon('chevron-right') + '</button>';
    quick.appendChild(li);
  }

  var previousSwitch = window.switchTab;
  window.switchTab = function (tab) {
    previousSwitch(tab);
    stopPolling();
    if (tab === 'documents') loadList();
  };

  var root = function () { return $('#xd-root'); };
  var catalog = null;

  // =====================================================================
  // LIST + NEW REQUEST FORM
  // =====================================================================
  async function loadList(openForm) {
    var el = root();
    el.innerHTML = skeleton;
    try {
      var results = await Promise.all([catalog ? Promise.resolve(catalog) : api('/alumni/documents/catalog'), api('/alumni/documents')]);
      catalog = results[0];
      var rows = results[1];
      if (!catalog.verified) {
        el.innerHTML = '<h2 class="section-title">' + icon('file-text') + 'Request documents</h2>' +
          emptyState('Available after verification', 'You can request your transcript and other records once Alumni Affairs approves your registration.');
        return;
      }
      el.innerHTML =
        '<h2 class="section-title">' + icon('file-text') + 'Request documents</h2>' +
        '<p class="small">Order your transcript, diploma copy or certificates and pay with any bank or e-wallet app through QR Ph. Pick up the document at the registrar once it is ready.</p>' +
        '<details class="tc-disclosure"' + (openForm || !rows.length ? ' open' : '') + '><summary class="button secondary btn-small">' + icon('plus') + 'New request</summary>' +
        '<form id="xd-form" novalidate>' +
          '<div class="form-group"><label for="xd-doc">Document <span class="require">*</span></label><select id="xd-doc" name="document_type" required>' +
            '<option value="">Select a document</option>' +
            catalog.documents.map(function (d) { return '<option value="' + esc(d.code) + '" data-fee="' + d.fee + '">' + esc(d.name) + ', ' + money(d.fee) + ' per copy</option>'; }).join('') +
          '</select></div>' +
          '<div class="grid-2">' +
            '<div class="form-group"><label for="xd-copies">Copies</label><input id="xd-copies" name="copies" type="number" min="1" max="' + catalog.max_copies + '" value="1" inputmode="numeric"></div>' +
            '<div class="form-group"><label for="xd-purpose">Purpose <span class="require">*</span></label><select id="xd-purpose" name="purpose" required><option value="">Select a purpose</option>' +
              catalog.purposes.map(function (p) { return '<option>' + esc(p) + '</option>'; }).join('') + '</select></div>' +
          '</div>' +
          '<p class="tc-total" aria-live="polite">Total <b id="xd-total">' + money(0) + '</b></p>' +
          '<div class="field-error" id="xd-error"></div>' +
          '<button class="button primary btn-small" type="submit">Continue to payment</button>' +
        '</form></details>' +
        '<div class="mt-4" id="xd-list">' + (rows.length ? rows.map(rowHtml).join('') :
          emptyState('No requests yet', 'Fill in the form above to request your first document.')) + '</div>';

      var form = $('#xd-form');
      var total = function () {
        var opt = form.document_type.selectedOptions[0];
        var fee = opt && opt.dataset.fee ? Number(opt.dataset.fee) : 0;
        var n = Math.min(catalog.max_copies, Math.max(1, parseInt(form.copies.value, 10) || 1));
        $('#xd-total').textContent = money(fee * n);
      };
      form.addEventListener('input', total);
      form.addEventListener('change', total);
      form.onsubmit = submitRequest;
      el.querySelectorAll('[data-open]').forEach(function (b) { b.onclick = function () { openRequest(b.dataset.open); }; });
    } catch (e) {
      el.innerHTML = emptyState('Could not load your requests', e.message);
    }
  }

  function rowHtml(r) {
    var action = r.status === 'awaiting_payment' ? 'Pay now' : 'View';
    return '<div class="tc-item"><div class="tc-item-main">' +
      '<div class="tc-item-title">' + esc(r.document_name) + (r.copies > 1 ? ' <span class="small">x' + r.copies + '</span>' : '') + '</div>' +
      '<div class="tc-item-meta"><span class="tc-num">' + esc(r.ref) + '</span>, requested ' + esc(date(r.created_at)) + ', ' + esc(money(r.amount)) + '</div></div>' +
      '<div class="tc-item-end">' + statusChip(r.status) +
      '<button type="button" class="button ' + (r.status === 'awaiting_payment' ? 'primary' : 'ghost') + ' btn-small" data-open="' + r.id + '">' + action + '</button></div></div>';
  }

  async function submitRequest(e) {
    e.preventDefault();
    var form = e.target;
    var err = $('#xd-error');
    err.classList.remove('visible');
    if (!form.document_type.value || !form.purpose.value) {
      err.textContent = 'Choose a document and a purpose.';
      err.classList.add('visible');
      (form.document_type.value ? form.purpose : form.document_type).focus();
      return;
    }
    var b = form.querySelector('button[type=submit]');
    b.disabled = true;
    b.textContent = 'Making your QR code...';
    try {
      var r = await api('/alumni/documents', { method: 'POST', body: {
        document_type: form.document_type.value, copies: form.copies.value, purpose: form.purpose.value
      } });
      openRequest(r.id);
    } catch (ex) {
      // 502 with an id: the request was saved but the QR code failed, so open it to retry there
      if (ex.data && ex.data.id) { toast(ex.message, 'error'); openRequest(ex.data.id); return; }
      err.textContent = ex.message;
      err.classList.add('visible');
      b.disabled = false;
      b.textContent = 'Continue to payment';
    }
  }

  // =====================================================================
  // ONE REQUEST: QR code while unpaid, progress after
  // =====================================================================
  var pollTimer = null;
  var pollFor = null;
  function stopPolling() { if (pollTimer) clearTimeout(pollTimer); pollTimer = null; pollFor = null; }

  async function openRequest(id) {
    stopPolling();
    var el = root();
    var d;
    try { d = await api('/alumni/documents/' + id); }
    catch (e) { toast(e.message, 'error'); loadList(); return; }
    var r = d.request, mode = d.mode;

    var html = '<button type="button" class="button ghost btn-small" id="xd-back">' + icon('arrow-left') + 'All requests</button>' +
      '<div class="tc-head mt-4"><h2 class="section-title">' + esc(r.document_name) + (r.copies > 1 ? ' x' + r.copies : '') + '</h2>' + statusChip(r.status) + '</div>' +
      (r.status !== 'cancelled' ? steps(r.status) : '');

    var facts = '<dl class="tc-dl">' +
      '<dt>Reference</dt><dd class="tc-num">' + esc(r.ref) + '</dd>' +
      '<dt>Purpose</dt><dd>' + esc(r.purpose) + '</dd>' +
      '<dt>Fee</dt><dd class="tc-num">' + esc(money(r.unit_fee)) + (r.copies > 1 ? ' x ' + r.copies : '') + '</dd>' +
      '<dt>Requested</dt><dd>' + esc(dateTime(r.created_at)) + '</dd>' +
      (r.paid_at ? '<dt>Paid</dt><dd>' + esc(dateTime(r.paid_at)) + (r.paid_via === 'manual' ? ' at the registrar' : ' through QR Ph') + '</dd>' : '') +
      '</dl>';

    if (r.status === 'awaiting_payment') {
      html += r.qr_string ? payBlock(r, mode, facts) :
        '<div class="tc-empty"><strong>No QR code right now</strong>The last QR code expired or could not be made. Make a new one to pay.' +
        '<br><button type="button" class="button primary btn-small" id="xd-newqr">Make a new QR code</button></div>' + facts;
      html += '<div class="tc-actions mt-4"><button type="button" class="button ghost btn-small" id="xd-cancel">' + icon('x') + 'Cancel request</button></div>';
    } else {
      html += facts + nextStepNote(r);
    }
    el.innerHTML = html;

    $('#xd-back').onclick = function () { stopPolling(); loadList(); };
    if (r.status !== 'awaiting_payment') return;

    if (r.qr_string) drawQr($('#xd-qr'), r.qr_string);
    bind('#xd-newqr', async function (b) {
      await api('/alumni/documents/' + r.id + '/qr', { method: 'POST' });
      openRequest(r.id);
    });
    bind('#xd-cancel', async function () {
      var reason = await window.askText({ title: 'Cancel ' + r.ref + '?', label: 'Reason (optional). You can make a new request any time.', placeholder: 'For example: ordered the wrong document', okLabel: 'Cancel request', danger: true });
      if (reason == null) return; // closed the box: keep the request
      await api('/alumni/documents/' + r.id + '/cancel', { method: 'POST', body: { reason: reason } });
      toast('Request cancelled.');
      loadList();
    });
    bind('#xd-check', async function () {
      var c = await check(r.id);
      if (c.status === 'awaiting_payment') toast(c.qr_expired ? 'That QR code expired. Make a new one.' : 'No payment yet. If you already paid, wait a few seconds.', c.qr_expired ? 'error' : 'success');
      if (c.qr_expired) openRequest(r.id);
    });
    bind('#xd-simulate', async function (b) {
      var s = await api('/alumni/documents/' + r.id + '/simulate', { method: 'POST' });
      if (s.status === 'paid') return paid(r.id);
      $('#xd-wait').textContent = 'Test payment sent. Waiting for Xendit to confirm it...';
      b.disabled = true;
    }, true);
    if (r.qr_string) poll(r.id, 0);
  }

  // Runs a button's action with the button disabled; shows any error as a toast
  function bind(sel, fn, keepDisabled) {
    var b = $(sel);
    if (!b) return;
    b.onclick = async function () {
      b.disabled = true;
      try { await fn(b); }
      catch (e) { toast(e.message, 'error'); b.disabled = false; return; }
      if (!keepDisabled && document.body.contains(b)) b.disabled = false;
    };
  }

  function payBlock(r, mode, facts) {
    var demo = mode === 'demo' || r.payment_provider === 'demo';
    return '<div class="tc-pay">' +
      '<figure class="tc-payqr"><div id="xd-qr" role="img" aria-label="QR Ph code for ' + esc(r.ref) + ', ' + esc(money(r.amount)) + '"></div>' +
        '<figcaption class="small">' + (demo ? 'Demo QR code. It cannot be paid with a real app.' : 'QR Ph. Scan with any bank or e-wallet app.') + '</figcaption></figure>' +
      '<div class="tc-pay-info">' +
        '<p class="tc-pay-amount"><span class="small tc-block">Amount to pay</span><b class="tc-num">' + esc(money(r.amount)) + '</b></p>' +
        '<ol class="tc-pay-how">' +
          '<li>Open GCash, Maya or your bank app.</li>' +
          '<li>Choose Scan QR or Pay QR, then scan this code.</li>' +
          '<li>Check that the amount is ' + esc(money(r.amount)) + ', then confirm.</li>' +
        '</ol>' +
        '<p class="tc-wait" id="xd-wait" aria-live="polite">' + icon('clock') + 'Waiting for your payment</p>' +
        '<div class="tc-actions"><button type="button" class="button secondary btn-small" id="xd-check">' + icon('refresh') + 'I paid, check now</button></div>' +
        facts +
      '</div></div>' +
      (mode !== 'live' ? '<div class="tc-testbox"><strong>' + (demo ? 'Demo mode' : 'Xendit test mode') + '</strong>' +
        '<p class="small">No real money moves. Use this button to act out a payment, the way a real scan would.</p>' +
        '<button type="button" class="button secondary btn-small" id="xd-simulate">Simulate payment of ' + esc(money(r.amount)) + '</button></div>' : '');
  }

  function nextStepNote(r) {
    var text = {
      paid: 'Payment received. The registrar will start preparing your document.',
      processing: 'The registrar is preparing your document. We will email you when it is ready.',
      ready: 'Your document is ready. Bring a valid ID and your reference number ' + r.ref + ' to the registrar\'s window.',
      released: 'You picked up this document. Thank you.',
      cancelled: 'This request was cancelled. You can make a new one any time.'
    }[r.status] || '';
    return (text ? '<p class="tc-note">' + icon(r.status === 'ready' ? 'check-circle' : 'info') + '<span>' + esc(text) + '</span></p>' : '') +
      (r.staff_note ? '<p class="small"><b>Note from the registrar:</b> ' + esc(r.staff_note) + '</p>' : '');
  }

  // Asks the server about the payment. With Xendit, the server also asks Xendit directly,
  // so this works even where Xendit's webhook can't reach the app (like on localhost).
  function check(id) { return api('/alumni/documents/' + id + '/check', { method: 'POST' }); }

  function poll(id, tries) {
    pollFor = id;
    pollTimer = setTimeout(async function () {
      if (pollFor !== id || !document.body.contains($('#xd-qr'))) return;
      try {
        var c = await check(id);
        if (pollFor !== id) return;
        if (c.status !== 'awaiting_payment') return paid(id);
        if (c.qr_expired) return openRequest(id);
      } catch (e) { /* network blip: keep waiting */ }
      // every 4 s for the first 5 minutes, then every 15 s
      if (pollFor === id) poll(id, tries + 1);
    }, tries < 75 ? 4000 : 15000);
  }

  function paid(id) {
    stopPolling();
    toast('Payment received. Thank you!');
    openRequest(id);
  }

  // qrcodejs from cdnjs, the same library the gate QR codes use
  function drawQr(box, text) {
    if (!box) return;
    var go = function () {
      box.innerHTML = '';
      new window.QRCode(box, { text: text, width: 220, height: 220, correctLevel: window.QRCode.CorrectLevel.M });
    };
    if (window.QRCode) return go();
    var sc = document.createElement('script');
    sc.src = 'https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js';
    sc.onload = go;
    sc.onerror = function () { box.innerHTML = '<p class="small">The QR code could not load. Check your connection and refresh.</p>'; };
    document.head.appendChild(sc);
  }

  // The page already tried to open the tab named in the URL before this tab existed
  if (location.hash.slice(1) === 'documents') window.switchTab('documents');
})();
