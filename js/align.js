/* 译忆 AlignMem · align.js
 * 对齐层：分段、语料长度比例标定、长度比例动态对齐（Gale-Church 思路）、配对质量提示。
 * 只做"如何把两个单语句表配成段对"，不涉及记忆库检索与术语，故与 tm.js、terms.js 解耦。
 */
(function (root) {
  'use strict';

  var MOVES = [[1, 1], [2, 1], [1, 2], [2, 2], [1, 0], [0, 1]];
  var PENALTY_UNTRANSLATED = 1.2;  // 只有原文、没有译文
  var PENALTY_EXTRA = 2.2;         // 只有译文、没有原文
  var BLOCK_COST = 2.0;            // 每多合并一段，增加一点基础代价，避免过度合并
  var RATIO_TOLERANCE = 1.6;      // 单对长度比偏离基准超过该倍数即提示"长度异常"

  // 字符长度：中文按字计，英文按可见字符计（去空格）
  function charLen(s) {
    if (!s) return 0;
    return String(s).replace(/\s+/g, '').length;
  }

  // 分段：line = 每行一段；blank = 空行分段（段内可换行）
  function splitSegments(text, mode) {
    if (!text) return [];
    var t = String(text).replace(/\r\n?/g, '\n');
    var arr;
    if (mode === 'blank') {
      arr = t.split(/\n\s*\n/);
    } else {
      arr = t.split(/\n/);
    }
    return arr.map(function (x) { return x.replace(/\s+/g, ' ').trim(); })
      .filter(function (x) { return x.length > 0; });
  }

  // 用全篇字符总量标定"译文/原文"的长度比基准，例如英译中约为 0.4–0.5
  function estimateRatio(srcList, tgtList) {
    var s = 0, t = 0;
    srcList.forEach(function (x) { s += charLen(x); });
    tgtList.forEach(function (x) { t += charLen(x); });
    if (!s || !t) return 0.5;
    var r = t / s;
    return Math.min(3, Math.max(0.12, r));
  }

  // 单对置信度：长度比越接近基准越可信（0–1）
  function confidence(src, tgt, r) {
    var s = Math.max(1, charLen(src));
    var t = charLen(tgt);
    if (!t) return 0;
    var dev = Math.abs(Math.log((t / s) / r));
    var conf = Math.exp(-dev * 1.35);
    return Math.round(conf * 100) / 100;
  }

  // 块代价：对于 (di 段原文, dj 段译文) 的组合
  function blockCost(sl, tl, i, j, di, dj, r) {
    if (di > 0 && dj === 0) return PENALTY_UNTRANSLATED * di;
    if (di === 0 && dj > 0) return PENALTY_EXTRA * dj;
    var s = 0, t = 0, k;
    for (k = 0; k < di; k++) s += Math.max(1, sl[i + k]);
    for (k = 0; k < dj; k++) t += Math.max(1, tl[j + k]);
    var dev = Math.abs(Math.log((t / s) / r));
    return dev * 2 + (di + dj - 2) * BLOCK_COST;
  }

  // 动态规划对齐；返回 [{src, tgt}]，允许一源多译、多源一译与空对
  function alignSegments(srcList, tgtList, opts) {
    opts = opts || {};
    var r = opts.ratio || estimateRatio(srcList, tgtList);
    var n = srcList.length, m = tgtList.length;
    var sl = srcList.map(charLen), tl = tgtList.map(charLen);
    var i, j, best, bt, cand, c, d;

    // dp[i][j] = 处理完 i 段原文、j 段译文的最小代价
    var dp = [], back = [];
    for (i = 0; i <= n; i++) { dp.push(new Array(m + 1)); back.push(new Array(m + 1)); }
    dp[0][0] = 0;
    for (i = 0; i <= n; i++) {
      for (j = 0; j <= m; j++) {
        if (i === 0 && j === 0) continue;
        best = Infinity; bt = null;
        for (c = 0; c < MOVES.length; c++) {
          var di = MOVES[c][0], dj = MOVES[c][1];
          if (i - di < 0 || j - dj < 0) continue;
          if (dp[i - di][j - dj] === undefined || dp[i - di][j - dj] === Infinity) continue;
          cand = dp[i - di][j - dj] + blockCost(sl, tl, i - di, j - dj, di, dj, r);
          if (cand < best) { best = cand; bt = MOVES[c]; }
        }
        dp[i][j] = best; back[i][j] = bt;
      }
    }

    // 回溯
    var path = [];
    i = n; j = m;
    while (i > 0 || j > 0) {
      var mv = back[i][j];
      if (!mv) { mv = i > 0 ? [1, 0] : [0, 1]; }
      path.push({ i: i - mv[0], j: j - mv[1], di: mv[0], dj: mv[1] });
      i -= mv[0]; j -= mv[1];
    }
    path.reverse();

    return path.map(function (p) {
      var src = srcList.slice(p.i, p.i + p.di).join(' ');
      var tgt = tgtList.slice(p.j, p.j + p.dj).join('');
      return {
        src: src,
        tgt: tgt,
        ratio: Math.round((charLen(tgt) / Math.max(1, charLen(src))) * 100) / 100,
        conf: confidence(src, tgt, r),
        flag: flagOf(src, tgt, r),
        ok: false
      };
    });
  }

  // 单对质量提示，仅作人工核对线索，不代替判断
  function flagOf(src, tgt, r) {
    if (!src) return '译文多出';
    if (!tgt) return '疑似漏译';
    var ratio = charLen(tgt) / Math.max(1, charLen(src));
    if (ratio > r * RATIO_TOLERANCE) return '长度偏长';
    if (ratio < r / RATIO_TOLERANCE) return '长度偏短';
    return '';
  }

  // 语段比率的中位数：用于第二轮标定，避免总长被"部分未译"的文本带偏
  function medianRatio(pairs) {
    var arr = pairs.filter(function (p) { return p.ratio > 0 && p.src && p.tgt; })
      .map(function (p) { return p.ratio; })
      .sort(function (a, b) { return a - b; });
    if (!arr.length) return 0;
    var mid = Math.floor(arr.length / 2);
    return arr.length % 2 ? arr[mid] : (arr[mid - 1] + arr[mid]) / 2;
  }

  // 入口：文本 → 配对
  function run(srcText, tgtText, settings) {
    settings = settings || {};
    var mode = settings.segMode || 'line';
    var src = splitSegments(srcText, mode);
    var tgt = splitSegments(tgtText, mode);
    var r = estimateRatio(src, tgt);
    var pairs;
    if (settings.alignMode === 'line' || src.length === tgt.length) {
      var len = Math.max(src.length, tgt.length);
      pairs = [];
      for (var k = 0; k < len; k++) {
        var s = src[k] || '', t = tgt[k] || '';
        pairs.push({
          src: s, tgt: t,
          ratio: Math.round((charLen(t) / Math.max(1, charLen(s))) * 100) / 100,
          conf: confidence(s, t, r),
          flag: flagOf(s, t, r), ok: false
        });
      }
    } else {
      // 第一轮：用总长比例取初值；第二轮：用配对结果的中位比率重新标定，纠正"部分未译"造成的偏差
      pairs = alignSegments(src, tgt, { ratio: r });
      var r2 = medianRatio(pairs);
      if (r2 && Math.abs(Math.log(r2 / r)) > 0.15) {
        r = r2;
        pairs = alignSegments(src, tgt, { ratio: r });
      }
    }
    return {
      pairs: pairs,
      ratio: Math.round(r * 1000) / 1000,
      srcCount: src.length,
      tgtCount: tgt.length,
      strategy: (settings.alignMode === 'line' || src.length === tgt.length) ? '逐行 1:1' : '长度比例动态对齐'
    };
  }

  root.AM_ALIGN = {
    charLen: charLen,
    splitSegments: splitSegments,
    estimateRatio: estimateRatio,
    confidence: confidence,
    alignSegments: alignSegments,
    flagOf: flagOf,
    run: run
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
