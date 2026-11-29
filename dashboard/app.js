// Launch Radar page: renders window.RADAR (written by main.ts beside this page).
// No fetch, no imports, no network: the board, the filters and every detail view
// are built from the one data script.
(function () {
  'use strict';
  var D = window.RADAR;
  var app = document.getElementById('app');
  if (!D || !D.rows) { app.innerHTML = '<p class="empty">No radar data: run the entry program first.</p>'; return; }

  var state = { q: '', category: '', chain: '', watch: false, min: 0, sort: 'rank', dir: 1 };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmtUsd(n) {
    if (n == null) return '—';
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + n;
  }
  function fmtPct(n) { return n == null ? '—' : (n > 0 ? '+' : '') + (Math.round(n * 10) / 10) + '%'; }
  function fmtAge(days) {
    if (days == null) return 'unlisted date';
    if (days < 60) return days + 'd';
    if (days < 730) return Math.round(days / 30.4) + ' mo';
    return (Math.round(days / 36.5) / 10) + ' yrs';
  }
  function pctClass(n) { return n == null ? '' : n > 0 ? 'up' : n < 0 ? 'down' : ''; }

  var categories = [], chains = [], seenC = {}, seenH = {};
  D.rows.forEach(function (r) {
    if (r.category && !seenC[r.category]) { seenC[r.category] = 1; categories.push(r.category); }
    r.chains.forEach(function (c) { if (!seenH[c]) { seenH[c] = 1; chains.push(c); } });
  });
  categories.sort(); chains.sort();

  function visibleRows() {
    var q = state.q.trim().toLowerCase();
    return D.rows.filter(function (r) {
      if (state.watch && !r.on_watchlist) return false;
      if (state.category && r.category !== state.category) return false;
      if (state.chain && r.chains.indexOf(state.chain) < 0) return false;
      if (state.min && r.implied_value_usd < state.min) return false;
      if (q && r.name.toLowerCase().indexOf(q) < 0 && r.slug.indexOf(q) < 0) return false;
      return true;
    });
  }
  function sorted(rows) {
    var k = state.sort, dir = state.dir;
    var val = {
      rank: function (r) { return r.rank; }, name: function (r) { return r.name.toLowerCase(); },
      tvl: function (r) { return r.tvl_usd; }, change: function (r) { return r.change_7d == null ? -1e9 : r.change_7d; },
      age: function (r) { return r.age_days == null ? -1 : r.age_days; },
      value: function (r) { return r.implied_value_usd; }
    }[k];
    return rows.slice().sort(function (a, b) {
      var x = val(a), y = val(b);
      return (x < y ? -1 : x > y ? 1 : a.rank - b.rank) * dir;
    });
  }

  function headerHtml() {
    return '<h1>Launch Radar <span class="dot">●</span></h1>' +
      '<p class="sub">Protocols that record no token yet, ranked by what a launch would plausibly be worth — ' +
      'and the farm plan for each. The watchlist is the floor, not the ceiling: the board also carries early protocols below it.</p>' +
      '<p class="meta">Snapshot as of ' + esc(D.as_of) + ' · ' + D.board_size + ' ranked (' + D.watchlist_size +
      ' watchlist, ' + D.early_size + ' early) · Source: ' + esc(D.source) + '</p>' +
      '<div class="model"><b>The model (peer-multiple-1).</b> Implied value = TVL × <b>peer multiple</b> × momentum × track record × reach. ' +
      'The peer multiple is the median market-cap/TVL of the traded protocols in the same category, read from this snapshot ' +
      '(global median ×' + D.peer_global.toFixed(2) + ' where a category has too few traded peers). Momentum moves it with the 7-day TVL change, ' +
      'track record with the years since listing, reach with the chains it runs on. <span class="fx">No protocol is scored by name.</span></div>';
  }

  function controlsHtml() {
    function opts(list, cur, allLabel) {
      var s = '<option value="">' + allLabel + '</option>';
      list.forEach(function (v) { s += '<option value="' + esc(v) + '"' + (v === cur ? ' selected' : '') + '>' + esc(v) + '</option>'; });
      return s;
    }
    var mins = [[0, 'Any value'], [1e6, '$1M+'], [1e7, '$10M+'], [5e7, '$50M+'], [1e8, '$100M+'], [5e8, '$500M+']];
    var mo = mins.map(function (m) { return '<option value="' + m[0] + '"' + (state.min === m[0] ? ' selected' : '') + '>' + m[1] + '</option>'; }).join('');
    return '<div class="controls">' +
      '<input type="search" id="q" placeholder="Search name or slug…" value="' + esc(state.q) + '">' +
      '<select id="fcat">' + opts(categories, state.category, 'All categories') + '</select>' +
      '<select id="fchain">' + opts(chains, state.chain, 'All chains') + '</select>' +
      '<select id="fmin">' + mo + '</select>' +
      '<label><input type="checkbox" id="fwatch"' + (state.watch ? ' checked' : '') + '> Watchlist only</label>' +
      '</div>';
  }

  function th(key, label) {
    var arrow = state.sort === key ? (state.dir === 1 ? ' ↑' : ' ↓') : '';
    return '<th data-sort="' + key + '">' + label + arrow + '</th>';
  }

  function boardHtml() {
    var rows = sorted(visibleRows());
    var body = rows.map(function (r) {
      return '<tr data-slug="' + esc(r.slug) + '"><td class="num">' + r.rank + '</td>' +
        '<td class="name">' + esc(r.name) + (r.on_watchlist ? '<span class="tag">watchlist</span>' : '<span class="tag early">early</span>') +
        '<span class="slug">' + esc(r.slug) + '</span></td>' +
        '<td>' + esc(r.category || '—') + '</td><td>' + esc(r.chains.slice(0, 2).join(', ') || '—') + '</td>' +
        '<td class="num">' + fmtUsd(r.tvl_usd) + '</td>' +
        '<td class="num ' + pctClass(r.change_7d) + '">' + fmtPct(r.change_7d) + '</td>' +
        '<td class="num">' + fmtAge(r.age_days) + '</td>' +
        '<td class="num">×' + r.model.peer_multiple.toFixed(2) + '</td>' +
        '<td class="num"><b>' + fmtUsd(r.implied_value_usd) + '</b></td></tr>';
    }).join('');
    var live = D.live.slice(0, 8).map(function (r) {
      return '<span>' + esc(r.name) + ' ' + fmtUsd(r.mcap_usd) + '</span>';
    }).join('');
    return headerHtml() + controlsHtml() +
      '<p class="count">Showing ' + rows.length + ' of ' + D.board_size + ' ranked protocols. Click a column to sort, a row for its detail and farm plan.</p>' +
      '<table><thead><tr>' + th('rank', '#') + th('name', 'Protocol') + '<th>Category</th><th>Chains</th>' +
      th('tvl', 'TVL') + th('change', '7d') + th('age', 'Age') + '<th>Peer ×</th>' + th('value', 'Implied value') +
      '</tr></thead><tbody>' + (body || '<tr><td colspan="9" class="empty">No protocol matches these filters.</td></tr>') + '</tbody></table>' +
      '<p class="live"><b>Already trading, shown apart and never ranked:</b> ' + live + '</p>' +
      '<p class="note">Implied value is this board\u2019s own claim about a launch that may never happen, from the snapshot\u2019s figures alone. ' +
      'A protocol here records no token in DefiLlama\u2019s data; that is not proof it has none.</p>';
  }

  function detailHtml(r) {
    var byRank = D.rows;
    var prev = byRank[r.rank - 2], next = byRank[r.rank];
    var stats = [
      ['Implied value', fmtUsd(r.implied_value_usd)], ['Rank', '#' + r.rank + ' of ' + D.board_size],
      ['TVL', fmtUsd(r.tvl_usd)], ['7-day change', fmtPct(r.change_7d)],
      ['Listed', r.listed_at ? r.listed_at + ' (' + fmtAge(r.age_days) + ')' : 'date not recorded'],
      ['Chains', r.chains.join(', ') || '—']
    ].map(function (s) { return '<div class="stat"><div class="k">' + s[0] + '</div><div class="v">' + esc(s[1]) + '</div></div>'; }).join('');
    var m = r.model;
    var factors = [
      ['TVL (snapshot)', fmtUsd(r.tvl_usd), 'the base the multiple acts on'],
      ['Peer multiple', '×' + m.peer_multiple.toFixed(3), 'median market-cap/TVL of traded ' + (r.category || 'category') + ' protocols'],
      ['Momentum', '×' + m.momentum_factor.toFixed(3), 'from the 7-day TVL change of ' + fmtPct(r.change_7d) + ', clamped'],
      ['Track record', '×' + m.record_factor.toFixed(3), 'from ' + (r.age_days == null ? 'an unrecorded listing date' : r.age_days + ' days listed')],
      ['Reach', '×' + m.reach_factor.toFixed(3), 'from ' + r.chains.length + ' chain' + (r.chains.length === 1 ? '' : 's')],
      ['Implied value', fmtUsd(r.implied_value_usd), 'the product, rounded to whole dollars']
    ].map(function (f) { return '<tr><th>' + f[0] + '</th><td class="num">' + f[1] + '</td><td>' + f[2] + '</td></tr>'; }).join('');
    var steps = r.farm_steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('');
    var nav = '<p class="note">' +
      (prev ? 'Higher: <a href="#/p/' + esc(prev.slug) + '">#' + prev.rank + ' ' + esc(prev.name) + '</a> · ' : '') +
      (next ? 'Lower: <a href="#/p/' + esc(next.slug) + '">#' + next.rank + ' ' + esc(next.name) + '</a>' : '') + '</p>';
    return '<a class="back" href="#/">&larr; Back to the board</a>' +
      '<div class="detail-head"><h1>' + esc(r.name) + '</h1>' +
      (r.on_watchlist ? '<span class="tag">watchlist</span>' : '<span class="tag early">early radar</span>') +
      '<span class="tag">records no token</span></div>' +
      '<p class="sub">' + esc(r.category || 'Uncategorised') + ' · ' + esc(r.slug) + ' · snapshot as of ' + esc(D.as_of) + '</p>' +
      '<div class="stats">' + stats + '</div>' +
      '<div class="panel"><h2>How the model values it</h2><table>' + factors + '</table>' +
      '<p class="note">Every factor comes from this protocol\u2019s own snapshot record and its category\u2019s traded peers; nothing is keyed to its name.</p></div>' +
      '<div class="panel"><h2>Farm plan</h2><ol class="plan">' + steps + '</ol></div>' + nav;
  }

  function render() {
    var hash = location.hash || '#/';
    var match = /^#\/p\/(.+)$/.exec(hash);
    app.setAttribute('aria-busy', 'false');
    if (match) {
      var slug = decodeURIComponent(match[1]);
      var row = null;
      D.rows.forEach(function (r) { if (r.slug === slug) row = r; });
      app.innerHTML = row ? detailHtml(row) : boardHtml();
      window.scrollTo(0, 0);
      return;
    }
    app.innerHTML = boardHtml();
    wireControls();
  }

  function wireControls() {
    var q = document.getElementById('q');
    if (!q) return;
    q.addEventListener('input', function () { state.q = q.value; refreshTable(); });
    document.getElementById('fcat').addEventListener('change', function (e) { state.category = e.target.value; refreshTable(); });
    document.getElementById('fchain').addEventListener('change', function (e) { state.chain = e.target.value; refreshTable(); });
    document.getElementById('fmin').addEventListener('change', function (e) { state.min = Number(e.target.value); refreshTable(); });
    document.getElementById('fwatch').addEventListener('change', function (e) { state.watch = e.target.checked; refreshTable(); });
    wireTable();
  }
  function wireTable() {
    var ths = app.querySelectorAll('th[data-sort]');
    for (var i = 0; i < ths.length; i++) ths[i].addEventListener('click', function () {
      var k = this.getAttribute('data-sort');
      if (state.sort === k) state.dir = -state.dir; else { state.sort = k; state.dir = k === 'name' ? 1 : -1; if (k === 'rank') state.dir = 1; }
      refreshTable();
    });
    var trs = app.querySelectorAll('tbody tr[data-slug]');
    for (var j = 0; j < trs.length; j++) trs[j].addEventListener('click', function () {
      location.hash = '#/p/' + encodeURIComponent(this.getAttribute('data-slug'));
    });
  }
  function refreshTable() {
    // Re-render only the board region so the search box keeps its focus.
    var keepQ = state.q, active = document.activeElement && document.activeElement.id;
    app.innerHTML = boardHtml();
    wireControls();
    if (active === 'q') { var q = document.getElementById('q'); q.focus(); q.setSelectionRange(keepQ.length, keepQ.length); }
  }

  window.addEventListener('hashchange', render);
  render();
})();
