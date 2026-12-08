/* Staff dashboard: Document requests (alumni orders paid with QR Ph).
 * Loaded by ONE line in staff-dashboard.html, right after staff-extras.js and before
 * the script that shows one section at a time:
 *   <script src="/js/staff-documents.js"></script>
 */
(function () {
  'use strict';

  var main = document.getElementById('main');
  var subnav = document.querySelector('.subnav');
  if (!main || !subnav) return; // not the staff dashboard

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var esc = window.escapeHtml;
  var toast = window.notify;

  async function api(path, opts) {
    var o = Object.assign({ headers: {} }, opts || {});
    if (o.body && typeof o.body !== 'string') {
      o.body = JSON.stringify(o.body);
      o.headers['Content-Type'] = 'application/json';
    }
    var res = await fetch(path, o);
    var ct = res.headers.get('content-type') || '';
    var data = ct.indexOf('json') !== -1 ? await res.json().catch(function () { return {}; }) : { error: await res.text() };
    if (!res.ok) throw new Error(data.error || 'Request failed.');
    return data;
  }
  function money(n) { return '₱' + Number(n).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  // "Dec 7, 4:43 PM", with the year only when it isn't this year
  function when(d) {
    if (!d) return '';
    var dt = new Date(d), o = { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Manila' };
    if (dt.getFullYear() !== new Date().getFullYear()) o.year = 'numeric';
    return dt.toLocaleString('en-PH', o);
  }
  function emptyState(title, text) { return '<div class="tc-empty"><strong>' + esc(title) + '</strong>' + esc(text) + '</div>'; }
  var fullName = function (p) { return p ? [p.first_name, p.middle_name, p.last_name].filter(Boolean).join(' ') : 'Unknown'; };

  var STATUS = [
    ['', 'All requests'],
    ['paid', 'Paid, to prepare'],
    ['processing', 'Being prepared'],
    ['ready', 'Ready for pickup'],
    ['awaiting_payment', 'Awaiting payment'],
    ['released', 'Released'],
    ['cancelled', 'Cancelled']
  ];
  var LABEL = {};
  STATUS.forEach(function (s) { LABEL[s[0]] = s[1]; });
  function chip(s) {
    var cls = s === 'awaiting_payment' ? 'wait' : s === 'cancelled' ? 'stop' : 'ok';
    return '<span class="tc-state ' + cls + '">' + esc(LABEL[s] || s) + '</span>';
  }
  // The one button that moves a request to its next step
  var NEXT = {
    paid: ['Start preparing', 'processing'],
    processing: ['Mark ready', 'ready'],
    ready: ['Mark released', 'released']
  };

  // ---------- section + menu link ----------
  var link = document.createElement('a');
  link.href = '#sec-documents';
  link.innerHTML = 'Document requests<span id="xd-count"></span>';
  var before = subnav.querySelector('a[href="#sec-tickets"]');
  subnav.insertBefore(link, before || null);

  var sec = document.createElement('section');
  sec.className = 'card';
  sec.id = 'sec-documents';
  sec.setAttribute('aria-labelledby', 'xdTitle');
  sec.innerHTML =
    '<div class="tc-head"><h2 class="section-title" id="xdTitle">Document requests</h2><span class="small" id="xd-mode"></span></div>' +
    '<p class="small">Alumni order records here and pay with QR Ph. Paid requests are yours to prepare. Move each one along as you work; the alumna sees every step and gets an email when it is ready.</p>' +
    '<div class="filter-row"><select id="xd-status" aria-label="Filter by status">' +
      STATUS.map(function (s) { return '<option value="' + s[0] + '">' + s[1] + '</option>'; }).join('') +
    '</select><button class="button primary btn-small" type="button" id="xd-refresh">Refresh</button></div>' +
    '<div id="xd-table" aria-live="polite"><div class="tc-skeleton"></div><div class="tc-skeleton"></div></div>';
  main.appendChild(sec);

  var MODE_TEXT = { demo: 'Demo mode: no Xendit key set', test: 'Xendit test mode', live: 'Xendit live' };

  async function load() {
    var el = $('#xd-table');
    try {
      var status = $('#xd-status').value;
      var d = await api('/staff/documents' + (status ? '?status=' + encodeURIComponent(status) : ''));
      $('#xd-mode').textContent = MODE_TEXT[d.mode] || '';
      var toDo = d.counts.paid || 0;
      $('#xd-count').innerHTML = toDo ? '<span class="tc-count" aria-label="' + toDo + ' to prepare">' + toDo + '</span>' : '';
      // show the count in each filter option
      Array.prototype.forEach.call($('#xd-status').options, function (o) {
        var n = o.value ? d.counts[o.value] || 0 : Object.keys(d.counts).reduce(function (s, k) { return s + d.counts[k]; }, 0);
        o.textContent = LABEL[o.value] + ' (' + n + ')';
      });
      if (!d.requests.length) {
        el.innerHTML = emptyState(status ? 'Nothing here' : 'No document requests yet', status ? 'No requests have this status right now.' : 'Requests appear here when alumni order a document.');
        return;
      }
      el.innerHTML = '<div class="table-wrap"><table><thead><tr><th scope="col">Request</th><th scope="col">Alumnus</th><th scope="col">Amount</th><th scope="col">Payment</th><th scope="col">Status</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead><tbody>' +
        d.requests.map(row).join('') + '</tbody></table></div>';
      el.querySelectorAll('[data-act]').forEach(function (b) { b.onclick = function () { act(b); }; });
    } catch (e) {
      el.innerHTML = emptyState('Could not load document requests', e.message);
    }
  }

  function row(r) {
    var p = r.alumni || {};
    var meta = [p.program, p.batch_year ? 'Batch ' + p.batch_year : ''].filter(Boolean).join(', ');
    var pay = r.status === 'awaiting_payment' ? '<span class="small">Not yet</span>' :
      r.paid_at ? esc(when(r.paid_at)) + '<span class="small tc-block">' + (r.paid_via === 'manual' ? 'At the window' : 'QR Ph') + '</span>' : '<span class="small">None</span>';
    var actions = '';
    if (NEXT[r.status]) actions = '<button type="button" class="button primary btn-small" data-act="advance" data-id="' + r.id + '" data-ref="' + esc(r.ref) + '" data-next="' + NEXT[r.status][1] + '">' + NEXT[r.status][0] + '</button>';
    if (r.status === 'awaiting_payment') {
      actions = '<button type="button" class="button secondary btn-small" data-act="mark-paid" data-id="' + r.id + '" data-ref="' + esc(r.ref) + '" data-amount="' + r.amount + '">Mark as paid</button>' +
        '<button type="button" class="button ghost btn-small" data-act="cancel" data-id="' + r.id + '" data-ref="' + esc(r.ref) + '">Cancel</button>';
    }
    return '<tr>' +
      '<td><strong>' + esc(r.document_name) + (r.copies > 1 ? ' x' + r.copies : '') + '</strong>' +
        '<span class="small tc-block"><span class="tc-nowrap tc-num">' + esc(r.ref) + '</span>, ' + esc(r.purpose) + ', ' + esc(when(r.created_at)) + '</span>' +
        (r.staff_note ? '<span class="small tc-block">Note: ' + esc(r.staff_note) + '</span>' : '') + '</td>' +
      '<td><strong>' + esc(fullName(p)) + '</strong>' + (p.student_id ? '<span class="small tc-block tc-nowrap tc-num">' + esc(p.student_id) + '</span>' : '') +
        '<span class="small tc-block">' + esc(meta) + '</span></td>' +
      '<td class="tc-num tc-nowrap">' + esc(money(r.amount)) + '</td>' +
      '<td>' + pay + '</td>' +
      '<td>' + chip(r.status) + '</td>' +
      '<td><div class="tc-actions">' + actions + '</div></td></tr>';
  }

  async function act(b) {
    var id = b.dataset.id, ref = b.dataset.ref, kind = b.dataset.act;
    var body = {};
    if (kind === 'mark-paid') {
      var how = await window.askText({
        title: 'Mark ' + ref + ' as paid?',
        label: 'Only do this after receiving ' + money(b.dataset.amount) + ' at the window. Write the official receipt number or how it was paid.',
        okLabel: 'Mark as paid', required: true, requiredMessage: 'Write how it was paid.'
      });
      if (how == null) return;
      body.note = how;
    } else if (kind === 'cancel') {
      var why = await window.askText({ title: 'Cancel ' + ref + '?', label: 'Reason. The alumna sees this.', okLabel: 'Cancel request', danger: true, required: true, requiredMessage: 'Write the reason.' });
      if (why == null) return;
      body.note = why;
    } else if (b.dataset.next === 'ready') {
      var note = await window.askText({ title: ref + ' is ready for pickup', label: 'Note for the alumna (optional), for example the window number or office hours.', okLabel: 'Mark ready and email' });
      if (note == null) return;
      body.note = note;
    }
    b.disabled = true;
    try {
      await api('/staff/documents/' + id + '/' + kind, { method: 'POST', body: body });
      toast({ 'mark-paid': ref + ' marked as paid.', cancel: ref + ' cancelled.', advance: ref + ' is now: ' + (LABEL[b.dataset.next] || b.dataset.next).toLowerCase() + '.' }[kind]);
      load();
    } catch (e) {
      toast(e.message, 'error');
      b.disabled = false;
    }
  }

  $('#xd-refresh').onclick = load;
  $('#xd-status').onchange = load;
  link.addEventListener('click', load);
  load();
  setInterval(function () { if (!document.hidden) load(); }, 60000); // keep the "to prepare" count fresh
})();
