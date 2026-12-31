/* 译忆 AlignMem · tm.js
 * 记忆库层：文本规范化、字符三元组相似度、匹配区间换算、逐词差异、复用收益测算。
 * 全部为纯函数，可在浏览器与 Node 中同样运行（测试见 tests/selftest.html）。
 */
(function (root) {
  'use strict';

  var BANDS = (root.AM_DATA && root.AM_DATA.bands) || [];

  // 规范化：小写、全角转半角、去掉标点与多余空白，仅保留字母/汉字/数字
  function normalize(s) {
    return String(s || '')
      .toLowerCase()
      .replace(/[\uFF01-\uFF5E]/g, function (ch) { return String.fromCharCode(ch.charCodeAt(0) - 0xFEE0); })
      .replace(/[^\u4e00-\u9fa5a-z0-9]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function words(s) {
    var t = String(s || '')
      .replace(/[\u4e00-\u9fa5]/g, function (ch) { return ' ' + ch + ' '; })
      .replace(/[^a-zA-Z0-9\u4e00-\u9fa5']+/g, ' ')
      .trim();
    return t ? t.split(/\s+/) : [];
  }

  // 字符三元组（跨语言通用，不依赖分词）
  function trigrams(s) {
    var n = normalize(s).replace(/ /g, '');
    var set = {};
    if (n.length === 0) return set;
    if (n.length < 3) { set[n] = 1; return set; }
    for (var i = 0; i <= n.length - 3; i++) set[n.substr(i, 3)] = 1;
    return set;
  }

  function dice(a, b) {
    var ka = Object.keys(a), kb = Object.keys(b);
    if (!ka.length || !kb.length) return 0;
    var inter = 0;
    ka.forEach(function (k) { if (b[k]) inter++; });
    return (2 * inter) / (ka.length + kb.length);
  }

  // 相似度：完全相同记 1；否则取三元组 Dice 与词集合 Dice 的较大者，再按长度差收缩
  function similarity(query, candidate) {
    var q = normalize(query), c = normalize(candidate);
    if (!q || !c) return 0;
    if (q === c) return 1;
    var s1 = dice(trigrams(query), trigrams(candidate));
    var w1 = dice(toSet(words(query)), toSet(words(candidate)));
    var base = Math.max(s1, w1 * 0.98);
    var lenPenalty = 1 - Math.min(0.25, Math.abs(q.length - c.length) / Math.max(q.length, c.length) * 0.6);
    var score = Math.max(0, Math.min(0.999, base * lenPenalty));
    return Math.round(score * 10000) / 10000;
  }

  function toSet(arr) {
    var o = {};
    arr.forEach(function (k) { o[k] = 1; });
    return o;
  }

  function bandOf(score) {
    for (var i = 0; i < BANDS.length; i++) {
      if (score >= BANDS[i].lo && score <= BANDS[i].hi + 0.0001) return BANDS[i];
    }
    return BANDS[BANDS.length - 1];
  }

  // 检索：返回按分数排序的前 limit 条（可排除某条自身，用于收益测算）
  function search(query, entries, opts) {
    opts = opts || {};
    var limit = opts.limit || 3, min = opts.min === undefined ? 0.5 : opts.min;
    var q = normalize(query);
    if (!q) return [];
    return entries
      .filter(function (e) { return e && e.src && (!opts.excludeId || e.id !== opts.excludeId); })
      .map(function (e) {
        var score = similarity(query, e.src);
        return { entry: e, score: score, band: bandOf(score) };
      })
      .filter(function (r) { return r.score >= min; })
      .sort(function (a, b) { return b.score - a.score; })
      .slice(0, limit);
  }

  // 逐词差异（最长公共子序列），用于把"新句"与"库中句"的增删标出来
  function tokenDiff(aText, bText) {
    var a = words(aText), b = words(bText);
    var n = a.length, m = b.length, i, j;
    var dp = [];
    for (i = 0; i <= n; i++) { dp.push(new Array(m + 1).fill(0)); }
    for (i = n - 1; i >= 0; i--) {
      for (j = m - 1; j >= 0; j--) {
        dp[i][j] = a[i].toLowerCase() === b[j].toLowerCase()
          ? dp[i + 1][j + 1] + 1
          : Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
    var out = [], x = 0, y = 0;
    while (x < n && y < m) {
      if (a[x].toLowerCase() === b[y].toLowerCase()) { out.push({ type: 'same', text: b[y] }); x++; y++; }
      else if (dp[x + 1][y] >= dp[x][y + 1]) { out.push({ type: 'del', text: a[x] }); x++; }
      else { out.push({ type: 'add', text: b[y] }); y++; }
    }
    while (x < n) { out.push({ type: 'del', text: a[x++] }); }
    while (y < m) { out.push({ type: 'add', text: b[y++] }); }
    return out;
  }

  // 复用收益：待译句段逐条取最佳匹配，按区间折扣估算可节省的译文字数
  function savings(segments, entries, opts) {
    var stat = {}, total = 0, saved = 0, i;
    BANDS.forEach(function (b) { stat[b.id] = { band: b, count: 0, words: 0, saved: 0 }; });
    segments.forEach(function (seg) {
      var len = String(seg || '').replace(/\s+/g, '').length;
      if (!len) return;
      var res = search(seg, entries, { limit: 1, min: 0.5, excludeId: opts && opts.excludeId });
      var score = res.length ? res[0].score : 0;
      var band = bandOf(score);
      var save = len * band.discount;
      total += len; saved += save;
      stat[band.id].count++; stat[band.id].words += len; stat[band.id].saved += save;
    });
    return {
      total: total,
      saved: Math.round(saved),
      rate: total ? Math.round(saved / total * 1000) / 10 : 0,
      bands: BANDS.map(function (b) { return stat[b.id]; })
    };
  }

  root.AM_TM = {
    normalize: normalize,
    words: words,
    trigrams: trigrams,
    similarity: similarity,
    bandOf: bandOf,
    search: search,
    tokenDiff: tokenDiff,
    savings: savings
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
