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
  async function loadMyId() {
    var el = $('#x-myid');
    el.innerHTML = skeleton;
    try {
      var results = await Promise.all([
        api('/alumni/settings'),
        api('/alumni/profile').catch(function () { return null; })
      ]);
      var s = results[0], p = results[1] || {};
      if (!s.is_verified) {
        el.innerHTML = '<h2 class="section-title">My ID and privacy</h2>' +
          emptyState('Available after verification', 'Your alumni ID and chat unlock once Alumni Affairs approves your registration.');
        return;
      }
      var name = [p.first_name, p.last_name].filter(Boolean).join(' ') || 'Alumni';
      var detail = [p.program, p.batch_year ? 'Batch ' + p.batch_year : ''].filter(Boolean).join(', ');
      el.innerHTML =
        '<h2 class="section-title">My alumni ID</h2>' +
        '<div class="tc-idcard">' +
          '<div class="tc-id-org"><img src="/img/cit-logo.png" alt="" onerror="this.remove()"><span>Cebu Institute of Technology University, Alumni</span></div>' +
          '<div><h3 class="tc-id-name">' + esc(name) + '</h3>' +
            (detail ? '<div class="tc-id-sub">' + esc(detail) + '</div>' : '') +
            '<div class="tc-id-number"><span class="tc-id-label">Alumni ID number</span>' + esc(s.alumni_number || 'Not available') + '</div></div>' +
        '</div>' +
        '<p class="small">At the campus gate, scan the gate QR code with your phone and log in. Alumni Affairs is told you arrived, and the guard sees a confirmation screen.</p>' +
        '<h2 class="section-title">Privacy choices</h2>' +
        settingRow('chat', 'Let other alumni chat with me',
          'Verified alumni can find you by name and message you. Turn it off to disappear from chat search and stop receiving messages.', s.allow_chat);
      el.querySelector('#set-chat').onchange = function () { saveSetting({ allow_chat: this.checked }, this); };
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
      await api('/alumni/settings', { method: 'POST', body: body });
      toast('Privacy choice saved.');
      if ('allow_chat' in body) { chatEnabled = body.allow_chat; if (!chatEnabled) stopChatPolling(); }
    } catch (e) {
      input.checked = !input.checked;
      toast(e.message, 'error');
    }
  }

  // =====================================================================
  // SUPPORT
  // =====================================================================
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

  async function openTicket(id) {
    var el = $('#x-support');
    try {
      var d = await api('/alumni/support/' + id);
      var t = d.ticket;
      el.innerHTML =
        '<button type="button" class="button ghost btn-small" id="x-back">Back to all tickets</button>' +
        '<h2 class="section-title mt-4">' + esc(t.subject) + ' ' + statusChip(t.status) + '</h2>' +
        '<div class="tc-thread">' + d.messages.map(function (m) {
          var staff = m.sender_role === 'staff';
          return '<div class="tc-bubble ' + (staff ? 'them' : 'me') + '"><span class="who">' + (staff ? 'Alumni Affairs' : 'You') + '</span>' + esc(m.body) +
            '<time datetime="' + esc(m.created_at) + '">' + esc(new Date(m.created_at).toLocaleString()) + '</time></div>';
        }).join('') + '</div>' +
        (t.status === 'closed' ? '<p class="small">This ticket is closed. Open a new ticket if you need more help.</p>' :
          '<form id="x-reply"><div class="form-group"><label for="tk-reply">Your reply</label><textarea id="tk-reply" name="body" rows="3" required maxlength="4000"></textarea></div>' +
          '<button class="button primary btn-small" type="submit">Send reply</button></form>');
      $('#x-back').onclick = loadSupport;
      var f = $('#x-reply');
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

  function stopChatPolling() { if (pollTimer) { clearInterval(pollTimer); pollTimer = null; } }
  function nameParts(n) { var a = String(n || '').split(' '); return [a[0], a[a.length - 1]]; }
  function convButton(id, name, last, unread, active) {
    var p = nameParts(name);
    return '<button type="button" class="tc-conv' + (unread ? ' unread' : '') + '" data-id="' + id + '" data-name="' + esc(name) + '"' + (active ? ' aria-current="true"' : '') + '>' +
      '<span class="avatar" aria-hidden="true">' + esc(initials(p[0], p[1])) + '</span>' +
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
          '<div class="tc-chat-head" id="x-head"><button type="button" class="button ghost btn-small tc-chat-back" id="x-chatBack">Back</button><span id="x-headName">Messages</span></div>' +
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
        return convButton(p.id, p.first_name + ' ' + p.last_name, '', 0, false);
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
        return convButton(c.other_id, name, (c.last_mine ? 'You: ' : '') + c.last_body.slice(0, 60), c.unread, currentPartner && currentPartner.id === c.other_id);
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
    if (!append) box.innerHTML = '';
    if (!append && !msgs.length) box.innerHTML = emptyState('No messages yet', 'Write the first message below.');
    else if (append && msgs.length) { var e0 = box.querySelector('.tc-empty'); if (e0) e0.remove(); }
    msgs.forEach(function (m) {
      var d = document.createElement('div');
      d.className = 'tc-bubble ' + (m.mine ? 'me' : 'them');
      d.innerHTML = esc(m.body) + '<time datetime="' + esc(m.created_at) + '">' + new Date(m.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + '</time>';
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
    try {
      await api('/alumni/chat/thread/' + currentPartner.id, { method: 'POST', body: { body: text } });
      await pollChat();
    } catch (err) { input.value = text; toast(err.message, 'error'); }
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
