/* Staff dashboard extras: gate alerts, support tickets, graduate records (+ CSV import),
 * claim review queue, audit log, and targeted announcements.
 * Loaded by ONE line at the bottom of staff-dashboard.html (after the main script):
 *   <script src="/js/staff-extras.js"></script>
 */
(function () {
  'use strict';

  var main = document.getElementById('main');
  var subnav = document.querySelector('.subnav');
  var annForm = document.getElementById('announcementForm');
  if (!main || !subnav) return; // not the staff dashboard

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var esc = window.escapeHtml;
  var toast = window.notify;

  async function api(path, opts) {
    var o = Object.assign({ headers: {} }, opts || {});
    if (o.body && typeof o.body !== 'string' && !(o.body instanceof FormData)) {
      o.body = JSON.stringify(o.body);
      o.headers['Content-Type'] = 'application/json';
    }
    var res = await fetch(path, o);
    var ct = res.headers.get('content-type') || '';
    var data = ct.indexOf('json') !== -1 ? await res.json().catch(function () { return {}; }) : { error: await res.text() };
    if (!res.ok) {
      var err = new Error(data.message || data.error || 'Request failed.');
      err.status = res.status;
      throw err;
    }
    return data;
  }
  var fmt = function (d) { return d ? new Date(d).toLocaleString() : ''; };
  var fullName = function (p) {
    return p ? [p.first_name, p.middle_name, p.last_name].filter(Boolean).join(' ') : 'Unknown';
  };

  // ---------- styles: one shared stylesheet, no inline CSS ----------
  if (!document.querySelector('link[href="/css/features.css"]')) {
    var link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = '/css/features.css';
    document.head.appendChild(link);
  }
  var skeleton = '<div class="tc-skeleton"></div><div class="tc-skeleton"></div><div class="tc-skeleton"></div>';
  var initials = window.initials || function (a, b) { return ((a || '').charAt(0) + (b || '').charAt(0)).toUpperCase() || '?'; };
  function ago(d) {
    var sec = Math.max(0, Math.round((Date.now() - new Date(d).getTime()) / 1000));
    if (sec < 60) return 'just now';
    if (sec < 3600) return Math.floor(sec / 60) + ' min ago';
    if (sec < 86400) return Math.floor(sec / 3600) + ' h ago';
    return new Date(d).toLocaleString();
  }
  function emptyState(title, text) { return '<div class="tc-empty"><strong>' + esc(title) + '</strong>' + esc(text) + '</div>'; }

  // ---------- new sections ----------
  var sections = [
    ['sec-gate', 'Gate alerts', '<span id="xs-gateCount"></span>'],
    ['sec-tickets', 'Support tickets', ''],
    ['sec-graduates', 'Graduate records', ''],
    ['sec-claims', 'Claim requests', '<span id="xs-claimCount"></span>'],
    ['sec-audit', 'Audit log', '']
  ];
  sections.forEach(function (s) {
    var a = document.createElement('a');
    a.href = '#' + s[0];
    a.innerHTML = s[1] + s[2];
    if (s[0] === 'sec-gate') subnav.insertBefore(a, subnav.firstChild); // gate alerts sit above the queue on the page
    else subnav.appendChild(a);
  });

  var html = {};
  html.gate =
    '<section class="card" id="sec-gate" aria-labelledby="gateTitle">' +
    '<div class="tc-head"><h2 class="section-title" id="gateTitle">Gate alerts</h2><span class="tc-live" id="xs-live">Live</span></div>' +
    '<p class="small">Alumni who logged in from a gate QR code. Match the code with the one on the guard screen.</p>' +
    '<div class="tc-actions mb-4">' +
    '<button class="button primary btn-small" id="xs-ackAll" type="button">Mark all as seen</button>' +
    '<button class="button ghost btn-small" id="xs-desktop" type="button">Turn on desktop alerts</button>' +
    '<label class="tc-check small"><input type="checkbox" id="xs-sound" checked> Play a sound</label>' +
    '<button class="button ghost btn-small" id="xs-testSound" type="button">Test sound</button></div>' +
    '<details class="tc-disclosure mb-4"><summary class="button ghost btn-small">Gate QR codes</summary><div>' +
    '<p class="hint">Print these and post them at the gates. Alumni scan one with their phone and log in. Each login shows up here.</p>' +
    '<div class="tc-actions" id="xs-qrs"></div>' +
    '<button class="button secondary btn-small" id="xs-qrPrint" type="button">Print QR codes</button></div></details>' +
    '<ul class="decade-rail mb-4" id="xs-gateChips" aria-label="Filter by gate"></ul><div id="xs-alerts" aria-live="polite">' + skeleton + '</div></section>';

  html.tickets =
    '<section class="card" id="sec-tickets" aria-labelledby="tkTitle"><h2 class="section-title" id="tkTitle">Support tickets</h2>' +
    '<div class="filter-row"><select id="xs-tkStatus" aria-label="Filter by status"><option value="">All</option><option value="open">Open</option><option value="in_progress">In progress</option><option value="resolved">Resolved</option><option value="closed">Closed</option></select>' +
    '<button class="button primary btn-small" type="button" id="xs-tkRefresh">Refresh</button></div>' +
    '<div id="xs-tickets">' + skeleton + '</div></section>';

  html.graduates =
    '<section class="card" id="sec-graduates" aria-labelledby="grTitle"><h2 class="section-title" id="grTitle">Graduate records</h2>' +
    '<p class="small">Add graduates from registrar files who never registered. Their records stay private until the graduate claims them.</p>' +
    '<div class="tc-actions mb-4"><details class="tc-disclosure"><summary class="button secondary btn-small">Add one record</summary>' +
    '<form id="xs-grForm">' +
    '<div class="grid-2"><div class="form-group"><label for="xg-sid">Student ID number *</label><input id="xg-sid" name="student_id" required></div>' +
    '<div class="form-group"><label for="xg-batch">Batch year *</label><input id="xg-batch" name="batch_year" type="number" required></div></div>' +
    '<div class="grid-2"><div class="form-group"><label for="xg-first">First name *</label><input id="xg-first" name="first_name" required></div>' +
    '<div class="form-group"><label for="xg-middle">Middle name</label><input id="xg-middle" name="middle_name"></div></div>' +
    '<div class="grid-2"><div class="form-group"><label for="xg-last">Last name during or before graduation *</label><input id="xg-last" name="last_name" required></div>' +
    '<div class="form-group"><label for="xg-bday">Birthdate *</label><input id="xg-bday" name="birthdate" type="date" required></div></div>' +
    '<div class="grid-2"><div class="form-group"><label for="xg-college">College</label><select id="xg-college" name="college">' + optionsHtml(COLLEGES, '', 'Select college') + '</select></div>' +
'<div class="form-group"><label for="xg-program">Program *</label><select id="xg-program" name="program" required>' + optionsHtml(PROGRAMS, '', 'Select program') + '</select></div></div>' +
    '<div class="grid-2"><div class="form-group"><label for="xg-email">Contact email on file</label><input id="xg-email" name="email" type="email"></div>' +
    '<div class="form-group"><label for="xg-contact">Contact number on file</label><input id="xg-contact" name="contact_number"></div></div>' +
    '<button class="button primary btn-small" type="submit">Create record</button></form></details>' +
    '<details class="tc-disclosure"><summary class="button secondary btn-small">Import from CSV</summary>' +
    '<form id="xs-csvForm"><p class="small">Max 5000 rows. <a href="/staff/graduates/import-template">Download the template</a>. Rows with problems are skipped and listed so you can fix them.</p>' +
    '<div class="filter-row"><input type="file" id="xs-csvFile" accept=".csv,text/csv" required aria-label="CSV file">' +
    '<button class="button primary btn-small" type="submit">Import</button></div><div id="xs-csvPreview" aria-live="polite"></div><div id="xs-csvResult" class="small tc-import-result" aria-live="polite"></div></form></details></div>' +
    '<div class="filter-row"><input type="search" id="xs-grQ" class="search-input" placeholder="Search name or ID" aria-label="Search graduate records">' +
    '<select id="xs-grStatus" aria-label="Filter by state"><option value="">All states</option><option value="unclaimed">Unclaimed</option><option value="claim_pending">Claim pending</option><option value="active">Active</option><option value="locked">Locked</option><option value="deceased">Deceased</option><option value="merged">Merged</option></select>' +
    '<button class="button primary btn-small" type="button" id="xs-grSearch">Search</button></div>' +
    '<div id="xs-graduates">' + skeleton + '</div>' +
    '<div class="tc-pager"><button class="button ghost btn-small" id="xs-grPrev" type="button">Previous</button><span class="small" id="xs-grPage"></span><button class="button ghost btn-small" id="xs-grNext" type="button">Next</button></div></section>';

  html.claims =
    '<section class="card" id="sec-claims" aria-labelledby="clTitle"><h2 class="section-title" id="clTitle">Claim requests</h2>' +
    '<p class="small">Alumni who could not be verified automatically. ID photos open through a link that expires after 2 minutes, and they are deleted once you decide.</p>' +
    '<div class="filter-row"><button class="button primary btn-small" type="button" id="xs-clRefresh">Refresh</button></div>' +
    '<div id="xs-claims">' + skeleton + '</div></section>';

  html.audit =
    '<section class="card" id="sec-audit" aria-labelledby="auTitle"><h2 class="section-title" id="auTitle">Audit log</h2>' +
    '<p class="small">Who did what to alumni records, claims and tickets.</p>' +
    '<div class="filter-row"><button class="button primary btn-small" type="button" id="xs-auLoad">Load latest entries</button>' +
    '<label class="sr-only" for="xs-auFilter">Filter the audit log</label><input type="search" id="xs-auFilter" placeholder="Filter by action, record or staff email" hidden></div>' +
    '<div id="xs-audit"></div></section>';

  // Gate alerts go first (urgent); the rest go after the existing sections.
  var tmp = document.createElement('div');
  tmp.innerHTML = html.gate;
  main.insertBefore(tmp.firstChild, document.getElementById('sec-queue'));
  tmp.innerHTML = html.tickets + html.graduates + html.claims + html.audit;
  while (tmp.firstChild) main.appendChild(tmp.firstChild);

  // shared modal
  var xm = document.createElement('div');
  xm.id = 'xs-modal';
  xm.className = 'modal-backdrop hidden';
  xm.setAttribute('role', 'dialog');
  xm.setAttribute('aria-modal', 'true');
  xm.setAttribute('aria-labelledby', 'xs-modalTitle');
  xm.innerHTML = '<div class="card tc-modal"><button type="button" class="modal-close" aria-label="Close" id="xs-modalClose">&times;</button>' +
    '<h2 class="section-title" id="xs-modalTitle"></h2><div id="xs-modalBody"></div></div>';
  document.body.appendChild(xm);
  xm.addEventListener('click', function (e) { if (e.target === xm) window.closeModalEl(xm); });
  $('#xs-modalClose').onclick = function () { window.closeModalEl(xm); };
  function showModal(title, bodyHtml) {
    $('#xs-modalTitle').textContent = title;
    $('#xs-modalBody').innerHTML = bodyHtml;
    window.openModal(xm);
    return $('#xs-modalBody');
  }

  // =====================================================================
  // GATE ALERTS
  // =====================================================================
  var lastAlertId = 0;
  var alertsShown = [];
  var firstGateLoad = true;

  function beep() {
    if (!$('#xs-sound').checked) return;
    try {
      var Ctx = window.AudioContext || window.webkitAudioContext;
      var ctx = new Ctx(), o = ctx.createOscillator(), g = ctx.createGain();
      o.frequency.value = 880; g.gain.value = 0.08;
      o.connect(g); g.connect(ctx.destination);
      o.start(); o.stop(ctx.currentTime + 0.18);
      setTimeout(function () { ctx.close(); }, 400);
    } catch (e) { /* sound is optional */ }
  }

  var freshIds = [];
  var lastUnack = 0;

  function alertRow(a) {
    var p = a.alumni_profiles || {};
    var meta = [p.program, p.batch_year ? 'Batch ' + p.batch_year : '', p.college].filter(Boolean).join(', ');
    return '<div class="tc-alert' + (a.acknowledged ? '' : ' new') + (freshIds.indexOf(a.id) !== -1 ? ' fresh' : '') + '">' +
      '<span class="avatar" aria-hidden="true">' + esc(initials(p.first_name, p.last_name)) + '</span>' +
      '<div class="tc-alert-body"><div class="tc-alert-name">' + esc(fullName(p)) + ' <span class="small">arrived at ' + esc(a.gate || 'the gate') + '</span></div>' +
      '<div class="small">' + esc(meta) + '</div></div>' +
      (a.code ? '<span class="tc-state wait" title="Code shown on the alumna screen">' + esc(a.code) + '</span>' : '') +
      '<time class="tc-alert-time" datetime="' + esc(a.scanned_at) + '" title="' + esc(fmt(a.scanned_at)) + '">' + esc(ago(a.scanned_at)) + '</time>' +
      (a.acknowledged ? '<span class="tc-state ok">Seen</span>' : '<button class="button ghost btn-small" type="button" data-ack="' + a.id + '">Mark as seen</button>') + '</div>';
  }

  // Filter by gate, so a guard post can watch only its own gate
  var gateFilter = '';
  function renderGateChips() {
    var box = $('#xs-gateChips');
    var gates = alertsShown.map(function (a) { return a.gate || 'Gate'; }).filter(function (g, i, all) { return all.indexOf(g) === i; });
    if (gates.length < 2) { box.innerHTML = ''; gateFilter = ''; return; }
    box.innerHTML = [''].concat(gates).map(function (g) {
      var n = g ? alertsShown.filter(function (a) { return (a.gate || 'Gate') === g; }).length : alertsShown.length;
      return '<li><button type="button" class="decade-chip" data-gate="' + esc(g) + '" aria-pressed="' + (gateFilter === g) + '">' + esc(g || 'All gates') + '<span class="count">' + n + '</span></button></li>';
    }).join('');
  }
  function renderAlerts(unack) {
    lastUnack = unack;
    var el = $('#xs-alerts');
    renderGateChips();
    var list = gateFilter ? alertsShown.filter(function (a) { return (a.gate || 'Gate') === gateFilter; }) : alertsShown;
    el.innerHTML = list.length ? list.map(alertRow).join('') :
      emptyState('No gate logins yet', 'An alert appears here when an alumna logs in from a gate QR code.');
    el.querySelectorAll('[data-ack]').forEach(function (b) {
      b.onclick = async function () {
        try { await api('/gate/alerts/' + b.dataset.ack + '/ack', { method: 'POST' }); pollGate(true); }
        catch (e) { toast(e.message, 'error'); }
      };
    });
    $('#xs-gateCount').innerHTML = unack > 0 ? '<span class="tc-count" aria-label="' + unack + ' unseen">' + unack + '</span>' : '';
    document.title = (unack > 0 ? '(' + unack + ') ' : '') + document.title.replace(/^\(\d+\) /, '');
  }
  setInterval(function () { if (alertsShown.length) renderAlerts(lastUnack); }, 30000); // keep "x min ago" current

  async function pollGate(full) {
    try {
      var d = await api('/gate/alerts' + (full || firstGateLoad ? '' : '?since=' + lastAlertId));
      var fresh = d.alerts || [];
      if (full || firstGateLoad) {
        alertsShown = fresh;
      } else if (fresh.length) {
        alertsShown = fresh.concat(alertsShown).slice(0, 50);
      }
      var maxId = alertsShown.reduce(function (m, a) { return Math.max(m, a.id); }, 0);
      var gotNew = !firstGateLoad && !full && fresh.length > 0;
      lastAlertId = Math.max(lastAlertId, maxId);
      firstGateLoad = false;
      freshIds = gotNew ? fresh.map(function (a) { return a.id; }) : [];
      var live = $('#xs-live'); live.className = 'tc-live'; live.textContent = 'Live';
      renderAlerts(d.unacknowledged);
      if (gotNew) {
        beep();
        var f = fresh[0], p = f.alumni_profiles || {};
        toast(fullName(p) + ' just entered via ' + (f.gate || 'the gate') + '.');
        if (window.Notification && Notification.permission === 'granted') {
          try { new Notification('Alumni at the gate', { body: fullName(p) + ' (' + (p.program || '') + ')' }); } catch (e) { /* ignore */ }
        }
      }
    } catch (e) {
      var lv = $('#xs-live'); lv.className = 'tc-live off'; lv.textContent = 'Reconnecting';
      if (firstGateLoad) $('#xs-alerts').innerHTML = emptyState('Could not load gate alerts', e.message);
    }
  }

  $('#xs-gateChips').onclick = function (e) {
    var b = e.target.closest('[data-gate]');
    if (b) { gateFilter = b.dataset.gate; renderAlerts(lastUnack); }
  };
  // Remember the sound choice on this computer
  try { if (localStorage.getItem('tc-gate-sound') === 'off') $('#xs-sound').checked = false; } catch (e) { /* ignore */ }
  $('#xs-sound').onchange = function () { try { localStorage.setItem('tc-gate-sound', this.checked ? 'on' : 'off'); } catch (e) { /* ignore */ } };
  $('#xs-testSound').onclick = function () { beep(); toast('Testing gate alert sound.'); };

  $('#xs-ackAll').onclick = async function () {
    try { await api('/gate/alerts/ack-all', { method: 'POST' }); pollGate(true); }
    catch (e) { toast(e.message, 'error'); }
  };
  $('#xs-desktop').onclick = function () {
    if (!window.Notification) return toast('This browser does not support desktop alerts.', 'error');
    Notification.requestPermission().then(function (r) { toast(r === 'granted' ? 'Desktop alerts on.' : 'Desktop alerts were not allowed.', r === 'granted' ? 'success' : 'error'); });
  };
  // Gate QR codes: each opens the alumni-only gate login page for that gate.
  var GATES = ['Main Gate', 'Side Gate'];
  function drawGateQrs() {
    var wrap = $('#xs-qrs');
    wrap.innerHTML = GATES.map(function (g, i) {
      return '<figure class="tc-qrfig"><div id="xs-qr' + i + '" role="img" aria-label="QR code for ' + esc(g) + '"></div><figcaption class="small"><b>' + esc(g) + '</b><br>Scan to log in</figcaption></figure>';
    }).join('');
    var go = function () {
      GATES.forEach(function (g, i) {
        var box = $('#xs-qr' + i);
        if (box && window.QRCode) new window.QRCode(box, { text: location.origin + '/gate?g=' + encodeURIComponent(g), width: 150, height: 150 });
      });
    };
    if (window.QRCode) return go();
    var sc = document.createElement('script');
    sc.src = 'https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js';
    sc.onload = go;
    sc.onerror = function () { wrap.textContent = 'The QR library could not load. Check the internet connection.'; };
    document.head.appendChild(sc);
  }
  var qrDrawn = false;
  document.querySelector('#sec-gate details').addEventListener('toggle', function () { if (this.open && !qrDrawn) { qrDrawn = true; drawGateQrs(); } });
  $('#xs-qrPrint').onclick = function () {
    if (!qrDrawn) { qrDrawn = true; drawGateQrs(); }
    setTimeout(function () {
      var w = window.open('', '_blank');
      if (!w) return toast('Allow pop-ups to print.', 'error');
      w.document.write('<title>Gate QR codes</title><body style="font-family:sans-serif;text-align:center">' + $('#xs-qrs').innerHTML.replace(/<canvas[^>]*>/g, function (m) { return m; }) + '</body>');
      var imgs = $('#xs-qrs').querySelectorAll('canvas'), outs = w.document.querySelectorAll('canvas');
      imgs.forEach(function (c, i) { if (outs[i]) outs[i].getContext('2d').drawImage(c, 0, 0); });
      w.document.close(); w.focus(); w.print();
    }, 400);
  };
  pollGate(true);
  setInterval(function () { pollGate(false); }, 5000);

  // =====================================================================
  // SUPPORT TICKETS
  // =====================================================================
  var TK_LABEL = { open: 'Open', in_progress: 'In progress', resolved: 'Resolved', closed: 'Closed' };
  var tkBadge = function (s) { return '<span class="tc-state ' + (s === 'resolved' || s === 'closed' ? 'ok' : 'wait') + '">' + esc(TK_LABEL[s] || s) + '</span>'; };

  async function loadTickets() {
    var el = $('#xs-tickets');
    try {
      var st = $('#xs-tkStatus').value;
      var rows = await api('/staff/support' + (st ? '?status=' + encodeURIComponent(st) : ''));
      if (!rows.length) { el.innerHTML = emptyState('No tickets', 'When an alumna asks for help, her ticket shows up here.'); return; }
      el.innerHTML = rows.map(function (t) {
        var p = t.alumni_profiles || {};
        return '<div class="tc-item"><div class="tc-lead"><span class="avatar" aria-hidden="true">' + esc(initials(p.first_name, p.last_name)) + '</span>' +
          '<div class="tc-item-main"><div class="tc-item-title">' + esc(t.subject) + '</div>' +
          '<div class="tc-item-meta">' + esc(fullName(p)) + ', ' + esc((t.category || '').replace(/_/g, ' ')) + ', updated ' + esc(ago(t.updated_at)) + '</div></div></div>' +
          '<div class="tc-item-end">' + tkBadge(t.status) + '<button class="button secondary btn-small" type="button" data-tk="' + t.id + '">Open</button></div></div>';
      }).join('');
      el.querySelectorAll('[data-tk]').forEach(function (b) { b.onclick = function () { openTicket(b.dataset.tk); }; });
    } catch (e) { el.innerHTML = emptyState('Could not load this list', e.message); }
  }

  async function openTicket(id) {
    try {
      var d = await api('/staff/support/' + id);
      var t = d.ticket, p = t.alumni_profiles || {};
      var body = showModal(t.subject, '');
      body.innerHTML =
        '<p class="small">' + esc([fullName(p), p.student_id ? 'ID ' + p.student_id : '', p.program, p.batch_year ? 'Batch ' + p.batch_year : ''].filter(Boolean).join(', ')) + ' ' + tkBadge(t.status) + '</p>' +
        '<div class="tc-thread">' + d.messages.map(function (m) {
          var staff = m.sender_role === 'staff';
          return '<div class="tc-bubble ' + (staff ? 'me' : 'them') + '"><span class="who">' + (staff ? 'Alumni Affairs' : esc(p.first_name || 'Alumna')) + '</span>' + esc(m.body) + '<time datetime="' + esc(m.created_at) + '">' + esc(fmt(m.created_at)) + '</time></div>';
        }).join('') + '</div>' +
        '<form id="xs-tkReply"><div class="form-group"><label for="xs-tkBody">Reply</label><textarea id="xs-tkBody" rows="3" maxlength="4000" required></textarea></div>' +
        '<div class="grid-2"><div class="form-group"><label for="xs-tkNew">Set status</label><select id="xs-tkNew"><option value="in_progress">In progress</option><option value="resolved">Resolved</option><option value="closed">Closed</option><option value="open">Open</option></select></div></div>' +
        '<button class="button primary btn-small" type="submit">Send reply and email the alumna</button></form>';
      $('#xs-tkReply').onsubmit = async function (e) {
        e.preventDefault();
        var btn = e.target.querySelector('button'); btn.disabled = true;
        try {
          await api('/staff/support/' + id + '/reply', { method: 'POST', body: { body: $('#xs-tkBody').value, status: $('#xs-tkNew').value } });
          toast('Reply sent.'); openTicket(id); loadTickets();
        } catch (err) { toast(err.message, 'error'); btn.disabled = false; }
      };
    } catch (e) { toast(e.message, 'error'); }
  }
  $('#xs-tkStatus').onchange = loadTickets;
  $('#xs-tkRefresh').onclick = loadTickets;
  loadTickets();

  // =====================================================================
  // GRADUATE RECORDS
  // =====================================================================
  var grPage = 0, grTotal = 0, grSize = 25;
  var STATE_LABEL = { unclaimed: 'Unclaimed', claim_pending: 'Claim pending', active: 'Active', rejected: 'Rejected', locked: 'Locked', deceased: 'Deceased', merged: 'Merged' };

  async function loadGraduates() {
    var el = $('#xs-graduates');
    var qs = new URLSearchParams({ page: grPage });
    if ($('#xs-grQ').value.trim()) qs.set('q', $('#xs-grQ').value.trim());
    if ($('#xs-grStatus').value) qs.set('status', $('#xs-grStatus').value);
    try {
      var d = await api('/staff/graduates?' + qs.toString());
      grTotal = d.total; grSize = d.page_size || grSize;
      $('#xs-grPage').textContent = grTotal + (grTotal === 1 ? ' record' : ' records') + ', page ' + (grPage + 1) + ' of ' + Math.max(1, Math.ceil(grTotal / grSize));
      $('#xs-grPrev').disabled = grPage <= 0;
      $('#xs-grNext').disabled = (grPage + 1) * grSize >= grTotal;
      if (!d.records.length) { el.innerHTML = emptyState('No records match', 'Change the search or state filter, or add a graduate or import a CSV.'); return; }
      var chip = function (st) {
        var cls = st === 'active' ? 'ok' : (st === 'unclaimed' || st === 'claim_pending') ? 'wait' : (st === 'locked' || st === 'rejected') ? 'stop' : '';
        return '<span class="tc-state ' + cls + '">' + esc(STATE_LABEL[st] || st) + '</span>';
      };
      el.innerHTML = '<table><caption class="sr-only">Graduate records</caption><thead><tr>' +
        '<th scope="col">Name</th><th scope="col">Student ID</th><th scope="col">Program</th><th scope="col">Batch</th><th scope="col">State</th><th scope="col">Action</th></tr></thead><tbody>' +
        d.records.map(function (r) {
          var canRevoke = r.claim_status === 'active';
          var nm = fullName(r);
          return '<tr><td>' + esc(nm) + '</td><td class="tc-num">' + esc(r.student_id) + '</td><td>' + esc(r.program || '') + '</td><td class="tc-num">' + esc(r.batch_year || '') + '</td><td>' + chip(r.claim_status) + '</td>' +
            '<td><div class="tc-actions"><select data-state="' + r.id + '" aria-label="Change state of ' + esc(nm) + '">' +
            ['unclaimed', 'active', 'locked', 'deceased', 'merged'].map(function (st) { return '<option value="' + st + '"' + (st === r.claim_status ? ' selected' : '') + '>' + STATE_LABEL[st] + '</option>'; }).join('') +
            (['claim_pending', 'rejected'].indexOf(r.claim_status) !== -1 ? '<option selected disabled>' + esc(STATE_LABEL[r.claim_status]) + '</option>' : '') +
            '</select>' +
            (canRevoke ? '<button class="button danger btn-small" type="button" data-revoke="' + r.id + '">Revoke claim</button>' : '') + '</div></td></tr>';
        }).join('') + '</tbody></table>';
      el.querySelectorAll('[data-state]').forEach(function (s) {
        s.onchange = async function () {
          var note = prompt('Short note for the audit log (optional):') || '';
          try { await api('/staff/graduates/' + s.dataset.state + '/state', { method: 'POST', body: { state: s.value, note: note } }); toast('State updated.'); loadGraduates(); }
          catch (e) { toast(e.message, 'error'); loadGraduates(); }
        };
      });
      el.querySelectorAll('[data-revoke]').forEach(function (b) {
        b.onclick = async function () {
          if (!confirm('Revoke this claim? The account is disabled and the record becomes unclaimed again.')) return;
          try { var r = await api('/staff/graduates/' + b.dataset.revoke + '/revoke', { method: 'POST', body: { reason: prompt('Reason for revoking (required, saved in the audit log):') || '' } }); toast(r.message || 'Claim revoked.'); loadGraduates(); }
          catch (e) { toast(e.message, 'error'); }
        };
      });
    } catch (e) { el.innerHTML = emptyState('Could not load this list', e.message); }
  }
  $('#xs-grSearch').onclick = function () { grPage = 0; loadGraduates(); };
  $('#xs-grStatus').onchange = function () { grPage = 0; loadGraduates(); };
  $('#xs-grQ').addEventListener('keydown', function (e) { if (e.key === 'Enter') { grPage = 0; loadGraduates(); } });
  $('#xs-grPrev').onclick = function () { if (grPage > 0) { grPage--; loadGraduates(); } };
  $('#xs-grNext').onclick = function () { grPage++; loadGraduates(); };

  $('#xs-grForm').onsubmit = async function (e) {
    e.preventDefault();
    var btn = e.target.querySelector('button[type=submit]'); btn.disabled = true;
    try {
      await api('/staff/graduates', { method: 'POST', body: Object.fromEntries(new FormData(e.target).entries()) });
      toast('Record created. It stays private until the alumna claims it.');
      e.target.reset(); loadGraduates();
    } catch (err) { toast(err.message, 'error'); }
    btn.disabled = false;
  };

  // Preview the first rows in the browser before anything is uploaded, so a wrong
  // file or a shifted column is caught early. The file is read locally only.
  function parseCsvLine(line) {
    var out = [], cur = '', q = false;
    for (var i = 0; i < line.length; i++) {
      var ch = line[i];
      if (q) { if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
      else if (ch === '"') q = true; else if (ch === ',') { out.push(cur); cur = ''; } else cur += ch;
    }
    out.push(cur);
    return out;
  }
  var csvRows = 0;
  $('#xs-csvFile').onchange = function () {
    var file = this.files[0], box = $('#xs-csvPreview');
    box.innerHTML = ''; csvRows = 0;
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) { box.innerHTML = '<p class="hint caps-hint">This file is over 5 MB. Split it into smaller files.</p>'; return; }
    var reader = new FileReader();
    reader.onload = function () {
      var lines = String(reader.result).replace(/^\uFEFF/, '').split(/\r?\n/).filter(function (l) { return l.trim(); });
      if (!lines.length) { box.innerHTML = '<p class="hint">The file is empty.</p>'; return; }
      var head = parseCsvLine(lines[0]);
      csvRows = lines.length - 1;
      var sample = lines.slice(1, 6).map(parseCsvLine);
      box.innerHTML = '<p class="small"><strong>' + csvRows + ' rows</strong> found in ' + esc(file.name) + '. First ' + sample.length + ' shown. Check that each value sits under the right column.</p>' +
        '<div class="table-wrap"><table class="csv-preview"><thead><tr>' + head.map(function (h) { return '<th scope="col">' + esc(h) + '</th>'; }).join('') + '</tr></thead><tbody>' +
        sample.map(function (row) { return '<tr>' + head.map(function (_, i) { return '<td>' + esc(row[i] || '') + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></div>';
    };
    reader.readAsText(file);
  };

  $('#xs-csvForm').onsubmit = async function (e) {
    e.preventDefault();
    var file = $('#xs-csvFile').files[0];
    if (!file) return;
    var out = $('#xs-csvResult'), btn = e.target.querySelector('button[type=submit]');
    if (csvRows && !confirm('Import ' + csvRows + ' rows into graduate records?')) return;
    var fd = new FormData(); fd.append('file', file);
    btn.disabled = true; out.textContent = 'Importing...';
    try {
      var r = await api('/staff/graduates/import', { method: 'POST', body: fd });
      out.innerHTML = '<strong>' + r.imported + ' imported</strong>, ' + r.rejected + ' skipped out of ' + r.total + ' rows.' +
        (r.rejected_rows && r.rejected_rows.length ? '<ul>' + r.rejected_rows.map(function (x) { return '<li>Line ' + esc(x.line) + (x.student_id ? ' (' + esc(x.student_id) + ')' : '') + ': ' + esc(x.reason) + '</li>'; }).join('') + '</ul>' : '');
      toast('Import finished.'); loadGraduates();
    } catch (err) { out.textContent = ''; toast(err.message, 'error'); }
    btn.disabled = false;
  };
  loadGraduates();

  // =====================================================================
  // CLAIM REQUESTS
  // =====================================================================
  async function loadClaims() {
    var el = $('#xs-claims');
    try {
      var rows = await api('/staff/graduates/claims');
      $('#xs-claimCount').innerHTML = rows.length ? '<span class="tc-count" aria-label="' + rows.length + ' waiting">' + rows.length + '</span>' : '';
      if (!rows.length) { el.innerHTML = emptyState('Nothing to review', 'Claims that need a person to check them appear here.'); return; }
      el.innerHTML = rows.map(function (c) {
        var r = c.record || {};
        return '<div class="tc-item"><div class="tc-lead"><span class="avatar" aria-hidden="true">' + esc(initials(r.first_name, r.last_name)) + '</span>' +
          '<div class="tc-item-main"><div class="tc-item-title">' + esc(fullName(r)) + '</div>' +
          '<div class="tc-item-meta">Wants to log in as ' + esc(c.email) + ', sent ' + esc(ago(c.created_at)) + '</div></div></div>' +
          '<div class="tc-item-end"><span class="tc-state wait">Needs review</span><button class="button secondary btn-small" type="button" data-claim="' + c.id + '">Review</button></div></div>';
      }).join('');
      el.querySelectorAll('[data-claim]').forEach(function (b) {
        b.onclick = function () { reviewClaim(rows.filter(function (c) { return String(c.id) === b.dataset.claim; })[0]); };
      });
    } catch (e) { el.innerHTML = emptyState('Could not load this list', e.message); }
  }

  function reviewClaim(c) {
    var r = c.record || {};
    var body = showModal('Review claim', '');
    body.innerHTML =
      '<div class="tc-compare"><div><h3>Record on file</h3><dl>' +
      '<dt>Name</dt><dd>' + esc(fullName(r)) + '</dd>' +
      (r.name_at_graduation ? '<dt>At graduation</dt><dd>' + esc(r.name_at_graduation) + '</dd>' : '') +
      '<dt>Student ID</dt><dd class="tc-num">' + esc(r.student_id) + '</dd>' +
      '<dt>Program</dt><dd>' + esc(r.program || 'n/a') + '</dd>' +
      '<dt>Batch</dt><dd class="tc-num">' + esc(r.batch_year || 'n/a') + '</dd>' +
      '<dt>Birthdate</dt><dd class="tc-num">' + esc(r.birthdate || 'n/a') + '</dd></dl></div>' +
      '<div><h3>Claimant</h3><dl>' +
      // Flag a login email that differs from the one on file; that is the usual
      // sign of a new-email claim, so staff should look harder at the ID
      '<dt>Login email</dt><dd>' + esc(c.email) +
        (r.email && String(r.email).toLowerCase() !== String(c.email || '').toLowerCase()
          ? ' <span class="tc-state wait">Not the email on file</span>' : r.email ? ' <span class="tc-state ok">Matches the record</span>' : '') + '</dd>' +
      '<dt>Sent</dt><dd>' + esc(fmt(c.created_at)) + '</dd>' +
      '<dt>Expires</dt><dd>' + esc(fmt(c.expires_at)) + '</dd></dl></div></div>' +
      '<div class="tc-actions mb-4">' +
      (c.has_id ? '<button class="button ghost btn-small" type="button" data-doc="id">View ID photo</button>' : '') +
      (c.has_supporting ? '<button class="button ghost btn-small" type="button" data-doc="supporting">View supporting document</button>' : '') + '</div>' +
      '<form id="xs-decide">' +
      '<div class="form-group"><label for="xs-dAction">Decision</label><select id="xs-dAction"><option value="approve">Approve (link account to this record)</option><option value="needs_info">Ask for more information (for example a marriage certificate)</option><option value="reject">Reject</option></select></div>' +
      '<div class="form-group" id="xs-dNameBox"><label for="xs-dName">Current name, if it changed (optional)</label><input id="xs-dName" placeholder="Saved as the current name; the old name is kept as also known as"></div>' +
      '<div class="form-group"><label for="xs-dNotes">Note to the claimant (required for reject / more info)</label><textarea id="xs-dNotes" rows="3"></textarea></div>' +
      '<button class="button primary btn-small" type="submit">Submit decision</button></form>';
    body.querySelectorAll('[data-doc]').forEach(function (b) {
      b.onclick = async function () {
        try {
          var d = await api('/staff/graduates/claims/' + c.id + '/document?type=' + b.dataset.doc);
          window.open(d.url, '_blank', 'noopener');
        } catch (e) { toast(e.message, 'error'); }
      };
    });
    var act = $('#xs-dAction');
    act.onchange = function () { $('#xs-dNameBox').classList.toggle('hidden', act.value !== 'approve'); };
    $('#xs-decide').onsubmit = async function (e) {
      e.preventDefault();
      var action = act.value;
      if (action === 'approve' && !confirm('Approve? The alumna can log in right away and the contact on file is notified.')) return;
      var btn = e.target.querySelector('button[type=submit]'); btn.disabled = true;
      try {
        var r = await api('/staff/graduates/claims/' + c.id + '/decision', { method: 'POST',
          body: { action: action, notes: $('#xs-dNotes').value, current_name: $('#xs-dName').value } });
        toast(r.message || 'Done.');
        window.closeModalEl(xm); loadClaims(); loadGraduates();
      } catch (err) { toast(err.message, 'error'); btn.disabled = false; }
    };
  }
  $('#xs-clRefresh').onclick = loadClaims;
  loadClaims();

  // =====================================================================
  // AUDIT LOG
  // =====================================================================
  var auditRows = [];
  function renderAudit() {
    var el = $('#xs-audit');
    var needle = $('#xs-auFilter').value.trim().toLowerCase();
    var rows = auditRows.filter(function (a) {
      return !needle || [a.action, a.target_type, a.target_id, a.users && a.users.email].join(' ').toLowerCase().indexOf(needle) !== -1;
    });
    if (!auditRows.length) { el.innerHTML = emptyState('Nothing logged yet', 'Actions on records, claims and tickets are recorded here.'); return; }
    if (!rows.length) { el.innerHTML = emptyState('No entries match', 'Try another word.'); return; }
    // Details are folded away so the list stays scannable; open one to read it
    el.innerHTML = '<p class="dir-count">Showing ' + rows.length + ' of ' + auditRows.length + '</p>' + rows.map(function (a) {
      var details = a.details && Object.keys(a.details).length ? '<details class="audit-details"><summary>Details</summary><dl>' +
        Object.keys(a.details).map(function (k) { var v = a.details[k]; return '<dt>' + esc(k.replace(/_/g, ' ')) + '</dt><dd>' + esc(typeof v === 'object' ? JSON.stringify(v) : v) + '</dd>'; }).join('') + '</dl></details>' : '';
      return '<div class="tc-item"><div class="tc-item-main"><strong>' + esc(String(a.action || '').replace(/_/g, ' ')) + '</strong> ' + esc(a.target_type || '') + (a.target_id ? ' #' + esc(a.target_id) : '') +
        '<div class="small">' + esc((a.users && a.users.email) || 'system') + ', ' + esc(fmt(a.created_at)) + '</div>' + details + '</div></div>';
    }).join('');
  }
  $('#xs-auFilter').oninput = renderAudit;
  $('#xs-auLoad').onclick = async function () {
    var el = $('#xs-audit');
    try {
      auditRows = await api('/staff/graduates/audit-log');
      $('#xs-auFilter').hidden = !auditRows.length;
      renderAudit();
    } catch (e) { el.innerHTML = emptyState('Could not load the audit log', e.message); }
  };

  // =====================================================================
  // TARGETED ANNOUNCEMENTS (extends the existing form)
  // =====================================================================
  if (annForm) {
    // Cloning drops the page's old submit handler so we can send the extra fields.
    var fresh = annForm.cloneNode(true);
    annForm.parentNode.replaceChild(fresh, annForm);
    var btnOld = $('#annBtn', fresh);
    var extra = document.createElement('div');
    extra.innerHTML =
      '<div class="grid-2"><div class="form-group"><label for="ann-colleges">College (optional)</label><select id="ann-colleges">' + optionsHtml(COLLEGES, '', 'All colleges') + '</select></div>' +
      '<div class="form-group"><label for="ann-batches">Batch years (optional)</label><input id="ann-batches" placeholder="e.g. 2015, 2016"></div></div>' +
      '<p class="small">Leave both blank to send to all alumni. If you fill both, an alumna must match both.</p>' +
      '<div class="form-group"><label for="ann-photo">Photo (optional)</label>' +
      '<input type="file" id="ann-photo" accept="image/jpeg,image/png,image/webp" aria-describedby="ann-photo-hint">' +
      '<p class="hint" id="ann-photo-hint">A wide photo works best. JPG, PNG or WebP, 5 MB at most. It shows on the alumni home tab, not in the email.</p>' +
      '<div id="ann-photo-preview" hidden></div></div>' +
      '<div class="form-group"><label class="tc-check"><input type="checkbox" id="ann-email"> Also send by email to matching verified alumni</label></div>';
    fresh.insertBefore(extra, btnOld);
    var annPhoto = window.photoPicker ? photoPicker('ann-photo', 'ann-photo-preview', 'Preview of the announcement photo') : { reset: function () {} };
    // Mirror the chosen photo into the live preview
    $('#ann-photo').addEventListener('change', function () {
      var box = document.getElementById('annPvPhotoBox'), f = this.files[0];
      if (!box) return;
      var old = document.getElementById('annPvPhoto');
      if (old) URL.revokeObjectURL(old.src);
      box.innerHTML = '';
      if (f && /^image\/(jpeg|png|webp)$/.test(f.type) && f.size <= 5 * 1024 * 1024) {
        var img = document.createElement('img');
        img.className = 'ann-photo'; img.id = 'annPvPhoto'; img.alt = '';
        img.src = URL.createObjectURL(f);
        box.appendChild(img);
      }
      if (typeof updateAnnPreview === 'function') updateAnnPreview();
    });
    // Live preview and a saved draft (functions live in the page script and ui.js)
    var clearDraft = window.keepDraft ? keepDraft('announcementForm', ['ann-title', 'ann-content', 'ann-colleges', 'ann-batches']) : function () {};
    if (typeof updateAnnPreview === 'function') { fresh.addEventListener('input', updateAnnPreview); updateAnnPreview(); }

    fresh.addEventListener('submit', async function (e) {
      e.preventDefault();
      var title = $('#ann-title').value.trim(), content = $('#ann-content').value.trim();
      if (!title || !content) return;
      btnOld.disabled = true; btnOld.textContent = 'Posting...';
      try {
        // Multipart, so the optional photo travels with the fields
        var fd = new FormData();
        fd.append('title', title);
        fd.append('content', content);
        fd.append('target_colleges', $('#ann-colleges').value);
        fd.append('target_batches', $('#ann-batches').value);
        fd.append('send_email', $('#ann-email').checked ? 'true' : 'false');
        if ($('#ann-photo').files[0]) fd.append('photo', $('#ann-photo').files[0]);
        var r = await api('/staff/announcements', { method: 'POST', body: fd });
        fresh.reset();
        annPhoto.reset();
        var pv = document.getElementById('annPvPhoto'); if (pv) { URL.revokeObjectURL(pv.src); pv.remove(); }
        clearDraft();
        if (r.warning) toast(r.warning, 'error');
        if (typeof updateAnnPreview === 'function') updateAnnPreview();
        toast('Announcement posted' + (typeof r.recipients === 'number' ? ' for ' + r.recipients + ' alumni.' : '.'));
        window.loadAnnouncements();
      } catch (err) { toast(err.message, 'error'); }
      btnOld.disabled = false; btnOld.textContent = 'Post announcement';
    });

    // Same list as before, plus the audience tags.
    window.loadAnnouncements = async function () {
      var el = document.getElementById('announcementList');
      try {
        var rows = await api('/staff/announcements');
        var stat = document.getElementById('statAnn');
        if (stat) stat.textContent = rows.filter(function (a) { return a.published; }).length;
        if (typeof annRows !== 'undefined') annRows = rows; // used by "Copy as new"
        if (!rows.length) { el.innerHTML = '<div class="empty">No announcements yet. Post the first one above.</div>'; return; }
        el.innerHTML = rows.map(function (a) {
          var tags = (a.target_colleges || []).concat((a.target_batches || []).map(function (b) { return 'Batch ' + b; }));
          return '<div class="ann-row">' +
            (a.photo_url ? '<img class="ann-row-photo" src="' + esc(a.photo_url) + '" alt="" width="96" height="54" loading="lazy" decoding="async">' : '') +
            '<div class="ann-row-body"><div class="ann-row-title">' + esc(a.title) +
            (!a.published ? ' <span class="badge pending">Unpublished</span>' : '') + '</div>' +
            '<div class="ann-row-content">' + esc(a.content) + '</div>' +
            '<div>' + (tags.length ? tags.map(function (t) { return '<span class="tc-tag">' + esc(t) + '</span>'; }).join('') : '<span class="tc-tag">All alumni</span>') + '</div>' +
            '<div class="ann-row-meta">' + new Date(a.created_at).toLocaleDateString() +
            (a.emailed_count ? ', emailed ' + a.emailed_count + ' of ' + (a.recipients_count || a.emailed_count) : '') + '</div></div>' +
            '<div class="ann-row-actions"><button class="button ghost btn-small" onclick="togglePublish(' + a.id + ', ' + a.published + ')">' + (a.published ? 'Unpublish' : 'Publish') + '</button>' +
            '<button class="button ghost btn-small" onclick="copyAnnouncement(' + a.id + ')">Copy as new</button>' +
            '<button class="button danger btn-small" onclick="deleteAnnouncement(' + a.id + ')">Delete</button></div></div>';
        }).join('');
      } catch (e) { el.innerHTML = '<div class="empty">Could not load announcements. Refresh the page to try again.</div>'; }
    };
    window.loadAnnouncements();
  }
})();
