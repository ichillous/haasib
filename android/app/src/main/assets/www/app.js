/* Marginal — a bullet journal.
 *
 * One day at a time: tasks, events and notes captured in the order you think
 * of them. Everything lives on the device in local storage.
 */
(function () {
  'use strict';

  var STORE_KEY = 'marginal.store.v1';
  var VERSION = '1.0';

  var WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  var WDF = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  var MON = ['January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'];

  var GLYPH = { task: '•', event: '○', note: '–' };
  var DONE_GLYPH = '✕';

  var native = (typeof Android !== 'undefined') ? Android : null;

  /* ---------------------------------------------------------------
     Small helpers
     --------------------------------------------------------------- */

  function pad(n) { return String(n).padStart(2, '0'); }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function iso(y, m, d) { return y + '-' + pad(m) + '-' + pad(d); }
  function todayISO() { var d = new Date(); return iso(d.getFullYear(), d.getMonth() + 1, d.getDate()); }
  function parts(s) { return s.split('-').map(Number); }
  function dObj(s) { var p = parts(s); return new Date(p[0], p[1] - 1, p[2]); }
  function addDays(s, n) { var d = dObj(s); d.setDate(d.getDate() + n); return iso(d.getFullYear(), d.getMonth() + 1, d.getDate()); }
  function dow(s) { return dObj(s).getDay(); }
  function longLabel(s) { var p = parts(s); return WDF[dow(s)] + ', ' + MON[p[1] - 1] + ' ' + p[2]; }
  function shortDay(s) { var p = parts(s); return WD[dow(s)] + ' ' + MON[p[1] - 1] + ' ' + p[2]; }
  function monthKey(s) { var p = parts(s); return p[0] + '-' + pad(p[1]); }
  function monthLabel(k) { var p = k.split('-').map(Number); return MON[p[1] - 1] + ' ' + p[0]; }
  function addMonth(k, n) {
    var p = k.split('-').map(Number), y = p[0], m = p[1] + n;
    while (m < 1) { m += 12; y--; }
    while (m > 12) { m -= 12; y++; }
    return y + '-' + pad(m);
  }
  function timeLabel(t) { return t ? t.h + ':' + pad(t.m) + (t.mer === 'am' ? 'a' : 'p') : ''; }
  function timeSort(t) { if (!t) return -1; var h = t.h % 12; if (t.mer === 'pm') h += 12; return h * 60 + t.m; }

  function uid() {
    return 'e' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  function haptic(kind) { if (native && native.haptic) { try { native.haptic(kind); } catch (e) { } } }

  /* ---------------------------------------------------------------
     State
     --------------------------------------------------------------- */

  var S = {
    today: todayISO(),
    screen: 'onboarding',
    onbStep: 0,
    tab: 'today',
    selectedDate: todayISO(),
    monthCursor: monthKey(todayISO()),
    sheet: null,
    menuFor: null,
    search: null,
    toast: null,
    entries: [],
    settings: { variant: 'paper', theme: 'system', onboarded: false }
  };

  var undoFn = null;
  var toastTimer = null;
  var saveTimer = null;

  function load() {
    var raw;
    try { raw = localStorage.getItem(STORE_KEY); } catch (e) { return; }
    if (!raw) return;
    var data;
    try { data = JSON.parse(raw); } catch (e) { return; }
    if (!data || typeof data !== 'object') return;
    if (Array.isArray(data.entries)) S.entries = data.entries.filter(validEntry);
    if (data.settings && typeof data.settings === 'object') {
      var st = data.settings;
      if (['paper', 'minimal', 'editorial', 'nebula'].indexOf(st.variant) >= 0) S.settings.variant = st.variant;
      if (['light', 'dark', 'system'].indexOf(st.theme) >= 0) S.settings.theme = st.theme;
      S.settings.onboarded = !!st.onboarded;
    }
    if (S.settings.onboarded) S.screen = 'app';
  }

  function validEntry(e) {
    return e && typeof e.id === 'string'
      && ['task', 'event', 'note'].indexOf(e.type) >= 0
      && typeof e.text === 'string'
      && /^\d{4}-\d{2}-\d{2}$/.test(e.date || '');
  }

  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      try {
        localStorage.setItem(STORE_KEY, JSON.stringify({
          version: 1, entries: S.entries, settings: S.settings
        }));
      } catch (e) { /* storage full or blocked; the session still works */ }
    }, 120);
  }

  function saveNow() { clearTimeout(saveTimer); saveTimer = null;
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({
        version: 1, entries: S.entries, settings: S.settings
      }));
    } catch (e) { }
  }

  /* ---------------------------------------------------------------
     Theme
     --------------------------------------------------------------- */

  function resolvedTheme() {
    if (S.settings.theme !== 'system') return S.settings.theme;
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }

  function applyTheme() {
    var t = resolvedTheme();
    var v = S.settings.variant;
    var root = document.documentElement;
    root.setAttribute('data-theme', t);
    root.setAttribute('data-variant', v);
    // Nebula brings its own night sky whatever the system says.
    var lightBackground = (t === 'light' && v !== 'nebula');
    if (native && native.setBarIcons) { try { native.setBarIcons(lightBackground); } catch (e) { } }
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', v === 'nebula' ? '#05070e' : (t === 'dark' ? '#141310' : '#FBFAF6'));
  }

  /* ---------------------------------------------------------------
     Entry queries
     --------------------------------------------------------------- */

  function find(id) {
    for (var i = 0; i < S.entries.length; i++) if (S.entries[i].id === id) return S.entries[i];
    return null;
  }

  function forDay(date) {
    return S.entries.filter(function (e) { return e.date === date; });
  }

  // Open tasks left behind on earlier days.
  function carriedOver() {
    return S.entries.filter(function (e) {
      return e.type === 'task' && e.status === 'open' && e.date < S.today;
    }).sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
  }

  function countsByDate() {
    var m = {};
    S.entries.forEach(function (e) { m[e.date] = (m[e.date] || 0) + 1; });
    return m;
  }

  /* ---------------------------------------------------------------
     Mutations
     --------------------------------------------------------------- */

  function snapshot() { return S.entries.map(function (e) { return Object.assign({}, e); }); }

  function restore(snap) {
    S.entries = snap;
    save();
    render();
  }

  function setToast(msg, undo) {
    clearTimeout(toastTimer);
    undoFn = undo || null;
    S.toast = { msg: msg, undo: !!undo };
    toastTimer = setTimeout(function () {
      S.toast = null; undoFn = null; renderToast();
    }, undo ? 5000 : 2400);
    renderToast();
  }

  function complete(id) {
    var e = find(id); if (!e) return;
    var snap = snapshot();
    var nowDone = e.status !== 'done';
    e.status = nowDone ? 'done' : 'open';
    e.doneAt = nowDone ? Date.now() : null;
    haptic(nowDone ? 'confirm' : 'light');
    save();
    S.menuFor = null;
    render();
    setToast(nowDone ? 'Completed' : 'Marked open', function () { restore(snap); });
  }

  function drop(id) {
    var e = find(id); if (!e) return;
    var snap = snapshot();
    var nowDropped = e.status !== 'dropped';
    e.status = nowDropped ? 'dropped' : 'open';
    haptic('light');
    save();
    S.menuFor = null;
    render();
    setToast(nowDropped ? 'Dropped' : 'Restored', function () { restore(snap); });
  }

  function remove(id) {
    var snap = snapshot();
    S.entries = S.entries.filter(function (e) { return e.id !== id; });
    haptic('light');
    save();
    S.menuFor = null;
    render();
    setToast('Deleted', function () { restore(snap); });
  }

  function moveTo(id, date, what) {
    var e = find(id); if (!e) return;
    var snap = snapshot();
    e.date = date;
    e.status = 'open';
    haptic('light');
    save();
    S.menuFor = null;
    render();
    setToast('Moved to ' + what, function () { restore(snap); });
  }

  /* ---------------------------------------------------------------
     Composer
     --------------------------------------------------------------- */

  function openComposer(editId) {
    var e = editId ? find(editId) : null;
    S.sheet = e
      ? { editId: e.id, text: e.text, type: e.type, timeOn: !!e.time, time: e.time ? Object.assign({}, e.time) : { h: 9, m: 0, mer: 'am' } }
      : { editId: null, text: '', type: 'task', timeOn: false, time: defaultTime() };
    S.menuFor = null;
    render();
    setTimeout(function () {
      var i = document.querySelector('.draft-input');
      if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); }
    }, 60);
  }

  function defaultTime() {
    var d = new Date();
    var h = d.getHours();
    var mer = h >= 12 ? 'pm' : 'am';
    var h12 = h % 12; if (h12 === 0) h12 = 12;
    return { h: h12, m: Math.round(d.getMinutes() / 5) * 5 % 60, mer: mer };
  }

  function commitDraft() {
    var d = S.sheet; if (!d) return;
    var input = document.querySelector('.draft-input');
    var text = (input ? input.value : d.text).trim();
    if (!text) { S.sheet = null; render(); return; }

    var payload = {
      text: text,
      type: d.type,
      time: d.timeOn ? { h: d.time.h, m: d.time.m, mer: d.time.mer } : null
    };

    if (d.editId) {
      var e = find(d.editId);
      if (e) {
        var snap = snapshot();
        Object.assign(e, payload);
        S.sheet = null;
        save(); render();
        setToast('Saved', function () { restore(snap); });
      }
      return;
    }

    var entry = Object.assign({
      id: uid(), date: S.selectedDate, status: 'open', createdAt: Date.now()
    }, payload);
    S.entries.push(entry);
    S.sheet = null;
    S.tab = 'today';
    haptic('light');
    save(); render();
    setToast('Added', function () {
      S.entries = S.entries.filter(function (x) { return x.id !== entry.id; });
      save(); render();
    });
  }

  /* ---------------------------------------------------------------
     Rendering — rows
     --------------------------------------------------------------- */

  // A timed entry that follows an untimed one gets a breath of space,
  // which is what gives the daily log its rhythm.
  function withGaps(list) {
    return list.map(function (e, i) {
      var prev = list[i - 1];
      return { e: e, gap: !!(e.time && prev && !prev.time) };
    });
  }

  function rowHTML(e, opts) {
    opts = opts || {};
    var done = e.status === 'done';
    var dropped = e.status === 'dropped';
    var struck = done || dropped;
    var glyph = done ? DONE_GLYPH : (GLYPH[e.type] || GLYPH.task);
    var accent = e.type === 'event';
    var roleWord = e.type === 'task' ? 'Task' : e.type === 'event' ? 'Event' : 'Note';
    var statusWord = done ? 'complete' : dropped ? 'dropped' : 'incomplete';

    var cls = ['row'];
    if (struck) cls.push('struck');
    if (opts.gap) cls.push('gap');
    if (!opts.timeGutter) cls.push('no-gutter');
    if (opts.divider) cls.push('divider');

    var ctx = opts.showContext ? shortDay(e.date) : '';
    var t = opts.timeGutter && e.time ? timeLabel(e.time) : '';

    return '<div class="' + cls.join(' ') + '" data-row data-id="' + esc(e.id) + '">'
      + '<div class="row-time">' + esc(t) + '</div>'
      + '<button class="row-body" data-act="row-primary" data-id="' + esc(e.id) + '" '
      + 'aria-label="' + esc(roleWord + ', ' + statusWord + ': ' + e.text) + '">'
      + '<span class="row-glyph' + (accent ? ' accent' : '') + '">' + glyph + '</span>'
      + '<span class="row-text-wrap"><span class="row-text">' + esc(e.text) + '</span>'
      + (ctx ? '<span class="row-ctx">' + esc(ctx) + '</span>' : '')
      + '</span></button>'
      + (opts.showMore === false ? ''
        : '<button class="row-more" data-act="row-more" data-id="' + esc(e.id) + '" aria-label="More actions">⋯</button>')
      + '</div>';
  }

  /* ---------------------------------------------------------------
     Rendering — onboarding
     --------------------------------------------------------------- */

  function onboardingHTML() {
    var step = S.onbStep;
    var body;

    if (step === 0) {
      body = '<div class="onb-body">'
        + '<div class="onb-marks"><span>•</span><span class="ring">○</span><span>–</span></div>'
        + '<div class="onb-wordmark">Marginal</div>'
        + '<div class="onb-lede">One quiet place for your thoughts and to‑dos — a single daily stream you actually keep.</div>'
        + '</div>';
    } else if (step === 1) {
      body = '<div class="onb-body">'
        + '<div class="eyebrow">The language</div>'
        + '<div class="onb-title">Five marks, that’s all.</div>'
        + '<div class="legend">'
        + legendRow('', '•', 'Task', 'Something to do')
        + legendRow('ring', '○', 'Event', 'Something that happens')
        + legendRow('dash', '–', 'Note', 'A thought to keep')
        + legendRow('done', '✕', 'Done', 'Tap a task to complete')
        + legendRow('dropped', '•', 'Dropped', 'Let it go — it stops carrying forward', true)
        + '</div></div>';
    } else {
      body = '<div class="onb-body">'
        + '<div class="eyebrow">Make it yours</div>'
        + '<div class="onb-title">Pick a feel.</div>'
        + '<div class="feel-list">'
        + feelCard('paper', 'Paper', 'Handwritten, dot-grid, warm.')
        + feelCard('minimal', 'Minimal', 'Crisp hairlines, lots of air.')
        + feelCard('editorial', 'Editorial', 'Bold type, grouped on cards.')
        + feelCard('nebula', 'Nebula', 'Translucent glass, deep space. Dark by nature.')
        + '</div>'
        + '<div class="mode-row">'
        + modeBtn('light', '☀ Light') + modeBtn('dark', '☾ Dark') + modeBtn('system', 'System')
        + '</div></div>';
    }

    return '<div class="onb">' + body
      + '<div class="onb-foot">'
      + '<div class="dots">'
      + '<div class="dot' + (step === 0 ? ' on' : '') + '"></div>'
      + '<div class="dot' + (step === 1 ? ' on' : '') + '"></div>'
      + '<div class="dot' + (step === 2 ? ' on' : '') + '"></div>'
      + '</div>'
      + '<div class="onb-actions">'
      + '<button class="link-btn" data-act="onb-skip">Skip</button>'
      + '<button class="cta" data-act="onb-next">' + (step >= 2 ? 'Begin' : 'Next') + '</button>'
      + '</div></div></div>';
  }

  function legendRow(mod, mark, name, desc, struck) {
    return '<div class="legend-row">'
      + '<span class="legend-mark ' + mod + '">' + mark + '</span>'
      + '<div><div class="legend-name' + (struck ? ' struck' : '') + '">' + name + '</div>'
      + '<div class="legend-desc">' + desc + '</div></div></div>';
  }

  function feelCard(key, name, desc) {
    return '<button class="feel" data-act="set-variant" data-v="' + key + '" '
      + 'aria-pressed="' + (S.settings.variant === key) + '">'
      + '<div class="feel-name ' + key + '">' + name + '</div>'
      + '<div class="feel-desc">' + desc + '</div></button>';
  }

  function modeBtn(key, label) {
    return '<button class="mode" data-act="set-theme" data-v="' + key + '" '
      + 'aria-pressed="' + (S.settings.theme === key) + '">' + label + '</button>';
  }

  /* ---------------------------------------------------------------
     Rendering — Today
     --------------------------------------------------------------- */

  function todayHTML() {
    var isToday = S.selectedDate === S.today;
    var list = withGaps(forDay(S.selectedDate));
    var carried = carriedOver();

    // The eyebrow gets its own row so the Today pill can never crowd the arrows.
    var head = '<div class="day-head">'
      + '<div class="day-eyebrow-row"><div class="day-eyebrow">'
      + esc(monthLabel(monthKey(S.selectedDate)) + '  ·  Daily log') + '</div>'
      + (isToday ? '<div class="pill">Today</div>' : '') + '</div>'
      + '<div class="day-head-row">'
      + '<button class="day-date" data-act="jump-today" aria-label="Jump to today">'
      + esc(longLabel(S.selectedDate)) + '</button>'
      + '<div class="day-nav">'
      + '<button data-act="day-prev" aria-label="Previous day">‹</button>'
      + '<button data-act="day-next" aria-label="Next day">›</button>'
      + '</div></div></div>';

    var carriedBlock = '';
    if (isToday && carried.length) {
      carriedBlock = '<div class="carried">'
        + '<div class="section-head">'
        + '<div class="section-label">Carried over</div>'
        + '<div class="section-count">' + carried.length + '</div>'
        + '<div class="rule"></div></div>'
        + '<div class="carried-list">'
        + carried.map(function (e) {
          return rowHTML(e, { timeGutter: false, showContext: true });
        }).join('')
        + '</div></div>';
    }

    var body;
    if (list.length) {
      body = '<div class="log">' + list.map(function (r) {
        return rowHTML(r.e, { timeGutter: true, gap: r.gap });
      }).join('') + '</div>';
    } else {
      body = '<div class="empty">'
        + '<div class="empty-mark">•</div>'
        + '<div class="empty-title">A clean page.</div>'
        + '<div class="empty-text">Write your first task, event, or note for '
        + esc(shortDay(S.selectedDate)) + '.</div>'
        + '<button class="cta" data-act="fab">+ Add an entry</button>'
        + '</div>';
    }

    return '<div class="today">' + head + carriedBlock + body + '</div>';
  }

  /* ---------------------------------------------------------------
     Rendering — Journal
     --------------------------------------------------------------- */

  function journalHTML() {
    var notes = S.entries.filter(function (e) { return e.type === 'note'; });
    var byDay = {};
    notes.forEach(function (e) { (byDay[e.date] = byDay[e.date] || []).push(e); });
    var days = Object.keys(byDay).sort().reverse();

    var head = '<div class="eyebrow">' + esc('All notes  ·  ' + notes.length + ' kept') + '</div>'
      + '<div class="big-title">Journal</div>'
      + '<div class="page-lede">Every note you’ve kept, newest first.</div>';

    if (!days.length) {
      return '<div class="page">' + head + '<div class="empty">'
        + '<div class="empty-mark">–</div>'
        + '<div class="empty-title">Nothing kept yet.</div>'
        + '<div class="empty-text">Notes you write in the daily log gather here.</div>'
        + '</div></div>';
    }

    var body = days.map(function (d) {
      var rows = byDay[d];
      return '<div class="journal-day">'
        + '<button class="journal-day-head" data-act="open-day" data-d="' + d + '" '
        + 'aria-label="' + esc('Open ' + longLabel(d)) + '">'
        + '<div class="journal-day-name">' + esc(longLabel(d)) + '</div>'
        + (d === S.today ? '<div class="pill">Today</div>' : '')
        + '<div class="rule"></div>'
        + '<div class="journal-day-count">' + rows.length + '</div>'
        + '</button>'
        + '<div style="margin-top:6px">'
        + rows.map(function (e) { return rowHTML(e, { timeGutter: false }); }).join('')
        + '</div></div>';
    }).join('');

    return '<div class="page">' + head + '<div class="journal-days">' + body + '</div></div>';
  }

  /* ---------------------------------------------------------------
     Rendering — Calendar
     --------------------------------------------------------------- */

  function calendarHTML() {
    var k = S.monthCursor.split('-').map(Number);
    var y = k[0], m = k[1];
    var firstDow = new Date(y, m - 1, 1).getDay();
    var daysIn = new Date(y, m, 0).getDate();
    var counts = countsByDate();

    var cells = '';
    for (var i = 0; i < firstDow; i++) cells += '<div class="cal-cell blank"></div>';
    for (var d = 1; d <= daysIn; d++) {
      var date = iso(y, m, d);
      var has = !!counts[date];
      var cls = ['cal-cell'];
      if (has) cls.push('has');
      if (date === S.today) cls.push('is-today');
      if (date === S.selectedDate) cls.push('selected');
      cells += '<button class="' + cls.join(' ') + '" data-act="cal-day" data-d="' + date + '" '
        + 'aria-label="' + esc(longLabel(date) + (has ? ', has entries' : '')) + '">'
        + '<span class="cal-num">' + d + '</span><span class="cal-dot"></span></button>';
    }
    var trailing = (firstDow + daysIn) % 7;
    if (trailing) for (var j = trailing; j < 7; j++) cells += '<div class="cal-cell blank"></div>';

    var byDay = {};
    S.entries.forEach(function (e) { (byDay[e.date] = byDay[e.date] || []).push(e); });
    var recent = Object.keys(byDay).filter(function (dt) { return dt <= S.today; })
      .sort().reverse().slice(0, 3).map(function (dt) {
        var l = byDay[dt];
        var lead = l.filter(function (e) { return e.type === 'event'; })[0] || l[0];
        return '<button class="recent" data-act="cal-day" data-d="' + dt + '">'
          + '<div class="recent-col"><div class="recent-wd">' + WD[dow(dt)] + '</div>'
          + '<div class="recent-day">' + parts(dt)[2] + '</div></div>'
          + '<div class="recent-sum">' + esc(lead ? lead.text : '—') + '</div>'
          + '<div class="recent-count">' + l.length + '</div></button>';
      }).join('');

    return '<div class="page">'
      + '<div class="eyebrow">' + y + '</div>'
      + '<div class="big-title">' + MON[m - 1] + '</div>'
      + '<div class="cal-nav">'
      + '<button data-act="month-prev" aria-label="Previous month">‹</button>'
      + '<div class="spacer"></div>'
      + '<button data-act="month-next" aria-label="Next month">›</button>'
      + '</div>'
      + '<div class="cal-weekdays">' + ['S', 'M', 'T', 'W', 'T', 'F', 'S']
        .map(function (w) { return '<div>' + w + '</div>'; }).join('') + '</div>'
      + '<div class="cal-grid">' + cells + '</div>'
      + (recent ? '<div class="recent-list"><div class="section-label">Recently logged</div>' + recent + '</div>' : '')
      + '</div>';
  }

  /* ---------------------------------------------------------------
     Rendering — Settings
     --------------------------------------------------------------- */

  function settingsHTML() {
    var counts = { task: 0, event: 0, note: 0 };
    S.entries.forEach(function (e) { counts[e.type]++; });

    return '<div class="page">'
      + '<div class="eyebrow">Marginal</div>'
      + '<div class="big-title">Settings</div>'

      + '<div class="set-group"><div class="section-label">Feel</div>'
      + '<div class="feel-list" style="margin-top:10px">'
      + feelCard('paper', 'Paper', 'Handwritten, dot-grid, warm.')
      + feelCard('minimal', 'Minimal', 'Crisp hairlines, lots of air.')
      + feelCard('editorial', 'Editorial', 'Bold type, grouped on cards.')
      + feelCard('nebula', 'Nebula', 'Translucent glass, deep space. Dark by nature.')
      + '</div></div>'

      + '<div class="set-group"><div class="section-label">Appearance</div>'
      + '<div class="seg">'
      + '<button data-act="set-theme" data-v="light" aria-pressed="' + (S.settings.theme === 'light') + '">Light</button>'
      + '<button data-act="set-theme" data-v="dark" aria-pressed="' + (S.settings.theme === 'dark') + '">Dark</button>'
      + '<button data-act="set-theme" data-v="system" aria-pressed="' + (S.settings.theme === 'system') + '">System</button>'
      + '</div></div>'

      + '<div class="set-group"><div class="section-label">Your journal</div>'
      + '<div class="set-rows">'
      + '<button class="set-row" data-act="export"><span>Export a backup'
      + '<span class="set-sub">' + S.entries.length + ' entries · '
      + counts.task + ' tasks, ' + counts.event + ' events, ' + counts.note + ' notes</span></span></button>'
      + '<button class="set-row" data-act="import"><span>Restore from a backup'
      + '<span class="set-sub">Merges entries you don’t already have</span></span></button>'
      + (S.entries.length === 0
        ? '<button class="set-row" data-act="sample"><span>Load sample entries'
        + '<span class="set-sub">See what a full week looks like</span></span></button>' : '')
      + '<button class="set-row danger" data-act="wipe"><span>Delete everything'
      + '<span class="set-sub">Erases every entry on this device</span></span></button>'
      + '</div></div>'

      + '<div class="about">Marginal ' + VERSION + '<br>Your journal never leaves this device.</div>'
      + '</div>';
  }

  /* ---------------------------------------------------------------
     Rendering — shell
     --------------------------------------------------------------- */

  var app, layers, searchRoot, toastRoot;

  function tabIcon(name) {
    if (name === 'today') {
      return '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7">'
        + '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="2.3" fill="currentColor" stroke="none"/></svg>';
    }
    if (name === 'journal') {
      return '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" '
        + 'stroke-linecap="round" stroke-linejoin="round">'
        + '<path d="M5.5 5.2a1.7 1.7 0 0 1 1.7-1.7H18a1 1 0 0 1 1 1v13.7H7.2a1.7 1.7 0 0 0-1.7 1.7z"/>'
        + '<line x1="9" y1="8.6" x2="15.2" y2="8.6"/><line x1="9" y1="12.2" x2="13" y2="12.2"/></svg>';
    }
    return '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7">'
      + '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><line x1="3.5" y1="9.5" x2="20.5" y2="9.5"/>'
      + '<line x1="9" y1="9.5" x2="9" y2="19.5"/><line x1="14.5" y1="9.5" x2="14.5" y2="19.5"/></svg>';
  }

  function tabButton(name, label) {
    return '<button class="tab" data-act="tab" data-v="' + name + '" role="tab" '
      + 'aria-selected="' + (S.tab === name) + '" aria-label="' + label + '">'
      + tabIcon(name) + '<span>' + label + '</span></button>';
  }

  function appHTML() {
    var content = S.tab === 'today' ? todayHTML()
      : S.tab === 'journal' ? journalHTML()
        : S.tab === 'calendar' ? calendarHTML()
          : settingsHTML();

    return '<div class="head">'
      + '<div class="wordmark">Marginal</div>'
      + '<div class="head-actions">'
      + '<button class="icon-btn" data-act="search-open" aria-label="Search">'
      + '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">'
      + '<circle cx="11" cy="11" r="7"/><line x1="16.2" y1="16.2" x2="21" y2="21"/></svg></button>'
      + '<button class="icon-btn" data-act="tab" data-v="settings" aria-label="Settings">'
      + '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7">'
      + '<circle cx="12" cy="12" r="3.2"/>'
      + '<path d="M19.4 13.5a7.9 7.9 0 0 0 0-3l1.7-1.3-1.8-3.1-2 .8a7.7 7.7 0 0 0-2.6-1.5L14.4 3h-3.6l-.3 2.4a7.7 7.7 0 0 0-2.6 1.5l-2-.8-1.8 3.1 1.7 1.3a7.9 7.9 0 0 0 0 3l-1.7 1.3 1.8 3.1 2-.8a7.7 7.7 0 0 0 2.6 1.5l.3 2.4h3.6l.3-2.4a7.7 7.7 0 0 0 2.6-1.5l2 .8 1.8-3.1z"/>'
      + '</svg></button>'
      + '</div></div>'
      + '<div class="scroll" data-scroll>' + content + '</div>'
      + (S.tab === 'settings' ? '' : '<button class="fab" data-act="fab" aria-label="New entry">+</button>')
      + '<div class="tabs" role="tablist">'
      + tabButton('today', 'Today') + tabButton('journal', 'Journal') + tabButton('calendar', 'Calendar')
      + '</div>';
  }

  /* ---------------------------------------------------------------
     Rendering — overlays
     --------------------------------------------------------------- */

  function sheetHTML() {
    var d = S.sheet;
    var editing = !!d.editId;
    var target = editing ? (find(d.editId) || {}).date : S.selectedDate;
    var isToday = target === S.today;
    var cta = editing ? 'Save changes' : (isToday ? 'Add to today' : 'Add to ' + shortDay(target));

    return '<div class="overlay">'
      + '<div class="scrim" data-act="sheet-close"></div>'
      + '<div class="sheet" role="dialog" aria-label="' + (editing ? 'Edit entry' : 'New entry') + '">'
      + '<div class="grabber"></div>'
      + '<div class="sheet-head"><div class="sheet-title">' + (editing ? 'Edit entry' : 'New entry') + '</div>'
      + '<div class="sheet-day">' + esc(shortDay(target)) + '</div></div>'
      + '<input class="draft-input" type="text" value="' + esc(d.text) + '" '
      + 'placeholder="What’s on your mind?" enterkeyhint="done" autocomplete="off" '
      + 'autocapitalize="sentences" spellcheck="true" aria-label="Entry text">'
      + '<div class="chip-row">'
      + typeChip('task', '•', 'Task') + typeChip('event', '○', 'Event') + typeChip('note', '–', 'Note')
      + '</div>'
      + '<div class="chip-row">'
      + '<button class="chip time-chip" data-act="time-toggle" aria-pressed="' + d.timeOn + '">'
      + '<span class="mark">◷</span> <span class="time-chip-label">'
      + (d.timeOn ? esc(timeLabel(d.time)) : 'Add a time') + '</span></button>'
      + '</div>'
      + '<div class="time-row' + (d.timeOn ? ' on' : '') + '">'
      + '<select data-act="time-h" aria-label="Hour">'
      + [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(function (h) {
        return '<option value="' + h + '"' + (h === d.time.h ? ' selected' : '') + '>' + h + '</option>';
      }).join('') + '</select>'
      + '<span class="time-colon">:</span>'
      + '<select data-act="time-m" aria-label="Minute">'
      + ['00', '05', '10', '15', '20', '25', '30', '35', '40', '45', '50', '55'].map(function (m) {
        return '<option value="' + Number(m) + '"' + (Number(m) === d.time.m ? ' selected' : '') + '>' + m + '</option>';
      }).join('') + '</select>'
      + '<div class="mer">'
      + '<button data-act="time-mer" data-v="am" aria-pressed="' + (d.time.mer === 'am') + '">AM</button>'
      + '<button data-act="time-mer" data-v="pm" aria-pressed="' + (d.time.mer === 'pm') + '">PM</button>'
      + '</div></div>'
      + '<button class="sheet-cta" data-act="sheet-save">' + esc(cta) + '</button>'
      + '</div></div>';
  }

  function typeChip(key, mark, label) {
    return '<button class="chip type-chip" data-act="draft-type" data-v="' + key + '" '
      + 'aria-pressed="' + (S.sheet.type === key) + '">'
      + '<span class="mark">' + mark + '</span> ' + label + '</button>';
  }

  function menuHTML() {
    var e = find(S.menuFor);
    if (!e) return '';
    var items = [];
    if (e.type === 'task') {
      items.push(item('complete', DONE_GLYPH, e.status === 'done' ? 'Mark as open' : 'Complete'));
    }
    items.push(item('edit', '✎', 'Edit'));
    if (e.type === 'task') {
      items.push(item('drop', e.status === 'dropped' ? '↺' : '⊘',
        e.status === 'dropped' ? 'Restore' : 'Drop'));
    }
    if (e.date !== S.today) items.push(item('move-today', '→', 'Move to today'));
    if (e.date !== addDays(S.today, 1)) items.push(item('move-tomorrow', '⇢', 'Move to tomorrow'));
    items.push(item('delete', '✕', 'Delete', true));

    return '<div class="overlay">'
      + '<div class="scrim" data-act="menu-close"></div>'
      + '<div class="sheet" role="dialog" aria-label="Entry actions" style="padding-left:14px;padding-right:14px">'
      + '<div class="grabber"></div>'
      + '<div class="menu-title">' + esc(e.text) + '</div>'
      + items.join('') + '</div></div>';
  }

  function item(act, mark, label, danger) {
    return '<button class="menu-item' + (danger ? ' danger' : '') + '" data-act="menu-' + act + '">'
      + '<span class="mark">' + mark + '</span><span>' + label + '</span></button>';
  }

  function searchHTML() {
    var f = S.search;
    var chips = [
      ['All', f.type === 'all' && f.status === 'all', 'all'],
      ['Tasks', f.type === 'task', 'task'],
      ['Events', f.type === 'event', 'event'],
      ['Notes', f.type === 'note', 'note'],
      ['Open', f.status === 'open', 'open'],
      ['Done', f.status === 'done', 'done']
    ].map(function (c) {
      return '<button class="chip" data-act="filter" data-v="' + c[2] + '" aria-pressed="' + c[1] + '">' + c[0] + '</button>';
    }).join('');

    return '<div class="search-screen">'
      + '<div class="search-bar"><div class="search-field">'
      + '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="var(--faint)" stroke-width="1.9">'
      + '<circle cx="11" cy="11" r="7"/><line x1="16.2" y1="16.2" x2="21" y2="21"/></svg>'
      + '<input type="search" value="' + esc(f.q) + '" placeholder="Search all entries" '
      + 'enterkeyhint="search" autocomplete="off" aria-label="Search entries">'
      + '</div><button class="search-done" data-act="search-close">Done</button></div>'
      + '<div class="search-filters" data-scroll>' + chips + '</div>'
      + '<div class="search-results" data-scroll>' + searchResultsHTML() + '</div>'
      + '</div>';
  }

  function searchResultsHTML() {
    var f = S.search;
    var q = (f.q || '').toLowerCase().trim();
    var hits = S.entries.filter(function (e) {
      if (q && e.text.toLowerCase().indexOf(q) < 0) return false;
      if (f.type !== 'all' && e.type !== f.type) return false;
      if (f.status !== 'all' && e.status !== f.status) return false;
      return true;
    }).sort(function (a, b) {
      if (a.date !== b.date) return a.date < b.date ? 1 : -1;
      return timeSort(b.time) - timeSort(a.time);
    }).slice(0, 80);

    if (!hits.length) {
      var touched = q || f.type !== 'all' || f.status !== 'all';
      return '<div class="search-empty">' + (touched ? 'No matches.' : 'Search across every day.') + '</div>';
    }
    return hits.map(function (e) {
      return rowHTML(e, { timeGutter: false, showMore: false, showContext: true, divider: true });
    }).join('');
  }

  function toastHTML() {
    if (!S.toast) return '';
    return '<div class="toast" role="status"><div class="toast-msg">' + esc(S.toast.msg) + '</div>'
      + (S.toast.undo ? '<button class="toast-undo" data-act="undo">Undo</button>' : '') + '</div>';
  }

  /* ---------------------------------------------------------------
     Render orchestration
     --------------------------------------------------------------- */

  var lastTab = null;

  function render() {
    var scroller = app.querySelector('.scroll');
    var keepScroll = (scroller && S.tab === lastTab) ? scroller.scrollTop : 0;

    app.innerHTML = S.screen === 'onboarding' ? onboardingHTML() : appHTML();
    lastTab = S.screen === 'onboarding' ? null : S.tab;

    var next = app.querySelector('.scroll');
    if (next && keepScroll) next.scrollTop = keepScroll;

    layers.innerHTML = S.sheet ? sheetHTML() : (S.menuFor ? menuHTML() : '');
    renderSearch();
    renderToast();
    applyTheme();
  }

  function renderSearch() {
    if (!S.search) { searchRoot.innerHTML = ''; return; }
    if (!searchRoot.firstChild) {
      searchRoot.innerHTML = searchHTML();
      var input = searchRoot.querySelector('input');
      if (input) {
        input.addEventListener('input', function () {
          S.search.q = input.value;
          searchRoot.querySelector('.search-results').innerHTML = searchResultsHTML();
        });
        setTimeout(function () { input.focus(); }, 80);
      }
    }
  }

  function renderToast() {
    toastRoot.innerHTML = toastHTML();
    document.body.classList.toggle('has-toast', !!S.toast);
  }

  /* ---------------------------------------------------------------
     Actions
     --------------------------------------------------------------- */

  function go(tab) {
    S.tab = tab;
    render();
    var s = app.querySelector('.scroll');
    if (s) s.scrollTop = 0;
  }

  var ACTIONS = {
    'onb-next': function () {
      if (S.onbStep >= 2) { finishOnboarding(); }
      else { S.onbStep++; render(); }
    },
    'onb-skip': finishOnboarding,

    'set-variant': function (el) {
      S.settings.variant = el.dataset.v;
      save(); render();
    },
    'set-theme': function (el) {
      S.settings.theme = el.dataset.v;
      save(); render();
    },

    'tab': function (el) { go(el.dataset.v); },
    'search-open': function () { S.search = { q: '', type: 'all', status: 'all' }; render(); },
    'search-close': function () { S.search = null; render(); },

    'jump-today': function () {
      S.selectedDate = S.today;
      S.monthCursor = monthKey(S.today);
      render();
    },
    'day-prev': function () { S.selectedDate = addDays(S.selectedDate, -1); render(); },
    'day-next': function () { S.selectedDate = addDays(S.selectedDate, 1); render(); },
    'month-prev': function () { S.monthCursor = addMonth(S.monthCursor, -1); render(); },
    'month-next': function () { S.monthCursor = addMonth(S.monthCursor, 1); render(); },
    'cal-day': function (el) {
      S.selectedDate = el.dataset.d;
      S.monthCursor = monthKey(S.selectedDate);
      go('today');
    },
    'open-day': function (el) {
      S.selectedDate = el.dataset.d;
      S.monthCursor = monthKey(S.selectedDate);
      go('today');
    },

    'fab': function () { openComposer(null); },

    'row-primary': function (el) {
      var e = find(el.dataset.id);
      if (!e) return;
      if (e.type === 'task') complete(e.id);
      else { S.menuFor = e.id; render(); }
    },
    'row-more': function (el) { S.menuFor = el.dataset.id; render(); },

    'menu-close': function () { S.menuFor = null; render(); },
    'menu-complete': function () { complete(S.menuFor); },
    'menu-edit': function () { openComposer(S.menuFor); },
    'menu-drop': function () { drop(S.menuFor); },
    'menu-delete': function () { remove(S.menuFor); },
    'menu-move-today': function () { moveTo(S.menuFor, S.today, 'today'); },
    'menu-move-tomorrow': function () { moveTo(S.menuFor, addDays(S.today, 1), 'tomorrow'); },

    'sheet-close': function () { S.sheet = null; render(); },
    'sheet-save': commitDraft,
    'draft-type': function (el) {
      S.sheet.type = el.dataset.v;
      layers.querySelectorAll('.type-chip').forEach(function (c) {
        c.setAttribute('aria-pressed', String(c.dataset.v === S.sheet.type));
      });
    },
    'time-toggle': function (el) {
      S.sheet.timeOn = !S.sheet.timeOn;
      el.setAttribute('aria-pressed', String(S.sheet.timeOn));
      layers.querySelector('.time-row').classList.toggle('on', S.sheet.timeOn);
      updateTimeLabel();
    },
    'time-mer': function (el) {
      S.sheet.time.mer = el.dataset.v;
      layers.querySelectorAll('.mer button').forEach(function (b) {
        b.setAttribute('aria-pressed', String(b.dataset.v === S.sheet.time.mer));
      });
      updateTimeLabel();
    },

    'filter': function (el) {
      var v = el.dataset.v;
      var f = S.search;
      if (v === 'all') { f.type = 'all'; f.status = 'all'; }
      else if (v === 'open' || v === 'done') { f.status = f.status === v ? 'all' : v; }
      else { f.type = f.type === v ? 'all' : v; }
      searchRoot.innerHTML = '';
      renderSearch();
    },

    'undo': function () {
      if (undoFn) undoFn();
      undoFn = null;
      clearTimeout(toastTimer);
      S.toast = null;
      renderToast();
    },

    'export': function () {
      var payload = JSON.stringify({
        app: 'Marginal', version: 1, exportedAt: new Date().toISOString(), entries: S.entries
      }, null, 2);
      if (native && native.exportJournal) { native.exportJournal(payload); }
      else { downloadInBrowser(payload); }
    },
    'import': function () {
      if (native && native.importJournal) native.importJournal();
      else setToast('Restoring backups needs the app');
    },
    'sample': function () {
      S.entries = sampleEntries();
      save(); render();
      setToast('Sample entries loaded');
    },
    'wipe': function () {
      if (!S.entries.length) { setToast('Nothing to delete'); return; }
      var snap = snapshot();
      S.entries = [];
      save(); render();
      setToast('Everything deleted', function () { restore(snap); });
    }
  };

  function updateTimeLabel() {
    var l = layers.querySelector('.time-chip-label');
    if (l) l.textContent = S.sheet.timeOn ? timeLabel(S.sheet.time) : 'Add a time';
  }

  function finishOnboarding() {
    S.settings.onboarded = true;
    S.screen = 'app';
    S.tab = 'today';
    save(); render();
  }

  function downloadInBrowser(text) {
    var blob = new Blob([text], { type: 'application/json' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'marginal-' + S.today + '.json';
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  }

  /* ---------------------------------------------------------------
     Input wiring
     --------------------------------------------------------------- */

  var lpTimer = null, lpFired = false, lpRow = null;

  function bind() {
    document.addEventListener('click', function (ev) {
      var el = ev.target.closest('[data-act]');
      if (!el) return;
      var act = el.dataset.act;
      if (lpFired && (act === 'row-primary' || act === 'row-more')) { lpFired = false; return; }
      var fn = ACTIONS[act];
      if (fn) { ev.preventDefault(); fn(el, ev); }
    });

    // Long press anywhere on a row opens its actions.
    document.addEventListener('pointerdown', function (ev) {
      var row = ev.target.closest('[data-row]');
      if (!row) return;
      lpFired = false;
      lpRow = row;
      row.classList.add('pressing');
      clearTimeout(lpTimer);
      lpTimer = setTimeout(function () {
        lpFired = true;
        row.classList.remove('pressing');
        haptic('heavy');
        S.menuFor = row.dataset.id;
        render();
      }, 480);
    }, { passive: true });

    ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (t) {
      document.addEventListener(t, function () {
        clearTimeout(lpTimer);
        if (lpRow) { lpRow.classList.remove('pressing'); lpRow = null; }
      }, { passive: true });
    });
    document.addEventListener('pointermove', function () {
      clearTimeout(lpTimer);
      if (lpRow) { lpRow.classList.remove('pressing'); lpRow = null; }
    }, { passive: true });

    // Selects inside the composer
    layers.addEventListener('change', function (ev) {
      var el = ev.target;
      if (!S.sheet || !el.dataset.act) return;
      if (el.dataset.act === 'time-h') S.sheet.time.h = Number(el.value);
      if (el.dataset.act === 'time-m') S.sheet.time.m = Number(el.value);
      updateTimeLabel();
    });

    // Enter in the composer commits
    layers.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter' && ev.target.classList.contains('draft-input')) {
        ev.preventDefault();
        commitDraft();
      }
    });

    if (window.matchMedia) {
      var mq = window.matchMedia('(prefers-color-scheme: dark)');
      var onChange = function () { if (S.settings.theme === 'system') render(); };
      if (mq.addEventListener) mq.addEventListener('change', onChange);
      else if (mq.addListener) mq.addListener(onChange);
    }

    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') rollDate();
      else saveNow();
    });
    window.addEventListener('pagehide', saveNow);
  }

  // Past midnight the journal should be looking at the new day.
  function rollDate() {
    var t = todayISO();
    if (t === S.today) return;
    var wasOnToday = S.selectedDate === S.today;
    S.today = t;
    if (wasOnToday) { S.selectedDate = t; S.monthCursor = monthKey(t); }
    render();
  }

  /* ---------------------------------------------------------------
     The shell talks to the page through these
     --------------------------------------------------------------- */

  window.__marginalInsets = function (top, bottom, kb) {
    var r = document.documentElement.style;
    r.setProperty('--sat', top + 'px');
    r.setProperty('--sab', bottom + 'px');
    r.setProperty('--kb', kb + 'px');
  };

  window.__marginalSystemTheme = function () {
    if (S.settings.theme === 'system') applyTheme();
  };

  window.__marginalToast = function (msg) { setToast(msg); };

  window.__marginalBack = function () {
    if (S.search) { S.search = null; render(); return true; }
    if (S.sheet) { S.sheet = null; render(); return true; }
    if (S.menuFor) { S.menuFor = null; render(); return true; }
    if (S.screen === 'onboarding') return false;
    if (S.tab !== 'today') { go('today'); return true; }
    if (S.selectedDate !== S.today) {
      S.selectedDate = S.today;
      S.monthCursor = monthKey(S.today);
      render();
      return true;
    }
    return false;
  };

  window.__marginalImport = function (text) {
    var data;
    try { data = JSON.parse(text); } catch (e) { setToast('That file isn’t a Marginal backup'); return; }
    var incoming = data && Array.isArray(data.entries) ? data.entries.filter(validEntry) : null;
    if (!incoming) { setToast('That file isn’t a Marginal backup'); return; }

    var snap = snapshot();
    var seen = {};
    S.entries.forEach(function (e) { seen[e.id] = true; });
    var added = 0;
    incoming.forEach(function (e) {
      if (seen[e.id]) return;
      seen[e.id] = true;
      S.entries.push({
        id: e.id, type: e.type, text: e.text, date: e.date,
        status: ['open', 'done', 'dropped'].indexOf(e.status) >= 0 ? e.status : 'open',
        time: e.time && typeof e.time.h === 'number' ? { h: e.time.h, m: e.time.m || 0, mer: e.time.mer === 'pm' ? 'pm' : 'am' } : null,
        createdAt: e.createdAt || Date.now()
      });
      added++;
    });
    save(); render();
    setToast(added ? 'Restored ' + added + ' ' + (added === 1 ? 'entry' : 'entries') : 'Already up to date',
      added ? function () { restore(snap); } : null);
  };

  /* ---------------------------------------------------------------
     Sample entries, laid out relative to today
     --------------------------------------------------------------- */

  function sampleEntries() {
    var rel = function (n) { return addDays(S.today, n); };
    var t = function (h, m, mer) { return { h: h, m: m, mer: mer }; };
    var out = [];
    var add = function (type, text, day, extra) {
      out.push(Object.assign({
        id: uid(), type: type, text: text, date: rel(day),
        status: 'open', time: null, createdAt: Date.now() + out.length
      }, extra || {}));
    };

    add('note', 'Started keeping this properly. Two lines a day is enough.', -20);
    add('note', 'The quiet hour before anyone is awake is the only one that works.', -14);
    add('note', 'Said no to the Thursday thing. No regret so far.', -10);
    add('note', 'Inbox felt lighter today', -6);
    add('task', 'Back up the photo library', -6, { status: 'done' });
    add('event', 'Coffee with Dana', -5, { time: t(10, 0, 'am') });
    add('task', 'Send the deck to Marco', -5, { status: 'done' });
    add('task', 'Book the retreat tickets', -3);
    add('task', 'Call Bob about the invoices', -3);
    add('task', 'Email Samantha the receipts', -3, { status: 'done' });
    add('event', 'Morning run', -3, { time: t(9, 30, 'am') });
    add('note', 'Felt scattered all afternoon', -3);
    add('task', 'Reorganize the garage', -3, { status: 'dropped' });
    add('task', 'Write the web copy', -2);
    add('task', 'Akira / new bike specs', -2, { status: 'done' });
    add('event', 'Dinner with Niclas', -2, { time: t(7, 15, 'pm') });
    add('note', 'So good to see old friends', -2);
    add('task', 'Finish the web copy draft', 0);
    add('event', 'Team sync', 0, { time: t(9, 0, 'am') });
    add('note', 'Ship the beta by Friday', 0);
    add('task', 'Stand-up notes to the team', 0, { status: 'done' });
    add('task', 'Review the Q3 plan', 0, { time: t(2, 0, 'pm') });
    add('event', 'Dentist', 0, { time: t(4, 30, 'pm') });
    add('task', 'Send invoices to accounting', 2);
    return out;
  }

  /* ---------------------------------------------------------------
     Boot
     --------------------------------------------------------------- */

  function boot() {
    app = document.getElementById('app');
    layers = document.getElementById('layers');
    searchRoot = document.getElementById('search-root');
    toastRoot = document.getElementById('toast-root');
    load();
    applyTheme();
    bind();
    render();
    document.body.classList.add('ready');
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
