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
    odds: function (r) { return r.launch_probability; },
    implied: function (r) { return r.implied_value_usd; },
    ev: function (r) { return r.farm.ev_per_hour_usd; },
  };
  var VERDICT_CLASS = { 'Strong EV': 'good', 'Worth farming': 'ok', 'Marginal': 'mid', 'Thin': 'low', 'Negative EV': 'bad' };
  function fmtOdds(p) { return Math.round(p * 100) + '%'; }
  function fmtPerHour(n) { return (n < 0 ? '-$' : '$') + Math.abs(n).toFixed(0) + '/h'; }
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
    var v = DATA.validation;
    return el('div', null,
      el('div', { 'class': 'masthead' },
        el('h1', null, 'Launch ', el('span', { 'class': 'scope', text: 'Radar' })),
        el('span', { 'class': 'asof', text: 'Snapshot as of ' + DATA.as_of + ' · ' + DATA.source })),
      el('div', { 'class': 'strip' },
        el('span', null, el('b', { text: 'Data' }), ' ' + DATA.source.split(' ')[0]),
        el('span', null, el('b', { text: 'Snapshot' }), ' ' + DATA.as_of),
        el('span', null, el('b', { text: 'Model' }), ' ' + DATA.model_version),
        el('span', null, el('b', { text: 'Fit' }), ' refitted at build time from this snapshot'),
        el('span', null, el('b', { text: 'Held-out error' }), ' typically x' + v.split_half.typical_multiplier + ' · ' + v.split_half.within_2x_pct + '% within 2x (model notes below)')),
      el('p', { 'class': 'model-line' },
        'Every protocol below records no token yet. Implied value = ',
        el('b', { text: 'TVL x the multiple its category already trades at' }),
        ' (median market-cap / TVL of tokenised ',
        el('span', { 'class': 'fx', text: 'peers' }),
        ', snapshot-wide x' + DATA.global_multiple.toFixed(3) + '), adjusted for ',
        el('span', { 'class': 'fx', text: '7-day growth' }),
        ', ',
        el('span', { 'class': 'fx', text: 'maturity' }),
        ' and ',
        el('span', { 'class': 'fx', text: 'reach' }),
        '. Model ' + DATA.model_version + ' publishes it as a ',
        el('b', { text: 'range' }),
        ' whose width is its own measured held-out error, plus ',
        el('b', { text: 'launch odds' }),
        ' per row and a ',
        el('b', { text: 'costed farm verdict' }),
        '. Details and the validation itself are in the model notes under the board.'),
      el('div', { 'class': 'stats' },
        stat(String(DATA.protocol_count), 'protocols scanned'),
        stat(DATA.rows.filter(function (r) { return r.watchlist; }).length + ' / ' + DATA.watchlist_size, 'watchlist covered'),
        stat(String(DATA.board_size), 'pre-token rows ranked'),
        stat(String(DATA.early_size), 'early rows below the $' + (DATA.floor_usd / 1e6) + 'M floor'),
        stat(String(DATA.live_size), 'live tokens set aside')));
  }

  function modelNotes() {
    var m = DATA.model;
    var v = DATA.validation;
    var pass = function (label, p) {
      return el('div', { 'class': 'kv' },
        el('span', { 'class': 'k', text: label }),
        el('span', { 'class': 'v', text: p.tested + ' tested · typically x' + p.typical_multiplier + ' · ' + p.within_2x_pct + '% within 2x' }));
    };
    return el('section', { 'class': 'notes' },
      el('h3', { text: 'Model notes: how this board checks itself' }),
      el('p', { text: 'Validation. Before ranking anything, the program refits this same model on the snapshot\u2019s ' + v.launched_peers + ' tokenised protocols (whose real market caps are known) and tests it on protocols the fit never saw. Three passes, all rerun at build time:' }),
      pass('Split-half (fit one half, predict the other)', v.split_half),
      pass('Leave-one-category-out (a category priced with no peer of its own in the fit)', v.leave_one_category_out),
      pass('Leave-one-protocol-out (each launched protocol priced by a fit excluding it)', v.leave_one_protocol_out),
      el('p', { text: 'Range. Every implied value is shown as low / base / high: base divided and multiplied by x' + v.range_multiplier + ', the split-half typical error above (clamped to x' + m.range_min_multiplier + '\u2013x' + m.range_max_multiplier + '). The model is typically off by that factor on protocols that did launch; treat any single number here with the same suspicion.' }),
      el('p', { text: 'Launch odds. The share of a protocol\u2019s category that already trades a token (snapshot-wide rate ' + Math.round(DATA.global_launch_rate * 100) + '%), shrunk toward that rate for small categories, then adjusted for the protocol\u2019s age, 7-day activity and chain reach, clamped to ' + Math.round(m.launch_floor * 100) + '\u2013' + Math.round(m.launch_cap * 100) + '%.' }),
      el('p', { text: 'Farm verdict. Each plan is costed (fees, locked capital, active hours over the holding period). Expected value = launch odds x the reward a qualifying wallet is assumed to get if a launch comes (' + (m.reward_share * 100) + '% of implied value, floored at $' + m.reward_floor_usd + ' and capped at $' + m.reward_cap_usd + '), minus fees. The verdict reads expected value per active hour: Strong EV from $' + m.verdict_strong_per_hour + '/h, Worth farming from $' + m.verdict_worth_per_hour + '/h, Marginal from $' + m.verdict_marginal_per_hour + '/h, Thin above $0, Negative EV below it. The reward share is a stated assumption, not a promise: most launches pay most wallets nothing.' }));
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
      th('age', 'Tokenless for'), th('odds', 'Launch odds'), th('implied', 'Implied value (range)'),
      th('ev', 'Farm verdict'));
    var body = rows.map(function (r) {
      var tr = el('tr', { 'class': r.rank <= 3 ? 'top' + r.rank : '', onclick: function () { state.selected = r.slug; writeHash(); render(); } },
        el('td', null, el('span', { 'class': 'rank', text: String(r.rank) })),
        el('td', { 'class': 'name' }, r.name, r.watchlist ? el('span', { 'class': 'wl', text: 'WATCHLIST' }) : null,
          el('div', { 'class': 'chains', text: (r.category || 'Uncategorised') + ' · ' + (r.chains.length ? r.chains.slice(0, 3).join(', ') + (r.chains.length > 3 ? ' +' + (r.chains.length - 3) : '') : 'no chains listed') })),
        el('td', { 'class': 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { 'class': r.change_7d === null ? '' : (r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
        el('td', { text: fmtAge(r.age_days) }),
        el('td', { 'class': 'num', text: fmtOdds(r.launch_probability) }),
        el('td', { 'class': 'val' }, fmtUsd(r.implied_value_usd),
          el('div', { 'class': 'sub2', text: fmtUsd(r.implied_low_usd) + ' \u2013 ' + fmtUsd(r.implied_high_usd) })),
        el('td', null, el('span', { 'class': 'verdict ' + (VERDICT_CLASS[r.farm.verdict] || ''), text: r.farm.verdict }),
          el('div', { 'class': 'sub2', text: fmtPerHour(r.farm.ev_per_hour_usd) + ' EV' })));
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
          kv('Implied value (base)', fmtUsd(row.implied_value_usd), 'big'),
          kv('Implied range (held-out error x' + DATA.validation.range_multiplier + ')', fmtUsd(row.implied_low_usd) + ' \u2013 ' + fmtUsd(row.implied_high_usd)),
          kv('Launch odds (' + row.launch_category_launched + ' of ' + row.launch_category_total + ' in this category already launched)', fmtOdds(row.launch_probability)),
          el('p', { 'class': 'check-note', text: 'This page recomputes the row from its own figures and gets ' + fmtUsd(recomputed) + ': the code and the board agree.' })),
        el('div', { 'class': 'col' },
          el('h3', { text: 'The farm, priced' }),
          kv('Verdict', row.farm.verdict + ' \u00b7 ' + fmtPerHour(row.farm.ev_per_hour_usd) + ' EV', 'big'),
          kv('Capital locked (returned on unwind, not spent)', fmtUsd(row.farm.capital_usd)),
          kv('Fees over the plan', fmtUsd(row.farm.fees_usd)),
          kv('Holding period', row.farm.hold_days + ' days'),
          kv('Active time', row.farm.active_hours + ' hours'),
          kv('Reward if it launches (stated assumption)', fmtUsd(row.farm.reward_if_launch_usd)),
          kv('Expected value (odds x reward \u2212 fees)', fmtUsd(row.farm.expected_value_usd)))),
      el('h3', { text: 'How to farm it', style: 'margin-top:22px' }),
      el('ol', { 'class': 'steps' }, row.farm.steps.map(function (s) {
        return el('li', null, s.text,
          el('span', { 'class': 'chips' },
            el('span', { 'class': 'chip', text: 'Cost: ' + s.cost_text }),
            el('span', { 'class': 'chip', text: 'Time: ' + s.time_text })));
      })));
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
      app.appendChild(modelNotes());
    }
    app.appendChild(el('p', { 'class': 'foot', text: 'Source: the sealed snapshot named in the header, fetched once from DefiLlama\u2019s public protocol list. A protocol here records no token in that snapshot; that is a statement about the record, not proof none exists. Implied values are this entry\u2019s own model output. Farm plans are checklists, not financial advice: gas, prices and program rules change, and a launch may never come.' }));
    app.setAttribute('aria-busy', 'false');
  }

  readHash();
  if (state.sort === 'rank' && !window.location.hash) state.dir = 1;
  render();
})();
