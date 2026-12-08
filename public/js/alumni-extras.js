/* Alumni dashboard extras: Chat, Support, and My ID & Privacy tabs.
 * Loaded by ONE line at the bottom of alumni-dashboard.html (after the main script):
 *   <script src="/js/alumni-extras.js"></script>
 * It adds the tabs by itself, so the existing page code does not need to change.
 */
(function () {
  'use strict';

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };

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
      err.code = data.error;
      err.status = res.status;
      throw err;
    }
    return data;
  }

  function toast(msg, type) {
    if (typeof window.notify === 'function') return window.notify(msg, type === 'error' ? 'error' : 'success');
    alert(msg);
  }

  var tabBar = $('.tab-bar');
  var container = $('.container');
  if (!tabBar || !container) return; // not the alumni dashboard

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
    var s = Math.max(0, Math.round((Date.now() - new Date(d).getTime()) / 1000));
    if (s < 60) return 'just now';
    if (s < 3600) return Math.floor(s / 60) + ' min ago';
    if (s < 86400) return Math.floor(s / 3600) + ' h ago';
    return new Date(d).toLocaleDateString();
  }
  // "Today", "Yesterday" or a date, in Philippine time, for grouping messages by day
  function dayKey(d) { return new Date(d).toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' }); }
  function dayLabel(d) {
    var k = dayKey(d), now = Date.now();
    if (k === dayKey(now)) return 'Today';
    if (k === dayKey(now - 86400000)) return 'Yesterday';
    return new Date(d).toLocaleDateString('en-PH', { dateStyle: 'medium', timeZone: 'Asia/Manila' });
  }
  function daySep(d) { return '<div class="tc-day" role="separator"><span>' + esc(dayLabel(d)) + '</span></div>'; }
  function emptyState(title, text) { return '<div class="tc-empty"><strong>' + esc(title) + '</strong>' + esc(text) + '</div>'; }

  // ---------- add the tabs ----------
  // TABS is a global const in the dashboard script; push our ids so arrow keys and hash links work.
  var NEW_TABS = [
    { id: 'chat', label: 'Chat' },
    { id: 'support', label: 'Support' },
    { id: 'myid', label: 'My ID & Privacy' }
  ];
  NEW_TABS.forEach(function (t) {
    if (typeof TABS !== 'undefined' && TABS.indexOf(t.id) === -1) TABS.push(t.id);

    var btn = document.createElement('button');
    btn.className = 'tab-btn';
    btn.id = 'tabbtn-' + t.id;
    btn.textContent = t.label;
    btn.setAttribute('role', 'tab');
    btn.setAttribute('aria-selected', 'false');
    btn.setAttribute('aria-controls', 'tab-' + t.id);
    btn.tabIndex = -1;
    btn.setAttribute('onclick', "switchTab('" + t.id + "')");
    tabBar.appendChild(btn);

    var panel = document.createElement('div');
    panel.className = 'tab-panel';
    panel.id = 'tab-' + t.id;
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', 'tabbtn-' + t.id);
    panel.innerHTML = '<section class="card"><div id="x-' + t.id + '"><div class="empty">Loading...</div></div></section>';
    var panels = container.querySelectorAll('.tab-panel');
    var last = panels[panels.length - 1];
    last.parentNode.insertBefore(panel, last.nextSibling);
  });

  var loaders = { chat: loadChat, support: loadSupport, myid: loadMyId };

  // Wrap the page's own switchTab: run it first, then our loaders.
  var originalSwitch = window.switchTab;
  window.switchTab = function (tab) {
    originalSwitch(tab);
    if (tab !== 'chat') stopChatPolling();
    if (loaders[tab]) loaders[tab]();
  };

  // The page already tried to open the tab named in the URL before our tabs existed.
  var hashTab = location.hash.slice(1);
  if (loaders[hashTab]) window.switchTab(hashTab);

  // =====================================================================
  // MY ID & PRIVACY
  // =====================================================================
  function fmtDate(d) { return d ? new Date(d).toLocaleDateString('en-PH', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'Asia/Manila' }) : 'Not recorded'; }
  // One line in the "Who can see what" list: what it is, a plain status, where to change it
  function seeRow(icon, label, status, on, tab, linkText) {
    return '<li class="see-row"><svg class="icon" aria-hidden="true"><use href="/img/icons.svg#' + icon + '"/></svg>' +
      '<span class="see-label">' + esc(label) + '</span>' +
      '<span class="see-status ' + (on ? 'is-on' : 'is-off') + '">' + esc(status) + '</span>' +
      (tab ? '<button type="button" class="link-button" data-go="' + tab + '">' + esc(linkText || 'Change') + '<span class="sr-only"> ' + esc(label) + '</span></button>' : '<span></span>') + '</li>';
  }

  async function loadMyId() {
    var el = $('#x-myid');
    el.innerHTML = skeleton;
    try {
      var results = await Promise.all([
        api('/alumni/settings'),
        api('/alumni/privacy').catch(function () { return null; })
      ]);
      var s = results[0], priv = results[1] || { fields: {} };
      if (!s.is_verified) {
        el.innerHTML = '<h2 class="section-title">My ID and privacy</h2>' +
          emptyState('Available after verification', 'Your alumni ID and chat unlock once Alumni Affairs approves your registration.');
        return;
      }
      var name = [s.first_name, s.last_name].filter(Boolean).join(' ') || 'Alumni';
      var f = priv.fields || {};
      var listed = !!s.show_in_directory;
      var shared = ['batch_year', 'college', 'program', 'email', 'contact_number'].filter(function (k) { return f[k]; });
      var LABEL = { batch_year: 'batch', college: 'college', program: 'program', email: 'email', contact_number: 'number' };

      el.innerHTML =
        '<h2 class="section-title">My alumni ID</h2>' +
        '<div class="id-wrap">' +
        '<div class="tc-idcard" role="group" aria-label="Alumni ID card">' +
          '<div class="tc-id-org"><img src="/img/cit-logo-192.png" alt="" width="36" height="36" onerror="this.remove()"><span>Cebu Institute of Technology University, Alumni</span></div>' +
          '<div class="tc-id-main">' + avatarHtml(s.first_name, s.last_name, s.photo_url, 'avatar--id') +
            '<div><h3 class="tc-id-name">' + esc(name) + '</h3>' +
            (s.program ? '<div class="tc-id-sub">' + esc(s.program) + '</div>' : '') +
            (s.college ? '<div class="tc-id-sub">' + esc(s.college) + '</div>' : '') + '</div>' +
            (s.batch_year ? '<span class="medallion medallion--sm"><span class="sr-only">Batch </span>' + esc(s.batch_year) + '</span>' : '') +
          '</div>' +
          '<div class="tc-id-foot"><div class="tc-id-number"><span class="tc-id-label">Alumni ID number</span><span class="tc-id-num">' + esc(s.alumni_number || 'Not available') + '</span></div>' +
          '<span class="tc-id-seal"><svg class="icon icon--sm" aria-hidden="true"><use href="/img/icons.svg#badge-check"/></svg>Verified</span></div>' +
        '</div>' +
        '<dl class="id-facts">' +
          '<div><dt>Verified by Alumni Affairs</dt><dd>' + esc(fmtDate(s.verified_at)) + '</dd></div>' +
          '<div><dt>Member since</dt><dd>' + esc(fmtDate(s.member_since)) + '</dd></div>' +
          '<div><dt>Alumni ID number</dt><dd><span class="tc-id-num">' + esc(s.alumni_number || 'Not available') + '</span>' +
            (s.alumni_number ? ' <button type="button" class="link-button" id="x-copyId">Copy</button>' : '') + '</dd></div>' +
        '</dl></div>' +
        '<p class="small">At the campus gate, scan the gate QR code with your phone and log in. Alumni Affairs is told you arrived, and the guard sees a confirmation screen.</p>' +

        '<h2 class="section-title mt-4">Who can see what</h2>' +
        '<p class="small">Only signed-in, verified alumni can see anything below. The public and search engines never can.</p>' +
        '<ul class="see-list">' +
          seeRow('users', 'Alumni directory', listed ? 'Listed' : 'Hidden', listed, 'directory', 'Change') +
          seeRow('user', 'Profile photo', !s.photo_url ? 'No photo, initials shown' : s.show_photo ? 'Shown' : 'Hidden, initials shown', !!(s.photo_url && s.show_photo), 'profile', s.photo_url ? 'Change' : 'Add a photo') +
          seeRow('graduation-cap', 'Batch, college and program', !listed ? 'Hidden (not listed)' : ['batch_year', 'college', 'program'].filter(function (k) { return f[k]; }).map(function (k) { return LABEL[k]; }).join(', ') || 'None shared', listed && (f.batch_year || f.college || f.program), 'directory') +
          seeRow('mail', 'Email and contact number', !listed ? 'Hidden (not listed)' : ['email', 'contact_number'].filter(function (k) { return f[k]; }).map(function (k) { return LABEL[k]; }).join(' and ') || 'None shared', listed && (f.email || f.contact_number), 'directory') +
          seeRow('message', 'Chat', s.allow_chat ? 'Alumni can message you' : 'Off', !!s.allow_chat, null) +
        '</ul>' +
        '<p class="small">' + (listed ? 'You share your name' + (shared.length ? ' plus ' + shared.map(function (k) { return LABEL[k]; }).join(', ') : ' only') + '.' : 'You are not in the directory, so no one can look you up.') + ' Alumni Affairs staff can see your full record to verify you and keep it correct.</p>' +

        '<h2 class="section-title mt-4">Privacy choices</h2>' +
        settingRow('chat', 'Let other alumni chat with me',
          'Verified alumni can find you by name and message you. Turn it off to disappear from chat search and stop receiving messages.', s.allow_chat) +
        (s.photo_url ? settingRow('photo', 'Show my photo to other alumni',
          'In the directory and in chat. When off, they see your initials.', s.show_photo) : '') +

        '<h2 class="section-title mt-4">Your data</h2>' +
        '<p class="small">Under the Data Privacy Act of 2012 you can get a copy of your data and ask for it to be corrected or deleted.</p>' +
        '<div class="tc-actions">' +
          '<a class="button secondary btn-small" href="/alumni/settings/export" download><svg class="icon" aria-hidden="true"><use href="/img/icons.svg#download"/></svg>Download my data</a>' +
          '<button type="button" class="button ghost btn-small" id="x-askFix">Ask to correct or delete my data</button>' +
        '</div>';

      el.querySelector('#set-chat').onchange = function () { saveSetting({ allow_chat: this.checked }, this); };
      var ph = el.querySelector('#set-photo');
      if (ph) ph.onchange = function () { saveSetting({ show_photo: this.checked }, this); };
      var copy = el.querySelector('#x-copyId');
      if (copy) copy.onclick = function () {
        navigator.clipboard.writeText(s.alumni_number).then(function () { toast('ID number copied.'); }, function () { toast('Could not copy. Select the number instead.', 'error'); });
      };
      el.querySelectorAll('[data-go]').forEach(function (b) { b.onclick = function () { window.switchTab(b.dataset.go); }; });
      el.querySelector('#x-askFix').onclick = function () {
        supportPrefill = { category: 'record_correction', subject: 'Request to correct or delete my data' };
        window.switchTab('support');
      };
    } catch (e) {
      el.innerHTML = emptyState('Could not load this page', e.message);
    }
  }

  function settingRow(id, title, text, on) {
    return '<div class="tc-setting"><div><div class="tc-setting-title" id="set-' + id + '-t">' + esc(title) + '</div><p class="small">' + esc(text) + '</p></div>' +
      '<label class="toggle-switch"><input type="checkbox" role="switch" id="set-' + id + '" aria-labelledby="set-' + id + '-t"' + (on ? ' checked' : '') + '><span class="toggle-slider"></span></label></div>';
  }

  async function saveSetting(body, input) {
    try {
      var send = Object.assign({}, body); delete send.__undo;
      await api('/alumni/settings', { method: 'POST', body: send });
      toast('Privacy choice saved.');
      if ('allow_chat' in body) { chatEnabled = body.allow_chat; if (!chatEnabled) stopChatPolling(); }
      offerUndo(body, input);
    } catch (e) {
      input.checked = !input.checked;
      toast(e.message, 'error');
    }
  }

  // A short "Undo" right next to the switch, in case it was flipped by accident
  function offerUndo(body, input) {
    var row = input.closest('.tc-setting');
    if (!row || body.__undo) return;
    var old = row.querySelector('.tc-undo');
    if (old) old.remove();
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'link-button tc-undo';
    b.textContent = 'Undo';
    b.onclick = function () {
      b.remove();
      input.checked = !input.checked;
      var back = {}; Object.keys(body).forEach(function (k) { back[k] = !body[k]; });
      back.__undo = true;
      saveSetting(back, input);
    };
    row.querySelector('.tc-setting-title').appendChild(b);
    setTimeout(function () { b.remove(); }, 8000);
  }

  // =====================================================================
  // SUPPORT
  // =====================================================================
  var supportPrefill = null;
  var CATEGORIES = [
    ['general', 'General question'], ['document_request', 'Document request'], ['record_correction', 'Correct my record'],
    ['account_problem', 'Account problem'], ['job_offers', 'Job offers'], ['feedback', 'Feedback'], ['other', 'Other']
  ];
  var STATUS_LABEL = { open: 'Open', in_progress: 'In progress', resolved: 'Resolved', closed: 'Closed' };
  var statusChip = function (s) {
    var cls = s === 'resolved' || s === 'closed' ? 'ok' : 'wait';
    return '<span class="tc-state ' + cls + '">' + esc(STATUS_LABEL[s] || s) + '</span>';
  };

  async function loadSupport() {
    var el = $('#x-support');
    el.innerHTML = skeleton;
    try {
      var rows = await api('/alumni/support');
      el.innerHTML =
        '<h2 class="section-title">Feedback and support</h2>' +
        '<p class="small">Send a question, concern or request to Alumni Affairs. Staff reply here and by email.</p>' +
        '<details class="tc-disclosure"><summary class="button secondary btn-small">New ticket</summary>' +
        '<form id="x-newTicket">' +
        '<div class="grid-2"><div class="form-group"><label for="tk-subject">Subject <span class="require">*</span></label><input id="tk-subject" name="subject" required minlength="3" maxlength="150"></div>' +
        '<div class="form-group"><label for="tk-cat">Category</label><select id="tk-cat" name="category">' + CATEGORIES.map(function (c) { return '<option value="' + c[0] + '">' + c[1] + '</option>'; }).join('') + '</select></div></div>' +
        '<div class="form-group"><label for="tk-msg">Message <span class="require">*</span></label><textarea id="tk-msg" name="message" rows="4" required maxlength="4000"></textarea></div>' +
        '<button class="button primary btn-small" type="submit">Send ticket</button></form></details>' +
        '<div id="x-ticketList" class="mt-4">' + (rows.length ? rows.map(function (t) {
          return '<button type="button" class="tc-ticket" data-id="' + t.id + '"><span><strong>' + esc(t.subject) + '</strong>' +
            '<span class="small tc-block">Updated ' + esc(ago(t.updated_at)) + '</span></span>' + statusChip(t.status) + '</button>';
        }).join('') : emptyState('No tickets yet', 'Select New ticket to ask Alumni Affairs a question.')) + '</div>';

      // Opened from "Ask to correct or delete my data": start the ticket for them
      if (supportPrefill) {
        $('#tk-cat').value = supportPrefill.category;
        $('#tk-subject').value = supportPrefill.subject;
        $('#x-newTicket').closest('details').open = true;
        $('#tk-msg').focus();
        supportPrefill = null;
      }
      $('#x-newTicket').onsubmit = async function (e) {
        e.preventDefault();
        var btn = e.target.querySelector('button[type=submit]');
        btn.disabled = true;
        try {
          var fd = Object.fromEntries(new FormData(e.target).entries());
          var r = await api('/alumni/support', { method: 'POST', body: fd });
          toast('Ticket sent.');
          openTicket(r.id);
        } catch (err) { toast(err.message, 'error'); btn.disabled = false; }
      };
      el.querySelectorAll('.tc-ticket').forEach(function (n) { n.onclick = function () { openTicket(n.dataset.id); }; });
    } catch (e) {
      el.innerHTML = emptyState('Could not load your tickets', e.message);
    }
  }

  // Where the ticket is: sent, being handled, done
  function ticketSteps(status) {
    var order = ['open', 'in_progress', 'resolved'];
    var at = status === 'closed' ? 2 : Math.max(0, order.indexOf(status));
    var names = ['Sent', 'Being handled', status === 'closed' ? 'Closed' : 'Resolved'];
    return '<ol class="form-steps tc-ticket-steps" aria-label="Ticket progress">' + names.map(function (n, i) {
      var done = i < at || (i === at && at === 2);
      return '<li' + (done ? ' class="done"' : '') + (i === at && !done ? ' aria-current="step"' : '') + '><span class="form-steps-num" aria-hidden="true">' + (i + 1) + '</span><span class="form-steps-name">' + n + '</span></li>';
    }).join('') + '</ol>';
  }

  async function openTicket(id) {
    var el = $('#x-support');
    try {
      var d = await api('/alumni/support/' + id);
      var t = d.ticket;
      el.innerHTML =
        '<button type="button" class="button ghost btn-small" id="x-back">Back to all tickets</button>' +
        '<h2 class="section-title mt-4">' + esc(t.subject) + ' ' + statusChip(t.status) + '</h2>' +
        ticketSteps(t.status) +
        '<div class="tc-thread">' + (function () {
          var prev = '';
          return d.messages.map(function (m) {
            var staff = m.sender_role === 'staff';
            var sep = dayKey(m.created_at) !== prev ? daySep(m.created_at) : '';
            prev = dayKey(m.created_at);
            return sep + '<div class="tc-bubble ' + (staff ? 'them' : 'me') + '"><span class="who">' + (staff ? 'Alumni Affairs' : 'You') + '</span>' + esc(m.body) +
              '<time datetime="' + esc(m.created_at) + '">' + esc(new Date(m.created_at).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Manila' })) + '</time></div>';
          }).join('');
        })() + '</div>' +
        (t.status === 'closed' ? '<p class="small">This ticket is closed. Open a new ticket if you need more help.</p>' :
          '<form id="x-reply"><div class="form-group"><label for="tk-reply">Your reply</label><textarea id="tk-reply" name="body" rows="3" required maxlength="4000"></textarea></div>' +
          '<button class="button primary btn-small" type="submit">Send reply</button></form>');
      $('#x-back').onclick = loadSupport;
      var f = $('#x-reply');
      // Ctrl+Enter (or Cmd+Enter) sends the reply; plain Enter adds a new line
      if (f) f.body.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) f.requestSubmit(); });
      if (f) f.onsubmit = async function (e) {
        e.preventDefault();
        var btn = e.target.querySelector('button');
        btn.disabled = true;
        try {
          await api('/alumni/support/' + id + '/reply', { method: 'POST', body: { body: e.target.body.value } });
          toast('Reply sent.');
          openTicket(id);
        } catch (err) { toast(err.message, 'error'); btn.disabled = false; }
      };
    } catch (e) {
      toast(e.message, 'error');
      loadSupport();
    }
  }

  // =====================================================================
  // CHAT
  // =====================================================================
  var chatEnabled = null;
  var currentPartner = null; // { id, name }
  var lastMsgId = 0;
  var pollTimer = null;
  var searchDebounce = null;
  var lastDay = '';

  function stopChatPolling() { if (pollTimer) { clearInterval(pollTimer); pollTimer = null; } }
  function nameParts(n) { var a = String(n || '').split(' '); return [a[0], a[a.length - 1]]; }
  var photos = {}; // partner id -> photo link (only sent when they chose to show it)
  function convButton(id, name, last, unread, active, photoUrl) {
    var p = nameParts(name);
    if (photoUrl) photos[id] = photoUrl;
    return '<button type="button" class="tc-conv' + (unread ? ' unread' : '') + '" data-id="' + id + '" data-name="' + esc(name) + '"' + (active ? ' aria-current="true"' : '') + '>' +
      avatarHtml(p[0], p[1], photoUrl) +
      '<span class="tc-conv-main"><span class="tc-conv-name">' + esc(name) + '</span>' + (last ? '<span class="tc-conv-last tc-block">' + esc(last) + '</span>' : '') + '</span>' +
      (unread ? '<span class="tc-count" aria-label="' + unread + ' unread">' + unread + '</span>' : '') + '</button>';
  }
  function bindConvs(box) {
    box.querySelectorAll('.tc-conv').forEach(function (n) {
      n.onclick = function () { openThread(parseInt(n.dataset.id, 10), n.dataset.name); };
    });
  }

  async function loadChat() {
    var el = $('#x-chat');
    el.innerHTML = skeleton;
    try {
      var s = await api('/alumni/settings');
      if (!s.is_verified) {
        el.innerHTML = '<h2 class="section-title">Chat</h2>' + emptyState('Available after verification', 'Chat opens once Alumni Affairs approves your registration.');
        return;
      }
      chatEnabled = s.allow_chat;
    } catch (e) {
      el.innerHTML = emptyState('Could not load chat', e.message);
      return;
    }

    if (!chatEnabled) {
      el.innerHTML = '<h2 class="section-title">Chat</h2>' +
        '<div class="tc-empty"><strong>Chat is off</strong>While it is off, other alumni cannot find or message you, and you cannot search or message them.<div class="mt-4"><button type="button" class="button primary" id="x-chatOn">Turn on chat</button></div></div>';
      $('#x-chatOn').onclick = async function () {
        try { await api('/alumni/settings', { method: 'POST', body: { allow_chat: true } }); loadChat(); }
        catch (e) { toast(e.message, 'error'); }
      };
      return;
    }

    el.innerHTML = '<h2 class="section-title">Chat</h2>' +
      '<div class="tc-chat" id="x-chatbox" data-view="list">' +
        '<div class="tc-chat-side">' +
          '<div class="tc-chat-search"><label class="sr-only" for="x-chatSearch">Search alumni by name</label><input id="x-chatSearch" type="search" placeholder="Search alumni by name" autocomplete="off"></div>' +
          '<div class="tc-chat-scroll"><div id="x-chatResults"></div><div id="x-convs"></div></div>' +
        '</div>' +
        '<div class="tc-chat-main">' +
          '<div class="tc-chat-head" id="x-head"><button type="button" class="button ghost btn-small tc-chat-back" id="x-chatBack">Back</button><span id="x-headAvatar"></span><span id="x-headName">Messages</span></div>' +
          '<div class="tc-msgs" id="x-msgs" aria-live="polite">' + emptyState('Pick a conversation', 'Or search for an alumna by name. Only alumni who turned chat on can be found.') + '</div>' +
          '<form class="tc-compose hidden" id="x-send"><label class="sr-only" for="x-body">Message</label><input id="x-body" name="body" maxlength="1000" placeholder="Write a message" autocomplete="off"><button class="button primary btn-small" type="submit">Send</button></form>' +
        '</div>' +
      '</div>' +
      '<p class="small tc-chat-note">Alumni Affairs staff cannot read your messages.</p>';

    $('#x-chatSearch').oninput = function () {
      clearTimeout(searchDebounce);
      searchDebounce = setTimeout(runSearch, 300);
    };
    $('#x-chatBack').onclick = function () { $('#x-chatbox').dataset.view = 'list'; currentPartner = null; refreshConversations(); };
    $('#x-send').onsubmit = sendMessage;

    await refreshConversations();
    stopChatPolling();
    pollTimer = setInterval(pollChat, 5000);
  }

  async function runSearch() {
    var q = $('#x-chatSearch').value.trim();
    var box = $('#x-chatResults');
    if (q.length < 2) { box.innerHTML = ''; return; }
    try {
      var rows = await api('/alumni/chat/search?q=' + encodeURIComponent(q));
      box.innerHTML = '<div class="tc-chat-group">Search results</div>' + (rows.length ? rows.map(function (p) {
        return convButton(p.id, p.first_name + ' ' + p.last_name, '', 0, false, p.photo_url);
      }).join('') : '<div class="tc-chat-group plain">No one found. They may have chat turned off.</div>');
      bindConvs(box);
    } catch (e) { box.innerHTML = '<div class="tc-chat-group">' + esc(e.message) + '</div>'; }
  }

  async function refreshConversations() {
    var box = $('#x-convs');
    if (!box) return;
    try {
      var rows = await api('/alumni/chat/conversations');
      box.innerHTML = '<div class="tc-chat-group">Conversations</div>' + (rows.length ? rows.map(function (c) {
        var name = c.first_name + ' ' + c.last_name;
        return convButton(c.other_id, name, (c.last_mine ? 'You: ' : '') + c.last_body.slice(0, 60), c.unread, currentPartner && currentPartner.id === c.other_id, c.photo_url);
      }).join('') : '<div class="tc-chat-group plain">No conversations yet. Search for someone above to start one.</div>');
      bindConvs(box);
      updateUnreadBadge(rows.reduce(function (a, c) { return a + c.unread; }, 0));
    } catch (e) {
      if (e.code === 'chat_off') { chatEnabled = false; loadChat(); }
    }
  }

  function updateUnreadBadge(n) {
    var btn = $('#tabbtn-chat');
    if (btn) btn.textContent = n > 0 ? 'Chat (' + n + ')' : 'Chat';
  }

  function renderMessages(msgs, append) {
    var box = $('#x-msgs');
    if (!box) return;
    if (!append) { box.innerHTML = ''; lastDay = ''; }
    if (!append && !msgs.length) box.innerHTML = emptyState('No messages yet', 'Write the first message below.');
    else if (append && msgs.length) { var e0 = box.querySelector('.tc-empty'); if (e0) e0.remove(); }
    msgs.forEach(function (m) {
      if (dayKey(m.created_at) !== lastDay) {
        box.insertAdjacentHTML('beforeend', daySep(m.created_at));
        lastDay = dayKey(m.created_at);
      }
      var d = document.createElement('div');
      d.className = 'tc-bubble ' + (m.mine ? 'me' : 'them');
      d.innerHTML = esc(m.body) + '<time datetime="' + esc(m.created_at) + '">' + new Date(m.created_at).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Manila' }) + '</time>';
      box.appendChild(d);
      lastMsgId = Math.max(lastMsgId, m.id);
    });
    if (msgs.length) box.scrollTop = box.scrollHeight;
  }

  async function openThread(id, name) {
    currentPartner = { id: id, name: name };
    lastMsgId = 0;
    try {
      var d = await api('/alumni/chat/thread/' + id);
      $('#x-chatbox').dataset.view = 'thread';
      $('#x-headName').textContent = name;
      var o = d.other || {}, np = nameParts(name);
      $('#x-headAvatar').innerHTML = avatarHtml(o.first_name || np[0], o.last_name || np[1], o.photo_url || photos[id], 'avatar--sm');
      renderMessages(d.messages, false);
      $('#x-send').classList.remove('hidden');
      $('#x-body').focus();
      refreshConversations();
    } catch (e) { toast(e.message, 'error'); }
  }

  async function sendMessage(e) {
    e.preventDefault();
    if (!currentPartner) return;
    var input = e.target.body;
    var text = input.value.trim();
    if (!text) return;
    input.value = '';
    deliver(text, currentPartner.id);
  }

  // Show the message right away as "Sending", then swap in the saved copy.
  // If it fails, the bubble stays with a Retry button so nothing typed is lost.
  async function deliver(text, partnerId, bubble) {
    var box = $('#x-msgs');
    if (!bubble) {
      var e0 = box.querySelector('.tc-empty'); if (e0) e0.remove();
      bubble = document.createElement('div');
      bubble.className = 'tc-bubble me is-sending';
      bubble.innerHTML = esc(text) + '<time>Sending</time>';
      box.appendChild(bubble);
      box.scrollTop = box.scrollHeight;
    } else {
      bubble.className = 'tc-bubble me is-sending';
      bubble.querySelector('time').textContent = 'Sending';
    }
    try {
      await api('/alumni/chat/thread/' + partnerId, { method: 'POST', body: { body: text } });
      bubble.remove();
      await pollChat();
    } catch (err) {
      bubble.className = 'tc-bubble me is-failed';
      bubble.querySelector('time').innerHTML = 'Not sent. <button type="button" class="link-button">Retry</button>';
      bubble.querySelector('button').onclick = function () { deliver(text, partnerId, bubble); };
      toast(err.message, 'error');
    }
  }

  async function pollChat() {
    if (document.hidden || !$('#x-convs')) return;
    try {
      if (currentPartner) {
        var d = await api('/alumni/chat/thread/' + currentPartner.id + '?after=' + lastMsgId);
        if (d.messages.length) renderMessages(d.messages, true);
      }
      await refreshConversations();
    } catch (err) {
      if (err.code === 'chat_off') { chatEnabled = false; stopChatPolling(); loadChat(); }
      else if (err.status === 404 && currentPartner) { // the other person turned chat off
        currentPartner = null;
        $('#x-send').classList.add('hidden');
        $('#x-msgs').innerHTML = emptyState('This person is no longer available', 'They turned chat off. Pick another conversation.');
      }
    }
  }

  // light check for unread messages when chat is on (runs even on other tabs)
  setInterval(async function () {
    if (document.hidden || chatEnabled === false) return;
    try {
      var r = await api('/alumni/chat/unread-count');
      chatEnabled = true;
      updateUnreadBadge(r.unread);
    } catch (e) {
      if (e.code === 'chat_off') chatEnabled = false;
    }
  }, 30000);
})();
