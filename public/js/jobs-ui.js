// Job offer helpers shared by the alumni and staff dashboards:
// the working-schedule line and the Google map side panel.
(function () {
  var DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

  // "08:00:00" -> "8:00 AM"
  function niceTime(t) {
    var m = /^(\d{1,2}):(\d{2})/.exec(String(t || ''));
    if (!m) return '';
    var h = Number(m[1]);
    return ((h % 12) || 12) + ':' + m[2] + ' ' + (h < 12 ? 'AM' : 'PM');
  }

  // ['Mon','Tue','Wed','Fri'] -> "Mon to Wed, Fri" (runs of days are joined)
  function dayRanges(days) {
    var idx = DAYS.map(function (d, i) { return (days || []).indexOf(d) !== -1 ? i : -1; }).filter(function (i) { return i >= 0; });
    var out = [], start = null;
    idx.forEach(function (i, k) {
      if (start === null) start = i;
      if (idx[k + 1] !== i + 1) {
        out.push(i - start >= 2 ? DAYS[start] + ' to ' + DAYS[i] : i === start ? DAYS[i] : DAYS[start] + ', ' + DAYS[i]);
        start = null;
      }
    });
    return out.join(', ');
  }

  // "Mon to Fri, 8:00 AM to 5:00 PM", or '' when nothing was given
  function workSchedule(j) {
    var days = dayRanges(j.work_days);
    var hours = j.work_start && j.work_end ? niceTime(j.work_start) + ' to ' + niceTime(j.work_end) : '';
    return [days, hours].filter(Boolean).join(', ');
  }

  // ---- Map side panel ----
  // Built on first use. Google is only contacted when someone opens a map,
  // so just viewing the job list sends nothing to Google.
  var panel = null, frame = null, returnTo = null, justOpened = false;
    function build() {
    panel = document.createElement('aside');
    panel.className = 'map-panel';
    panel.id = 'mapPanel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-labelledby', 'mapPanelTitle');
    panel.hidden = true;
    panel.innerHTML =
      '<div class="map-panel-head">' +
        '<div><h2 class="map-panel-title" id="mapPanelTitle"></h2><p class="map-panel-addr" id="mapPanelAddr"></p></div>' +
        '<button type="button" class="modal-close" id="mapPanelClose" aria-label="Close map">' +
          '<svg class="icon" aria-hidden="true"><use href="/img/icons.svg#x"/></svg></button>' +
      '</div>' +
      '<div class="map-panel-frame"></div>' +
      '<div class="map-panel-foot">' +
        '<a class="button secondary btn-small" id="mapPanelDir" target="_blank" rel="noopener noreferrer">Get directions</a>' +
        '<a class="link-button" id="mapPanelOpen" target="_blank" rel="noopener noreferrer">Open in Google Maps</a>' +
      '</div>';
    document.body.appendChild(panel);
    frame = panel.querySelector('.map-panel-frame');
    panel.querySelector('#mapPanelClose').addEventListener('click', closeMapPanel);
    panel.addEventListener('keydown', function (e) { if (e.key === 'Escape') { e.stopPropagation(); closeMapPanel(); } });
    // Clicking outside the panel closes it, so the map-open class on body
    // (which can freeze page scroll) is always cleaned up.
    document.addEventListener('click', function (e) {
      if (!panel || panel.hidden) return;
      // The click that opened the map also bubbles up to this listener.
      // Without this check, the panel would open and close in the same click.
      if (justOpened) return;
      if (!panel.contains(e.target)) closeMapPanel();
    });
  }

  function openMapPanel(query, title) {
    query = String(query || '').trim();
    if (!query) return;
    if (!panel) build();
    if (panel.hidden) returnTo = document.activeElement;
    var q = encodeURIComponent(query);
    panel.querySelector('#mapPanelTitle').textContent = title || 'Location';
    panel.querySelector('#mapPanelAddr').textContent = query;
    panel.querySelector('#mapPanelOpen').href = 'https://www.google.com/maps/search/?api=1&query=' + q;
    panel.querySelector('#mapPanelDir').href = 'https://www.google.com/maps/dir/?api=1&destination=' + q;
    // A fresh iframe each time, so the map always starts centred on the new pin.
    // Inside it people can drag, zoom and switch to satellite like normal Google Maps.
    frame.innerHTML = '';
    var f = document.createElement('iframe');
    f.title = 'Map of ' + (title || query);
    f.src = 'https://maps.google.com/maps?q=' + q + '&z=16&output=embed';
    f.setAttribute('allowfullscreen', '');
    f.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
    frame.appendChild(f);
    panel.hidden = false;
    // Ignore the outside-click check for the rest of this click, then turn it back on
    justOpened = true;
    setTimeout(function () { justOpened = false; }, 0);
    document.body.classList.add('map-open');
    panel.querySelector('#mapPanelClose').focus();
  }

  function closeMapPanel() {
    if (!panel || panel.hidden) return;
    panel.hidden = true;
    frame.innerHTML = '';
    document.body.classList.remove('map-open');
    if (returnTo && returnTo.focus) returnTo.focus();
  }

  window.workSchedule = workSchedule;
  window.openMapPanel = openMapPanel;
  window.closeMapPanel = closeMapPanel;
})();
