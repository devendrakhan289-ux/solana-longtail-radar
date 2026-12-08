/*
 * scoring.js — transparent momentum scoring + risk flags for Solana Long-Tail Radar.
 *
 * Pure functions, no dependencies. Works in the browser (global `LTScoring`)
 * and in Node (`require('./scoring.js')`) so the exact same logic that renders
 * the page can be unit-tested headlessly.
 *
 * Momentum score (0–100), documented in README.md:
 *   score = round(100 * (0.45 * s24 + 0.30 * s7d + 0.25 * sTurnover))
 *   s24       = clamp((price_change_24h_%  + 30) / 60,  0, 1)   // -30%..+30%
 *   s7d       = clamp((price_change_7d_%   + 50) / 100, 0, 1)   // -50%..+50%
 *   sTurnover = clamp((24h_volume / market_cap) / 0.5,  0, 1)   // >=50% turnover = max
 * Missing inputs contribute 0 for that component (and are reported in `parts`).
 */
(function (root) {
  'use strict';

  function clamp01(x) {
    if (typeof x !== 'number' || Number.isNaN(x)) return 0;
    return Math.min(1, Math.max(0, x));
  }

  function pct24(coin) {
    if (typeof coin.price_change_percentage_24h_in_currency === 'number') {
      return coin.price_change_percentage_24h_in_currency;
    }
    return typeof coin.price_change_percentage_24h === 'number'
      ? coin.price_change_percentage_24h
      : null;
  }

  function pct7d(coin) {
    return typeof coin.price_change_percentage_7d_in_currency === 'number'
      ? coin.price_change_percentage_7d_in_currency
      : null;
  }

  function turnover(coin) {
    if (
      typeof coin.total_volume === 'number' &&
      typeof coin.market_cap === 'number' &&
      coin.market_cap > 0
    ) {
      return coin.total_volume / coin.market_cap;
    }
    return null;
  }

  function momentumScore(coin) {
    var p24 = pct24(coin);
    var p7 = pct7d(coin);
    var to = turnover(coin);
    var parts = {
      s24: p24 === null ? 0 : clamp01((p24 + 30) / 60),
      s7d: p7 === null ? 0 : clamp01((p7 + 50) / 100),
      sTurnover: to === null ? 0 : clamp01(to / 0.5),
      has24: p24 !== null,
      has7d: p7 !== null,
      hasTurnover: to !== null
    };
    var score = Math.round(100 * (0.45 * parts.s24 + 0.30 * parts.s7d + 0.25 * parts.sTurnover));
    return { score: score, parts: parts };
  }

  /*
   * Risk flags — plain, checkable rules (thresholds also shown in the UI):
   *   THIN_LIQUIDITY     24h volume < $50,000
   *   LOW_TURNOVER       24h volume / market cap < 2%
   *   EXTREME_VOLATILITY |24h price change| >= 40%
   *   MICRO_CAP          market cap < $1,000,000
   */
  function riskFlags(coin) {
    var flags = [];
    var to = turnover(coin);
    var p24 = pct24(coin);
    if (typeof coin.total_volume === 'number' && coin.total_volume < 50000) {
      flags.push({
        code: 'THIN_LIQUIDITY',
        label: 'Thin liquidity',
        detail: '24h volume is under $50k — hard to enter or exit at the quoted price.'
      });
    }
    if (to !== null && to < 0.02) {
      flags.push({
        code: 'LOW_TURNOVER',
        label: 'Low turnover',
        detail: '24h volume is under 2% of market cap — the price may be stale.'
      });
    }
    if (p24 !== null && Math.abs(p24) >= 40) {
      flags.push({
        code: 'EXTREME_VOLATILITY',
        label: 'Extreme 24h volatility',
        detail: 'Price moved 40% or more in 24h — momentum here cuts both ways.'
      });
    }
    if (typeof coin.market_cap === 'number' && coin.market_cap > 0 && coin.market_cap < 1000000) {
      flags.push({
        code: 'MICRO_CAP',
        label: 'Micro cap',
        detail: 'Market cap under $1M — a single wallet can move this market.'
      });
    }
    return flags;
  }

  /* Long tail = ranked beyond #100 by global market cap. */
  function isLongTail(coin) {
    return typeof coin.market_cap_rank === 'number' && coin.market_cap_rank > 100;
  }

  var api = {
    clamp01: clamp01,
    pct24: pct24,
    pct7d: pct7d,
    turnover: turnover,
    momentumScore: momentumScore,
    riskFlags: riskFlags,
    isLongTail: isLongTail
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.LTScoring = api;
})(typeof window !== 'undefined' ? window : globalThis);
