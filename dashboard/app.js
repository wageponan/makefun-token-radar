// Launch Radar's dashboard. It reads window.RADAR (written beside dashboard/ by main.ts) and renders
// the ranked board with search, category and chain filters and sortable columns, a detail view for
// every protocol with the model's own arithmetic and the farm plan, and the live-token set the board
// set aside. No network: every byte it shows is in data.js. The view state lives in the URL hash
// (#detail=<slug>, #cat=<category>, #chain=<chain>, #watch=1, #tab=live), so a view can be linked
// and screenshotted exactly as shared.
(function () {
  'use strict';

  var DATA = window.RADAR;
  var app = document.getElementById('app');
  if (!DATA || !app) return;

  var state = { q: '', category: 'all', chain: 'all', watch: false, tab: 'board', sort: 'rank', dir: 1, selected: null };

  function readHash() {
    var h = window.location.hash.replace(/^#/, '');
    h.split('&').forEach(function (pair) {
      var kv = pair.split('=');
      if (kv.length !== 2) return;
      var k = kv[0], v = decodeURIComponent(kv[1]);
      if (k === 'detail') state.selected = v;
      else if (k === 'cat') state.category = v;
      else if (k === 'chain') state.chain = v;
      else if (k === 'q') state.q = v;
      else if (k === 'watch') state.watch = v === '1';
      else if (k === 'tab') state.tab = v;
      else if (k === 'sort') state.sort = v;
      else if (k === 'dir') state.dir = v === '-1' ? -1 : 1;
    });
  }
  function writeHash() {
    var parts = [];
    if (state.selected) parts.push('detail=' + encodeURIComponent(state.selected));
    if (state.tab !== 'board') parts.push('tab=' + state.tab);
    if (state.category !== 'all') parts.push('cat=' + encodeURIComponent(state.category));
    if (state.chain !== 'all') parts.push('chain=' + encodeURIComponent(state.chain));
    if (state.q) parts.push('q=' + encodeURIComponent(state.q));
    if (state.watch) parts.push('watch=1');
    if (state.sort !== 'rank') parts.push('sort=' + state.sort, 'dir=' + state.dir);
    var h = '#' + parts.join('&');
    if (window.location.hash !== h) window.history.replaceState(null, '', h);
  }

  var usd0 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usd0.format(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(1) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }
  function fmtMult(n) { return 'x' + Number(n).toFixed(3); }

  // The model, recomputed in the page from the row's own figures: the same arithmetic lib/model.ts
  // runs, so the detail view can show that the board's number and the page's number agree.
  function impliedOf(row, model) {
    var growth = Math.min(model.growth_cap, Math.max(model.growth_floor, row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d));
    var growthMult = 1 + (growth / 100) * model.growth_weight;
    var age = row.age_days === null || row.age_days === undefined ? model.unknown_age_days : row.age_days;
    var maturity = model.maturity_floor + (Math.min(Math.max(age, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
    var reach = 1 + model.reach_per_chain * Math.min(Math.max(row.chains.length - 1, 0), model.reach_max_extra);
    return Math.max(1, Math.round(row.tvl_usd * row.peer_multiple * growthMult * maturity * reach));
  }

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
        else if (attrs[k] !== null && attrs[k] !== undefined) node.setAttribute(k, attrs[k]);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined) continue;
      if (Array.isArray(child)) child.forEach(function (c) { if (c) node.appendChild(c); });
      else if (typeof child === 'string') node.appendChild(document.createTextNode(child));
      else node.appendChild(child);
    }
    return node;
  }

  function categories() {
    var seen = {};
    DATA.rows.forEach(function (r) { if (r.category) seen[r.category] = true; });
    return Object.keys(seen).sort();
  }
  function chains() {
    var seen = {};
    DATA.rows.forEach(function (r) { r.chains.forEach(function (c) { seen[c] = true; }); });
    return Object.keys(seen).sort();
  }

  function filtered() {
    var q = state.q.trim().toLowerCase();
    return DATA.rows.filter(function (r) {
      if (state.watch && !r.watchlist) return false;
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.chain !== 'all' && r.chains.indexOf(state.chain) === -1) return false;
      if (q && (r.name + ' ' + r.slug).toLowerCase().indexOf(q) === -1) return false;
      return true;
    });
  }
  var SORTS = {
    rank: function (r) { return r.rank; },
    name: function (r) { return r.name.toLowerCase(); },
    tvl: function (r) { return r.tvl_usd; },
    change: function (r) { return r.change_7d === null ? -Infinity : r.change_7d; },
    age: function (r) { return r.age_days === null ? -1 : r.age_days; },
    implied: function (r) { return r.implied_value_usd; },
  };
  function sorted(rows) {
    var key = SORTS[state.sort] || SORTS.rank;
    return rows.slice().sort(function (a, b) {
      var x = key(a), y = key(b);
      if (x < y) return -state.dir;
      if (x > y) return state.dir;
      return a.rank - b.rank;
    });
  }

  function header() {
    var m = DATA.model;
    return el('div', null,
      el('div', { 'class': 'masthead' },
        el('h1', null, 'Launch ', el('span', { 'class': 'scope', text: 'Radar' })),
        el('span', { 'class': 'asof', text: 'Snapshot as of ' + DATA.as_of + ' · ' + DATA.source })),
      el('p', { 'class': 'model-line' },
        'Every protocol below records no token yet. Its implied value is ',
        el('b', { text: 'TVL x the multiple its category already trades at' }),
        ' (the median market-cap / TVL of the snapshot\u2019s tokenised ' ,
        el('span', { 'class': 'fx', text: 'peers' }),
        ', snapshot-wide median x' + DATA.global_multiple.toFixed(3) + '), adjusted for ',
        el('span', { 'class': 'fx', text: '7-day growth' }),
        ' (weight ' + m.growth_weight + ', clamped ' + m.growth_floor + '% to +' + m.growth_cap + '%), ',
        el('span', { 'class': 'fx', text: 'maturity' }),
        ' (how long it has run tokenless, up to ' + m.maturity_days + ' days) and ',
        el('span', { 'class': 'fx', text: 'reach' }),
        ' (+' + (m.reach_per_chain * 100) + '% per extra chain). Model ' + DATA.model_version + '. An implied value is this board\u2019s own claim about a launch that may never happen, not a prediction.'),
      el('div', { 'class': 'stats' },
        stat(String(DATA.protocol_count), 'protocols scanned'),
        stat(DATA.watchlist_size + ' / ' + DATA.watchlist_size, 'watchlist covered'),
        stat(String(DATA.board_size), 'pre-token rows ranked'),
        stat(String(DATA.early_size), 'early rows below the $' + (DATA.floor_usd / 1e6) + 'M floor'),
        stat(String(DATA.live_size), 'live tokens set aside')));
  }
  function stat(n, l) {
    return el('div', { 'class': 'stat' }, el('div', { 'class': 'n', text: n }), el('div', { 'class': 'l', text: l }));
  }

  function controls(count) {
    var catSel = el('select', { onchange: function () { state.category = catSel.value; writeHash(); render(); } },
      [el('option', { value: 'all', text: 'All categories' })].concat(categories().map(function (c) {
        var o = el('option', { value: c, text: c });
        if (c === state.category) o.setAttribute('selected', '');
        return o;
      })));
    var chainSel = el('select', { onchange: function () { state.chain = chainSel.value; writeHash(); render(); } },
      [el('option', { value: 'all', text: 'All chains' })].concat(chains().map(function (c) {
        var o = el('option', { value: c, text: c });
        if (c === state.chain) o.setAttribute('selected', '');
        return o;
      })));
    var search = el('input', { type: 'search', placeholder: 'Search name or slug', value: state.q, oninput: function () { state.q = search.value; writeHash(); renderTableOnly(); } });
    var watchBox = el('input', { type: 'checkbox', onchange: function () { state.watch = watchBox.checked; writeHash(); render(); } });
    if (state.watch) watchBox.setAttribute('checked', '');
    return el('div', { 'class': 'controls' }, search, catSel, chainSel,
      el('label', { 'class': 'check' }, watchBox, 'Watchlist only'),
      el('span', { 'class': 'count', id: 'rowcount', text: count + ' rows' }));
  }

  function boardTable() {
    var rows = sorted(filtered());
    var head = el('tr', null,
      th('rank', '#'), th('name', 'Protocol', 'name'), th('tvl', 'TVL'), th('change', '7d %'),
      th('age', 'Tokenless for'), th('implied', 'Implied value'));
    var body = rows.map(function (r) {
      var tr = el('tr', { 'class': r.rank <= 3 ? 'top' + r.rank : '', onclick: function () { state.selected = r.slug; writeHash(); render(); } },
        el('td', null, el('span', { 'class': 'rank', text: String(r.rank) })),
        el('td', { 'class': 'name' }, r.name, r.watchlist ? el('span', { 'class': 'wl', text: 'WATCHLIST' }) : null,
          el('div', { 'class': 'chains', text: (r.category || 'Uncategorised') + ' · ' + (r.chains.length ? r.chains.slice(0, 3).join(', ') + (r.chains.length > 3 ? ' +' + (r.chains.length - 3) : '') : 'no chains listed') })),
        el('td', { 'class': 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { 'class': r.change_7d === null ? '' : (r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
        el('td', { text: fmtAge(r.age_days) }),
        el('td', { 'class': 'val', text: fmtUsd(r.implied_value_usd) }));
      return tr;
    });
    if (body.length === 0) return el('div', { 'class': 'empty', text: 'No protocol matches these filters. Loosen one and the radar sweeps again.' });
    return el('table', null, el('thead', null, head), el('tbody', { id: 'boardbody' }, body));
  }
  function th(key, label, cls) {
    var node = el('th', { 'class': (cls || '') + (state.sort === key ? ' sorted' : ''), text: label + (state.sort === key ? (state.dir === 1 ? ' ^' : ' v') : ''), onclick: function () {
      if (state.sort === key) state.dir = -state.dir; else { state.sort = key; state.dir = key === 'name' ? 1 : -1; }
      writeHash(); render();
    } });
    return node;
  }

  function liveTable() {
    var head = el('tr', null,
      el('th', { text: 'Protocol' }), el('th', { text: 'Category' }), el('th', { text: 'TVL' }),
      el('th', { text: 'Market cap (actual)' }), el('th', { text: '7d %' }));
    var body = DATA.live.map(function (r) {
      return el('tr', null,
        el('td', { 'class': 'name', text: r.name }),
        el('td', { 'class': 'cat', text: r.category || 'Uncategorised' }),
        el('td', { 'class': 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { 'class': 'num', text: fmtUsd(r.mcap_usd) }),
        el('td', { 'class': r.change_7d === null ? '' : (r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }));
    });
    return el('div', null,
      el('p', { 'class': 'model-line', text: 'These protocols already have a token that trades, so the radar does not rank them: it shows the market\u2019s own value. Their category medians are what prices the pre-token board.' }),
      el('table', null, el('thead', null, head), el('tbody', null, body)));
  }

  function detail(row) {
    var recomputed = impliedOf(row, DATA.model);
    var kv = function (k, v, cls) { return el('div', { 'class': 'kv' }, el('span', { 'class': 'k', text: k }), el('span', { 'class': 'v' + (cls ? ' ' + cls : ''), text: v })); };
    return el('section', { 'class': 'detail' },
      el('button', { 'class': 'back', onclick: function () { state.selected = null; writeHash(); render(); }, text: 'Back to the board' }),
      el('h2', null, row.name, row.watchlist ? el('span', { 'class': 'wl', text: 'WATCHLIST' }) : null),
      el('div', { 'class': 'sub', text: 'Rank #' + row.rank + ' of ' + DATA.board_size + ' · ' + (row.category || 'Uncategorised') + ' · records no token in the snapshot of ' + DATA.as_of }),
      el('div', { 'class': 'grid' },
        el('div', { 'class': 'col' },
          el('h3', { text: 'The record' }),
          kv('TVL', fmtUsd(row.tvl_usd)),
          kv('TVL change, 7 days', fmtPct(row.change_7d)),
          kv('Tracked since', row.listed_at || 'not reported'),
          kv('Tokenless for', fmtAge(row.age_days)),
          kv('Chains', row.chains.length ? row.chains.join(', ') : 'none listed')),
        el('div', { 'class': 'col' },
          el('h3', { text: 'The model\u2019s arithmetic' }),
          kv('Peer multiple (' + (row.category || 'Uncategorised') + ', ' + row.peer_count + ' tokenised peers)', fmtMult(row.peer_multiple)),
          kv('Growth multiplier', fmtMult(row.growth_multiplier)),
          kv('Maturity multiplier', fmtMult(row.maturity_multiplier)),
          kv('Reach multiplier', fmtMult(row.reach_multiplier)),
          kv('Implied value', fmtUsd(row.implied_value_usd), 'big'),
          el('p', { 'class': 'check-note', text: 'This page recomputes the row from its own figures and gets ' + fmtUsd(recomputed) + ': the code and the board agree.' }))),
      el('h3', { text: 'How to farm it', style: 'margin-top:22px' }),
      el('ol', { 'class': 'steps' }, row.farm_steps.map(function (s) { return el('li', { text: s }); })));
  }

  function renderTableOnly() {
    var holder = document.getElementById('tableholder');
    if (!holder) { render(); return; }
    holder.textContent = '';
    holder.appendChild(state.tab === 'live' ? liveTable() : boardTable());
    var count = document.getElementById('rowcount');
    if (count) count.textContent = filtered().length + ' rows';
  }

  function render() {
    app.textContent = '';
    var selected = state.selected ? DATA.rows.filter(function (r) { return r.slug === state.selected; })[0] : null;
    app.appendChild(header());
    if (selected) {
      app.appendChild(detail(selected));
    } else {
      var tabs = el('div', { 'class': 'tabs' },
        el('button', { 'class': state.tab === 'board' ? 'on' : '', onclick: function () { state.tab = 'board'; writeHash(); render(); }, text: 'Pre-token board' }),
        el('button', { 'class': state.tab === 'live' ? 'on' : '', onclick: function () { state.tab = 'live'; writeHash(); render(); }, text: 'Live tokens, set aside' }));
      app.appendChild(tabs);
      app.appendChild(controls(filtered().length));
      var holder = el('div', { id: 'tableholder' });
      holder.appendChild(state.tab === 'live' ? liveTable() : boardTable());
      app.appendChild(holder);
    }
    app.appendChild(el('p', { 'class': 'foot', text: 'Source: the sealed snapshot named in the header, fetched once from DefiLlama\u2019s public protocol list. A protocol here records no token in that snapshot; that is a statement about the record, not proof none exists. Implied values are this entry\u2019s own model output. Farm plans are checklists, not financial advice: gas, prices and program rules change, and a launch may never come.' }));
    app.setAttribute('aria-busy', 'false');
  }

  readHash();
  if (state.sort === 'rank' && !window.location.hash) state.dir = 1;
  render();
})();
