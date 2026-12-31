/* 译忆 AlignMem · terms.js
 * 术语层：从已对齐语段中抽取双语术语候选（频次 + 共现 + 边界过滤），并对已确认术语做译法校验。
 * 候选只提供证据与排序，是否入库由译者决定。
 */
(function (root) {
  'use strict';

  var D = root.AM_DATA || { stopEn: [], stopZhChars: '', stopZhWords: [] };

  function escapeRe(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

  function hasEnStopWord(gram) {
    var parts = gram.toLowerCase().split(' ');
    for (var i = 0; i < parts.length; i++) {
      if (D.stopEn.indexOf(parts[i]) >= 0) return true;
    }
    return /^\d+$/.test(gram.replace(/\s/g, ''));
  }

  // 英文候选：1–3 词组合，要求出现于至少 2 组语段
  function enCandidates(pairs, minFreq) {
    var counts = {};   // 候选串 -> 出现语段数
    var byPair = {};   // 候选串 -> {段号:true}
    pairs.forEach(function (p, idx) {
      var text = String(p.src || '')
        .replace(/[^A-Za-z0-9\-\s']/g, ' ')
        .replace(/\s+/g, ' ').trim();
      if (!text) return;
      var ws = text.split(' ');
      var seen = {};
      for (var n = 1; n <= 3; n++) {
        for (var i = 0; i + n <= ws.length; i++) {
          var gram = ws.slice(i, i + n).join(' ');
          if (gram.length < 3) continue;
          if (hasEnStopWord(gram)) continue;
          if (gram.indexOf('-') === 0) continue;
          var key = gram.toLowerCase();
          if (seen[key]) continue;
          seen[key] = 1;
          counts[key] = (counts[key] || 0) + 1;
          (byPair[key] = byPair[key] || {})[idx] = 1;
        }
      }
    });
    var list = Object.keys(counts)
      .filter(function (k) { return counts[k] >= minFreq; })
      .map(function (k) { return { term: k, freq: counts[k], pairs: Object.keys(byPair[k]).map(Number) }; });
    // 与更长候选同频的短串不再单列（digital / twin 让位于 digital twin）
    return list.filter(function (a) {
      return !list.some(function (b) {
        return b.term !== a.term && b.freq === a.freq &&
          (' ' + b.term + ' ').indexOf(' ' + a.term + ' ') >= 0;
      });
    });
  }

  // 中文候选：2–5 字串，出现于至少 2 组语段；与更长候选同频时只保留更长者
  function zhCandidates(pairs, minFreq) {
    var counts = {}, byPair = {};
    pairs.forEach(function (p, idx) {
      var text = String(p.tgt || '').replace(/[^\u4e00-\u9fa5]+/g, '|');
      var runs = text.split('|').filter(function (r) { return r.length >= 2; });
      var seen = {};
      runs.forEach(function (run) {
        for (var n = 2; n <= 5; n++) {
          for (var i = 0; i + n <= run.length; i++) {
            var gram = run.substr(i, n);
            if (seen[gram]) continue;
            if (badZh(gram)) continue;
            seen[gram] = 1;
            counts[gram] = (counts[gram] || 0) + 1;
            (byPair[gram] = byPair[gram] || {})[idx] = 1;
          }
        }
      });
    });
    var list = Object.keys(counts)
      .filter(function (k) { return counts[k] >= minFreq; })
      .map(function (k) { return { term: k, freq: counts[k], pairs: Object.keys(byPair[k]).map(Number) }; });
    // 去掉"被更长同频候选完全覆盖"的短串
    return list.filter(function (a) {
      return !list.some(function (b) {
        return b.term !== a.term && b.freq === a.freq && b.term.indexOf(a.term) >= 0;
      });
    });
  }

  function badZh(gram) {
    if (D.stopZhWords.indexOf(gram) >= 0) return true;
    for (var i = 0; i < gram.length; i++) {
      if (D.stopZhChars.indexOf(gram[i]) >= 0) return true;   // 含虚词/介词即视为噪声
      if ('，。、；：！？（）'.indexOf(gram[i]) >= 0) return true;
    }
    return false;
  }

  // 候选配对：同一英文候选所在语段里，中文候选的共现比例，再按"长度适配度"加权
  // 长度适配度：中文候选长度越接近 英文长度 × 语料长度比，越可能是该词的对应术语
  function pairUp(enList, zhList, pairs, ratio) {
    var r = ratio || 0.35;
    var seed = {};
    (D.seed || []).forEach(function (x) { seed[x.s.toLowerCase() + '||' + x.t] = 1; });
    var out = [];
    enList.forEach(function (en) {
      var cooc = {};
      en.pairs.forEach(function (idx) {
        var tgt = String((pairs[idx] || {}).tgt || '');
        zhList.forEach(function (z) {
          if (tgt.indexOf(z.term) >= 0) cooc[z.term] = (cooc[z.term] || 0) + 1;
        });
      });
      var rows = Object.keys(cooc).map(function (key) {
        var expect = Math.max(1.5, en.term.replace(/\s/g, '').length * r);
        var fit = Math.exp(-Math.abs(key.length - expect) / expect * 1.2);
        return {
          source: en.term, target: key, cooc: cooc[key], enFreq: en.freq,
          cover: cooc[key] / en.freq, fit: Math.round(fit * 100) / 100,
          score: Math.round((cooc[key] / en.freq * fit + (seed[en.term.toLowerCase() + '||' + key] ? 0.45 : 0)) * 100) / 100
        };
      }).filter(function (x) { return x.cover >= 0.6; });

      rows.sort(function (a, b) {
        if (b.score !== a.score) return b.score - a.score;
        return b.target.length - a.target.length;
      }).slice(0, 2).forEach(function (x) { out.push(x); });
    });
    return out.sort(function (a, b) {
      if (b.score !== a.score) return b.score - a.score;
      return b.cooc - a.cooc;
    });
  }

  // 抽取入口：返回去重后的候选列表（同一英文只保留并列第一的候选，其余作为备选）
  function extract(pairs, opts) {
    opts = opts || {};
    var minFreq = opts.minFreq || 2;
    var en = enCandidates(pairs, minFreq);
    var zh = zhCandidates(pairs, minFreq);
    var rows = pairUp(en, zh, pairs, opts.ratio);

    var best = {};
    rows.forEach(function (r) {
      if (!best[r.source] || r.cooc > best[r.source].cooc) best[r.source] = r;
    });
    // 标记同一英文存在第二种高频译法的情况（译法不统一线索）
    var multi = {};
    rows.forEach(function (r) {
      if (r.cooc >= 2 && r.score >= 0.35) (multi[r.source] = multi[r.source] || []).push(r.target);
    });

    var seen = {};
    return rows
      .filter(function (r) {
        var key = r.source.toLowerCase() + '||' + r.target;
        if (seen[key]) return false;
        seen[key] = 1;
        return true;
      })
      .filter(function (r) { return best[r.source] === r || r.cooc >= 2; })
      .map(function (r) {
        var alts = (multi[r.source] || []).filter(function (t) { return t !== r.target; });
        return {
          source: r.source,
          target: r.target,
          cooc: r.cooc,
          enFreq: r.enFreq,
          score: r.score,
          isBest: best[r.source] === r,
          alt: alts
        };
      })
      .sort(function (a, b) {
        if (a.isBest !== b.isBest) return a.isBest ? -1 : 1;
        if (b.cooc !== a.cooc) return b.cooc - a.cooc;
        return b.source.length - a.source.length;
      });
  }

  // 术语校验：原文命中术语而译文未采用标准译法 → 提示；另检查术语库自身是否有重复源术语
  function validate(terms, pairs) {
    var issues = [], seen = {};
    terms.forEach(function (t) {
      var key = t.source.toLowerCase();
      if (seen[key]) {
        issues.push({
          type: 'duplicate', pairIndex: -1, term: t,
          message: '术语库中「' + t.source + '」重复登记（译法：' + seen[key] + ' / ' + t.target + '）'
        });
      }
      seen[key] = t.target;
    });
    pairs.forEach(function (p, idx) {
      var src = String(p.src || ''), tgt = String(p.tgt || '');
      if (!src || !tgt) return;
      terms.forEach(function (t) {
        if (!containsTerm(src, t.source)) return;
        if (containsTerm(tgt, t.target)) return;
        issues.push({
          type: 'variant', pairIndex: idx, term: t,
          message: '第 ' + (idx + 1) + ' 段原文含「' + t.source + '」，译文未见规定译法「' + t.target + '」'
        });
      });
    });
    return issues;
  }

  function containsTerm(text, term) {
    if (!term) return false;
    if (/^[\u4e00-\u9fa5]/.test(term)) return text.indexOf(term) >= 0;
    return new RegExp('(^|[^A-Za-z])' + escapeRe(term) + '($|[^A-Za-z])', 'i').test(text);
  }

  root.AM_TERMS = {
    extract: extract,
    validate: validate,
    containsTerm: containsTerm,
    enCandidates: enCandidates,
    zhCandidates: zhCandidates
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
