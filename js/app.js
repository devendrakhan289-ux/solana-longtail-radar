/*
 * app.js — Solana Long-Tail Radar.
 *
 * Data flow: localStorage cache (10 min) -> CoinGecko public API (live) ->
 * bundled data/snapshot.json (offline fallback). The active source is always
 * labelled in the header. All market data is CoinGecko's; scores and flags
 * come from js/scoring.js and are computed locally, in the open.
 */
(function () {
  'use strict';

  var API = 'https://api.coingecko.com/api/v3';
  var CACHE_KEY = 'lt-radar-cache-v2';
  var CACHE_TTL_MS = 10 * 60 * 1000;
  var TABLE_LIMIT = 60;

  var TRACKED_CATEGORIES = [
    'solana-ecosystem', 'solana-meme-coins', 'meme-token', 'artificial-intelligence',
    'ai-agents', 'depin', 'gaming', 'real-world-assets-rwa', 'liquid-staking',
    'decentralized-finance-defi'
  ];

  /* ---------- formatting helpers (also exported for headless tests) ---------- */

  function fmtUsd(n) {
    if (typeof n !== 'number' || Number.isNaN(n)) return '—';
    if (n >= 1e12) return '$' + (n / 1e12).toFixed(2) + 'T';
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(2) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    if (n > 0 && n < 0.01) return '$' + n.toPrecision(2);
    return '$' + n.toLocaleString('en-US', { maximumFractionDigits: 2 });
  }

  function fmtPrice(n) {
    if (typeof n !== 'number' || Number.isNaN(n)) return '—';
    if (n > 0 && n < 0.0001) return '$' + n.toExponential(2);
    if (n < 1) return '$' + n.toPrecision(4);
    return '$' + n.toLocaleString('en-US', { maximumFractionDigits: 2 });
  }

  function fmtPct(n) {
    if (typeof n !== 'number' || Number.isNaN(n)) return '—';
    return (n >= 0 ? '+' : '') + n.toFixed(1) + '%';
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  var DEX_NAMES = {
    pumpswap: 'PumpSwap', 'pump-fun': 'Pump.fun', raydium: 'Raydium', orca: 'Orca',
    meteora: 'Meteora', jupiter: 'Jupiter', lifinity: 'Lifinity', phoenix: 'Phoenix'
  };

  /* Flatten a CoinGecko Onchain trending-pools response into table rows.
   * Mirrors normalizePools() in scripts/fetch-snapshot.mjs so live data and
   * snapshot data render identically. */
  function normalizePools(resp) {
    var included = {};
    (resp.included || []).forEach(function (inc) { included[inc.id] = inc; });
    var num = function (v) {
      var n = typeof v === 'string' ? parseFloat(v) : v;
      return typeof n === 'number' && !Number.isNaN(n) ? n : null;
    };
    return (Array.isArray(resp.data) ? resp.data : []).map(function (p) {
      var a = p.attributes || {};
      var rel = p.relationships || {};
      var baseRef = rel.base_token && rel.base_token.data;
      var dexRef = rel.dex && rel.dex.data;
      var base = baseRef ? included[baseRef.id] : null;
      var dex = dexRef ? included[dexRef.id] : null;
      var baseAttrs = (base && base.attributes) || {};
      var nameBase = a.name ? a.name.split('/')[0].trim() : null;
      return {
        pool: a.name || null,
        address: a.address || null,
        base_token: baseAttrs.name || nameBase,
        base_symbol: baseAttrs.symbol || nameBase,
        dex: dex ? ((dex.attributes && dex.attributes.name) || dex.id) : (dexRef ? (DEX_NAMES[dexRef.id] || dexRef.id) : null),
        price_usd: num(a.base_token_price_usd),
        change_24h_pct: num(a.price_change_percentage && a.price_change_percentage.h24),
        volume_24h_usd: num(a.volume_usd && a.volume_usd.h24),
        reserve_usd: num(a.reserve_in_usd),
        created_at: a.pool_created_at || null
      };
    }).filter(function (r) { return r.pool; });
  }

  function median(nums) {
    var arr = nums.filter(function (x) { return typeof x === 'number' && !Number.isNaN(x); }).sort(function (a, b) { return a - b; });
    if (!arr.length) return null;
    var mid = Math.floor(arr.length / 2);
    return arr.length % 2 ? arr[mid] : (arr[mid - 1] + arr[mid]) / 2;
  }

  /* ---------- story computation (pure; unit-tested headlessly) ---------- */

  function computeStory(markets, categories, scoring) {
    var head = markets.filter(function (c) { return !scoring.isLongTail(c); });
    var tail = markets.filter(function (c) { return scoring.isLongTail(c); });
    var sum = function (rows, k) { return rows.reduce(function (a, c) { return a + (typeof c[k] === 'number' ? c[k] : 0); }, 0); };
    var totalVol = sum(markets, 'total_volume');
    var tailVol = sum(tail, 'total_volume');
    var scored = tail.map(function (c) {
      return { coin: c, score: scoring.momentumScore(c).score, flags: scoring.riskFlags(c) };
    });
    var clean = scored.filter(function (s) { return s.score >= 70 && s.flags.length === 0; })
      .sort(function (a, b) { return b.score - a.score; });
    var tracked = TRACKED_CATEGORIES
      .map(function (id) { return categories.find(function (c) { return c.id === id; }); })
      .filter(function (c) { return c && typeof c.market_cap_change_24h === 'number'; })
      .sort(function (a, b) { return b.market_cap_change_24h - a.market_cap_change_24h; });
    return {
      headCount: head.length,
      tailCount: tail.length,
      tailVolumeShare: totalVol > 0 ? (tailVol / totalVol) * 100 : null,
      headMedian24: median(head.map(function (c) { return scoring.pct24(c); })),
      tailMedian24: median(tail.map(function (c) { return scoring.pct24(c); })),
      flaggedShare: tail.length ? (scored.filter(function (s) { return s.flags.length > 0; }).length / tail.length) * 100 : null,
      cleanMomentum: clean.slice(0, 3),
      hottestCategory: tracked.length ? tracked[0] : null,
      coldestCategory: tracked.length ? tracked[tracked.length - 1] : null,
      trackedCategories: tracked
    };
  }

  var helpers = { fmtUsd: fmtUsd, fmtPrice: fmtPrice, fmtPct: fmtPct, median: median, computeStory: computeStory, normalizePools: normalizePools, TRACKED_CATEGORIES: TRACKED_CATEGORIES };
  if (typeof module !== 'undefined' && module.exports) module.exports = helpers;
  if (typeof document === 'undefined') return; // headless test environment

  /* ---------- browser app ---------- */

  var S = window.LTScoring;
  var state = { markets: [], categories: [], trending: [], global: null, onchain: [], onchainSource: null, source: 'loading', updatedAt: null, selectedId: null };

  function $(id) { return document.getElementById(id); }

  function setStatus(source, when) {
    var dot = $('statusDot'), text = $('statusText');
    dot.className = 'dot dot-' + (source === 'live' ? 'live' : source);
    var label = { live: 'Live data from CoinGecko', cache: 'Cached CoinGecko data (under 10 min old)', snapshot: 'Offline snapshot — CoinGecko API unreachable', loading: 'Loading market data…' }[source] || source;
    text.textContent = when ? label + ' · ' + when : label;
    $('footerUpdated').textContent = when ? 'Data as of ' + when + ' · Source: CoinGecko API' : '';
  }

  function fetchJson(url) {
    return fetch(url).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); });
  }

  function loadData() {
    try {
      var raw = localStorage.getItem(CACHE_KEY);
      if (raw) {
        var cached = JSON.parse(raw);
        if (Date.now() - cached.at < CACHE_TTL_MS && cached.payload && cached.payload.markets) {
          applyData(cached.payload, 'cache', new Date(cached.at));
          resolveOnchain();
          return;
        }
      }
    } catch (e) { /* cache unavailable — fall through to network */ }

    var marketsUrl = API + '/coins/markets?vs_currency=usd&category=solana-ecosystem&order=market_cap_desc&per_page=250&page=1&price_change_percentage=24h,7d';
    Promise.allSettled([
      fetchJson(marketsUrl),
      fetchJson(API + '/search/trending'),
      fetchJson(API + '/global'),
      fetchJson(API + '/coins/categories')
    ]).then(function (res) {
      if (res[0].status !== 'fulfilled' || !Array.isArray(res[0].value) || !res[0].value.length) {
        return loadSnapshot();
      }
      var payload = {
        markets: res[0].value,
        trending: res[1].status === 'fulfilled' ? res[1].value : null,
        global: res[2].status === 'fulfilled' ? (res[2].value.data || res[2].value) : null,
        categories: res[3].status === 'fulfilled' ? res[3].value : []
      };
      try { localStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), payload: payload })); } catch (e) { /* quota — non-fatal */ }
      applyData(payload, 'live', new Date());
      resolveOnchain();
    }).catch(loadSnapshot);
  }

  /* Onchain section data: try the keyless public Onchain endpoint first;
   * if that is unreachable (it usually needs a key), fall back to the
   * onchain section bundled in the snapshot. The browser never holds a key. */
  function resolveOnchain() {
    fetchJson(API + '/onchain/networks/solana/trending_pools?page=1')
      .then(function (resp) {
        var pools = normalizePools(resp);
        if (!pools.length) throw new Error('empty');
        state.onchain = pools;
        state.onchainSource = 'live';
        renderOnchain();
      })
      .catch(loadOnchainSnapshot);
  }

  function loadOnchainSnapshot() {
    fetchJson('data/snapshot.json').then(function (snap) {
      state.onchain = Array.isArray(snap.onchain_trending_pools) ? snap.onchain_trending_pools : [];
      state.onchainSource = state.onchain.length ? 'snapshot' : null;
      renderOnchain();
    }).catch(function () {
      state.onchain = [];
      state.onchainSource = null;
      renderOnchain();
    });
  }

  function loadSnapshot() {
    fetchJson('data/snapshot.json').then(function (snap) {
      applyData({
        markets: snap.markets || [],
        trending: snap.trending || null,
        global: snap.global || null,
        categories: snap.categories || [],
        onchain: Array.isArray(snap.onchain_trending_pools) ? snap.onchain_trending_pools : [],
        onchainSource: 'snapshot'
      }, 'snapshot', snap.generated_at ? new Date(snap.generated_at) : new Date());
    }).catch(function () {
      setStatus('snapshot');
      $('tailBody').innerHTML = '<tr><td colspan="9" class="muted">Could not load live data or the bundled snapshot.</td></tr>';
    });
  }

  function applyData(payload, source, when) {
    state.markets = payload.markets || [];
    state.categories = payload.categories || [];
    state.trending = payload.trending && Array.isArray(payload.trending.coins) ? payload.trending.coins : [];
    state.global = payload.global || null;
    if (Array.isArray(payload.onchain)) {
      state.onchain = payload.onchain;
      state.onchainSource = payload.onchainSource || null;
    }
    state.source = source;
    state.updatedAt = when;
    setStatus(source, when.toLocaleString());
    renderStats();
    renderStory();
    renderTable();
    renderOnchain();
    renderTrending();
    renderCategories();
  }

  function renderStats() {
    var g = state.global || {};
    var tail = state.markets.filter(function (c) { return S.isLongTail(c); });
    var cards = [
      { k: 'Global market cap', v: fmtUsd(g.total_market_cap && g.total_market_cap.usd), s: 'all crypto, via CoinGecko' },
      { k: 'Global 24h change', v: fmtPct(g.market_cap_change_percentage_24h_usd), s: 'market-wide direction' },
      { k: 'BTC dominance', v: typeof (g.market_cap_percentage && g.market_cap_percentage.btc) === 'number' ? g.market_cap_percentage.btc.toFixed(1) + '%' : '—', s: 'share of total market cap' },
      { k: 'Solana ecosystem tracked', v: String(state.markets.length), s: 'tokens in this dataset' },
      { k: 'Long-tail tokens (rank >100)', v: String(tail.length), s: 'the radar\u2019s hunting ground' }
    ];
    $('marketStats').innerHTML = cards.map(function (c) {
      return '<div class="stat"><div class="k">' + c.k + '</div><div class="v">' + c.v + '</div><div class="s">' + c.s + '</div></div>';
    }).join('');
  }

  function currentTailRows() {
    var q = ($('searchInput').value || '').trim().toLowerCase();
    var cleanOnly = $('cleanOnly').checked;
    var sortKey = $('sortSelect').value;
    var rows = state.markets.filter(function (c) { return S.isLongTail(c); }).map(function (c) {
      return { coin: c, score: S.momentumScore(c).score, flags: S.riskFlags(c) };
    });
    if (q) rows = rows.filter(function (r) { return (r.coin.name + ' ' + r.coin.symbol).toLowerCase().indexOf(q) !== -1; });
    if (cleanOnly) rows = rows.filter(function (r) { return r.flags.length === 0; });
    var val = {
      momentum: function (r) { return r.score; },
      change24: function (r) { return S.pct24(r.coin) || 0; },
      change7d: function (r) { return S.pct7d(r.coin) || 0; },
      volume: function (r) { return r.coin.total_volume || 0; },
      mcap: function (r) { return r.coin.market_cap || 0; }
    }[sortKey];
    rows.sort(function (a, b) { return val(b) - val(a); });
    return rows;
  }

  function renderTable() {
    var rows = currentTailRows();
    var shown = rows.slice(0, TABLE_LIMIT);
    $('tailBody').innerHTML = shown.map(function (r, i) {
      var c = r.coin;
      var p24 = S.pct24(c), p7 = S.pct7d(c);
      var scoreClass = r.score >= 70 ? 'score-hi' : r.score >= 45 ? 'score-mid' : '';
      var flags = r.flags.length
        ? r.flags.map(function (f) { return '<span class="flag">' + f.label + '</span>'; }).join('')
        : '<span class="flag-none">none</span>';
      return '<tr data-id="' + c.id + '">' +
        '<td>' + (i + 1) + '</td>' +
        '<td><div class="coin-cell">' + (c.image ? '<img src="' + c.image + '" alt="" loading="lazy">' : '') +
        '<span>' + c.name + '</span><span class="sym">' + c.symbol + '</span></div></td>' +
        '<td>' + fmtPrice(c.current_price) + '</td>' +
        '<td class="' + (p24 >= 0 ? 'pos' : 'neg') + '">' + fmtPct(p24) + '</td>' +
        '<td class="' + (p7 >= 0 ? 'pos' : 'neg') + '">' + fmtPct(p7) + '</td>' +
        '<td>' + fmtUsd(c.market_cap) + '</td>' +
        '<td>' + fmtUsd(c.total_volume) + '</td>' +
        '<td><span class="score-pill ' + scoreClass + '">' + r.score + '</span></td>' +
        '<td>' + flags + '</td></tr>';
    }).join('') || '<tr><td colspan="9" class="muted">No tokens match the current filters.</td></tr>';
    $('tableNote').textContent = 'Showing ' + shown.length + ' of ' + rows.length + ' long-tail tokens. Click a row for the full score breakdown. Data: CoinGecko.';
    Array.prototype.forEach.call($('tailBody').querySelectorAll('tr[data-id]'), function (tr) {
      tr.addEventListener('click', function () { renderDetail(tr.getAttribute('data-id')); });
    });
  }

  function renderOnchain() {
    var rows = state.onchain || [];
    if (!rows.length) {
      $('onchainBody').innerHTML = '<tr><td colspan="8" class="muted">Onchain pool data is not available in the current dataset.</td></tr>';
      $('onchainNote').textContent = 'Data: CoinGecko Onchain API (Solana network).';
      return;
    }
    $('onchainBody').innerHTML = rows.map(function (r, i) {
      var chg = r.change_24h_pct;
      return '<tr>' +
        '<td>' + (i + 1) + '</td>' +
        '<td><div class="coin-cell"><span>' + escapeHtml(r.pool) + '</span></div></td>' +
        '<td>' + escapeHtml(r.base_token || '—') + (r.base_symbol ? '<span class="sym">' + escapeHtml(r.base_symbol) + '</span>' : '') + '</td>' +
        '<td>' + escapeHtml(r.dex || '—') + '</td>' +
        '<td>' + fmtPrice(r.price_usd) + '</td>' +
        '<td class="' + (chg !== null && chg >= 0 ? 'pos' : 'neg') + '">' + fmtPct(chg) + '</td>' +
        '<td>' + fmtUsd(r.volume_24h_usd) + '</td>' +
        '<td>' + fmtUsd(r.reserve_usd) + '</td></tr>';
    }).join('');
    $('onchainNote').textContent = 'Showing ' + rows.length + ' trending Solana pools' +
      (state.onchainSource === 'live' ? ', fetched live' : state.onchainSource === 'snapshot' ? ', from the bundled snapshot' : '') +
      '. Data: CoinGecko Onchain API (Solana network).';
  }

  function renderDetail(id) {
    var c = state.markets.find(function (x) { return x.id === id; });
    if (!c) return;
    state.selectedId = id;
    var m = S.momentumScore(c);
    var flags = S.riskFlags(c);
    var bar = function (label, v) {
      return '<div class="row"><span class="w">' + label + '</span><span class="bar"><div style="width:' + Math.round(v * 100) + '%"></div></span><span class="n">' + v.toFixed(2) + '</span></div>';
    };
    $('detailBody').innerHTML =
      '<div class="detail-head">' + (c.image ? '<img src="' + c.image + '" alt="">' : '') +
      '<div><div class="name">' + c.name + ' <span class="sym">' + c.symbol + '</span></div>' +
      '<div class="muted small">Global market-cap rank #' + (c.market_cap_rank || '—') + ' · ' +
      '<a href="https://www.coingecko.com/en/coins/' + c.id + '" target="_blank" rel="noopener">View on CoinGecko</a></div></div></div>' +
      '<p>Price <strong>' + fmtPrice(c.current_price) + '</strong> · 24h <span class="' + (S.pct24(c) >= 0 ? 'pos' : 'neg') + '">' + fmtPct(S.pct24(c)) + '</span>' +
      ' · 7d <span class="' + (S.pct7d(c) >= 0 ? 'pos' : 'neg') + '">' + fmtPct(S.pct7d(c)) + '</span>' +
      ' · Market cap ' + fmtUsd(c.market_cap) + ' · 24h volume ' + fmtUsd(c.total_volume) + '</p>' +
      '<h3 class="subhead">Momentum score: ' + m.score + ' / 100</h3>' +
      '<div class="score-breakdown">' +
      bar('24h momentum (×0.45)', m.parts.s24) +
      bar('7d momentum (×0.30)', m.parts.s7d) +
      bar('Turnover (×0.25)', m.parts.sTurnover) +
      '</div>' +
      '<h3 class="subhead">Risk flags</h3>' +
      (flags.length
        ? '<ul class="detail-flags">' + flags.map(function (f) { return '<li><span class="flag">' + f.label + '</span> ' + f.detail + '</li>'; }).join('') + '</ul>'
        : '<p class="small muted">This token trips none of the four risk rules right now. That is not the same as safe — it only means these specific, checkable risks are absent.</p>');
    $('detailPanel').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  function renderTrending() {
    $('trendList').innerHTML = state.trending.slice(0, 7).map(function (t) {
      var it = t.item || {};
      return '<li><span>' + it.name + '<span class="sym">' + (it.symbol || '') + '</span></span><span class="muted">rank #' + (it.market_cap_rank || '—') + '</span></li>';
    }).join('') || '<li class="muted">Trending data unavailable.</li>';
    var breakouts = state.markets.filter(function (c) { return S.isLongTail(c); })
      .map(function (c) { return { c: c, s: S.momentumScore(c).score }; })
      .sort(function (a, b) { return b.s - a.s; }).slice(0, 5);
    $('breakoutList').innerHTML = breakouts.map(function (b) {
      return '<li><span>' + b.c.name + '<span class="sym">' + b.c.symbol + '</span></span><span class="score-pill score-hi">' + b.s + '</span></li>';
    }).join('') || '<li class="muted">No data.</li>';
  }

  function renderCategories() {
    var tracked = TRACKED_CATEGORIES
      .map(function (id) { return state.categories.find(function (c) { return c.id === id; }); })
      .filter(Boolean)
      .sort(function (a, b) { return (b.market_cap_change_24h || 0) - (a.market_cap_change_24h || 0); });
    $('categoryGrid').innerHTML = tracked.map(function (c) {
      var chg = c.market_cap_change_24h;
      return '<div class="category-card"><div class="name">' + c.name + '</div>' +
        '<div class="chg ' + (chg >= 0 ? 'pos' : 'neg') + '">' + fmtPct(chg) + '</div>' +
        '<div class="meta">market cap ' + fmtUsd(c.market_cap) + ' · 24h volume ' + fmtUsd(c.volume_24h) + '</div></div>';
    }).join('') || '<p class="muted">Category data unavailable.</p>';
  }

  function renderStory() {
    var story = computeStory(state.markets, state.categories, S);
    var p = [];
    if (story.tailVolumeShare !== null) {
      p.push('Of the ' + (story.headCount + story.tailCount) + ' Solana-ecosystem tokens CoinGecko tracks in this dataset, <strong>' +
        story.tailCount + ' sit beyond rank #100</strong> — yet together they account for only <strong>' + story.tailVolumeShare.toFixed(1) +
        '% of the ecosystem\u2019s 24h trading volume</strong>. Attention on Solana is brutally concentrated: hundreds of tokens split the crumbs. ' +
        'That is exactly why a radar helps — the tail is far too big to watch by hand, and the real job is separating the few rows where momentum shows up cleanly from the noise around them.');
    }
    if (story.headMedian24 !== null && story.tailMedian24 !== null) {
      p.push('Today the median top-100 token moved <strong>' + fmtPct(story.headMedian24) + '</strong> in 24h, against <strong>' +
        fmtPct(story.tailMedian24) + '</strong> for the median long-tail token — the tail is moving ' +
        (Math.abs(story.tailMedian24) > Math.abs(story.headMedian24) ? 'harder' : 'more quietly') + ' than the majors right now.');
    }
    if (story.flaggedShare !== null) {
      p.push('<strong>' + story.flaggedShare.toFixed(0) + '% of long-tail tokens trip at least one risk rule</strong> (thin liquidity, low turnover, extreme volatility or micro-cap). That is the honest price of hunting here — which is why every row on this page carries its flags in the open.');
    }
    if (story.cleanMomentum.length) {
      var names = story.cleanMomentum.map(function (s) { return s.coin.name + ' (' + s.score + ')'; }).join(', ');
      p.push('Momentum without red flags is rare: only a handful of long-tail tokens score 70+ with zero flags — currently <strong>' + names + '</strong>. Those are the rows worth a second look, not a blind buy.');
    }
    if (story.hottestCategory) {
      p.push('Narrative rotation: <strong>' + story.hottestCategory.name + '</strong> is the hottest tracked category over 24h (' +
        fmtPct(story.hottestCategory.market_cap_change_24h) + ' market-cap change)' +
        (story.coldestCategory ? ', while <strong>' + story.coldestCategory.name + '</strong> is the coldest (' + fmtPct(story.coldestCategory.market_cap_change_24h) + ').' : '.'));
    }
    $('storyBody').innerHTML = p.map(function (t) { return '<p>' + t + '</p>'; }).join('') || '<p class="muted">Not enough data to tell today\u2019s story.</p>';
    drawCategoryChart(story.trackedCategories.slice(0, 8));
  }

  function drawCategoryChart(cats) {
    var canvas = $('categoryChart');
    if (!canvas || !canvas.getContext || !cats.length) return;
    var ctx = canvas.getContext('2d');
    var W = canvas.width, H = canvas.height;
    ctx.clearRect(0, 0, W, H);
    var maxAbs = Math.max.apply(null, cats.map(function (c) { return Math.abs(c.market_cap_change_24h); }).concat([1]));
    var rowH = H / cats.length;
    var labelW = 210, barMax = W - labelW - 70;
    ctx.font = '13px sans-serif';
    cats.forEach(function (c, i) {
      var y = i * rowH + rowH / 2;
      var w = (Math.abs(c.market_cap_change_24h) / maxAbs) * barMax;
      ctx.fillStyle = '#93a3b1';
      ctx.textAlign = 'right';
      var name = c.name.length > 26 ? c.name.slice(0, 25) + '…' : c.name;
      ctx.fillText(name, labelW - 10, y + 4);
      ctx.fillStyle = c.market_cap_change_24h >= 0 ? '#3fb96f' : '#e05d5d';
      ctx.fillRect(labelW, y - 8, Math.max(w, 2), 16);
      ctx.fillStyle = '#e8eef4';
      ctx.textAlign = 'left';
      ctx.fillText(fmtPct(c.market_cap_change_24h), labelW + w + 8, y + 4);
    });
  }

  $('searchInput').addEventListener('input', renderTable);
  $('sortSelect').addEventListener('change', renderTable);
  $('cleanOnly').addEventListener('change', renderTable);
  loadData();
})();
