/* 译忆 AlignMem · app.js
 * 界面层：状态管理、五个视图的渲染与交互、本地持久化、文件导入导出。
 * 算法全部来自 align.js / tm.js / terms.js / exporters.js，此处只负责"接线"。
 */
(function () {
  'use strict';

  var D = window.AM_DATA, A = window.AM_ALIGN, T = window.AM_TM, TERM = window.AM_TERMS, X = window.AM_EXPORT;
  var KEY = 'alignmem.v1';

  var state = { langs: { src: 'en', tgt: 'zh' }, pairs: [], terms: [], cands: [], pending: '', seq: 1 };

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s === undefined || s === null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function fmt(n) { return (n || 0).toLocaleString('en-US'); }
  function debounce(fn, ms) {
    var t;
    return function () { var a = arguments, self = this; clearTimeout(t); t = setTimeout(function () { fn.apply(self, a); }, ms); };
  }
  var toastTimer;
  function toast(msg) {
    var el = $('toast'); el.textContent = msg; el.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { el.classList.remove('show'); }, 1900);
  }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) {} }
  var saveSoon = debounce(save, 250);

  /* ---------------- 状态读写 ---------------- */
  function tmEntries() {
    return state.pairs.filter(function (p) { return p.src && p.tgt; })
      .map(function (p) { return { id: p.id, src: p.src, tgt: p.tgt }; });
  }
  function newPair(src, tgt, extra) {
    var p = { id: 'p' + (state.seq++), src: src || '', tgt: tgt || '', ratio: 0, conf: 0, flag: '', ok: false };
    if (extra) { for (var k in extra) p[k] = extra[k]; }
    return p;
  }
  function confirmedCount() { return state.pairs.filter(function (p) { return p.ok; }).length; }

  /* ---------------- 01 对齐台 ---------------- */
  function doAlign() {
    var srcText = $('inSrc').value, tgtText = $('inTgt').value;
    if (!srcText.trim() && !tgtText.trim()) { toast('先把原文和译文粘进来'); return; }
    var r = A.run(srcText, tgtText, { segMode: $('segMode').value, alignMode: $('alignMode').value });
    state.pairs = r.pairs.map(function (p) {
      return newPair(p.src, p.tgt, { ratio: p.ratio, conf: p.conf, flag: p.flag, ok: false });
    });
    $('alignNote').innerHTML = '已对齐 ' + r.pairs.length + ' 组 · ' + r.strategy +
      ' · 原文 ' + r.srcCount + ' 段 / 译文 ' + r.tgtCount + ' 段 · 长度比基准 ' + r.ratio;
    renderAll();
    save();
    toast('已生成 ' + r.pairs.length + ' 组段对');
  }

  function pairHTML(p, i) {
    var sim = p.sim;
    var band = sim ? T.bandOf(sim) : null;
    var chips = [];
    chips.push('<span class="chip neutral">置信 ' + (p.conf || 0).toFixed(2) + '</span>');
    chips.push('<span class="chip neutral">长度比 ' + (p.ratio || 0) + '</span>');
    if (band) {
      var cls = band.id === 'c100' ? 'ok' : band.id === 'c50' ? 'mute' : 'info';
      chips.push('<span class="chip ' + cls + '">记忆库 ' + band.label + ' · ' + Math.round(sim * 100) + '%</span>');
    }
    if (p.flag) chips.push('<span class="chip warn">' + esc(p.flag) + '</span>');
    if (p.ok) chips.push('<span class="chip ok">已确认</span>');
    return '<article class="pair ' + (p.ok ? 'done' : '') + ' ' + (p.flag ? 'flagged' : '') + '" data-i="' + i + '">' +
      '<div class="pair-top"><span class="idx">#' + String(i + 1).padStart(2, '0') + '</span>' + chips.join('') +
      '<div class="pair-actions">' +
      '<button class="btn tiny" data-act="merge" data-i="' + i + '">合并下段</button>' +
      '<button class="btn tiny" data-act="ok" data-i="' + i + '">' + (p.ok ? '取消确认' : '标记已确认') + '</button>' +
      '<button class="del" data-act="del" data-i="' + i + '" title="删除该段对">删除</button>' +
      '</div></div>' +
      '<div class="pair-body">' +
      '<textarea class="ta src" data-i="' + i + '" spellcheck="false" placeholder="（空：该段无原文）">' + esc(p.src) + '</textarea>' +
      '<textarea class="ta tgt" data-i="' + i + '" spellcheck="false" placeholder="（空：该段无译文）">' + esc(p.tgt) + '</textarea>' +
      '</div></article>';
  }

  function renderPairs() {
    var entries = tmEntries();
    state.pairs.forEach(function (p) {
      p.sim = 0;
      if (!p.src || !p.tgt) return;
      var hit = T.search(p.src, entries, { limit: 1, min: 0.5, excludeId: p.id });
      p.sim = hit.length ? hit[0].score : 0;
    });
    if (!state.pairs.length) {
      $('pairList').innerHTML = '<div class="empty">还没有段对。粘贴文本后点「开始对齐」，或点右上角「载入示例」。</div>';
    } else {
      $('pairList').innerHTML = state.pairs.map(pairHTML).join('');
    }
    $('pairSummary').textContent = state.pairs.length + ' 组 · 已确认 ' + confirmedCount() +
      ' · 提示 ' + state.pairs.filter(function (p) { return !!p.flag; }).length;
  }

  /* ---------------- 02 记忆库 ---------------- */
  function bandClass(band) {
    return band.id === 'c100' ? 'ok' : band.id === 'c95' ? 'info' : band.id === 'c50' ? 'mute' : 'warn';
  }

  function hitHTML(hit, rank, query) {
    var ops = T.tokenDiff(query, hit.entry.src);
    var added = ops.filter(function (o) { return o.type === 'add'; }).map(function (o) { return o.text; });
    var removed = ops.filter(function (o) { return o.type === 'del'; }).map(function (o) { return o.text; });
    var marked = ops.map(function (o) {
      return o.type === 'add' ? '<mark>' + esc(o.text) + '</mark>' : esc(o.text);
    }).join(' ');
    var diffLine = '';
    if (added.length || removed.length) {
      diffLine = '<div class="tm-diff">差异：' +
        (added.length ? '库中本句多 <span>' + esc(added.slice(0, 6).join(' ')) + '</span> ' : '') +
        (removed.length ? '· 新句独有 <span>' + esc(removed.slice(0, 6).join(' ')) + '</span>' : '') +
        '</div>';
    }
    return '<div class="tm-hit ' + (rank === 0 ? 'best' : '') + '">' +
      '<div class="tm-hit-top"><span class="score">' + Math.round(hit.score * 100) + '%</span>' +
      '<span class="chip ' + bandClass(hit.band) + '">' + hit.band.label + '</span>' +
      '<span class="lbl">' + (rank === 0 ? '最佳匹配' : '备选 ' + (rank + 1)) + ' · ' + hit.band.name + '</span>' +
      '<span class="grow" style="margin-left:auto"></span>' +
      '<button class="btn tiny" data-copy="' + esc(hit.entry.tgt) + '">复制译文</button></div>' +
      '<div class="tm-src">' + marked + '</div>' +
      '<div class="tm-tgt">' + esc(hit.entry.tgt) + '</div>' + diffLine + '</div>';
  }

  function runSearch(silent) {
    var q = $('tmQuery').value.trim();
    state.tmQuery = q;
    var box = $('tmResults');
    if (q.length < 3) {
      box.innerHTML = '<div class="tm-empty">输入原文后自动检索；也可以先到「对齐台」载入示例。</div>';
      $('tmNote').textContent = '输入 3 个字符以上自动检索。';
      return;
    }
    var hits = T.search(q, tmEntries(), { limit: 3, min: 0.5 });
    if (!hits.length) {
      box.innerHTML = '<div class="tm-empty">记忆库里没有 50% 以上的相似句段。这句需要自己译，译完回到「对齐台」补进去，下次就有的用了。</div>';
      $('tmNote').textContent = '0 条命中';
      return;
    }
    box.innerHTML = hits.map(function (h, i) { return hitHTML(h, i, q); }).join('');
    $('tmNote').textContent = hits.length + ' 条命中，最高 ' + Math.round(hits[0].score * 100) + '%（' + hits[0].band.label + '）';
    if (!silent) saveSoon();
  }

  function renderTMSide() {
    var entries = tmEntries();
    $('tmCount').textContent = entries.length;
    $('tmLangs').textContent = state.langs.src + ' → ' + state.langs.tgt;
    $('tmConfirmed').textContent = confirmedCount();
    var confs = state.pairs.filter(function (p) { return p.conf; }).map(function (p) { return p.conf; });
    $('tmConf').textContent = confs.length ? (confs.reduce(function (a, b) { return a + b; }, 0) / confs.length).toFixed(2) : '—';
  }

  /* ---------------- 03 术语库 ---------------- */
  function extractCands() {
    if (!state.pairs.length) { toast('先对齐一批语段'); return; }
    state.cands = TERM.extract(state.pairs, { minFreq: 2 });
    renderCands();
    toast('抽取到 ' + state.cands.length + ' 条候选');
    saveSoon();
  }

  function adopted(term) {
    return state.terms.some(function (t) {
      return t.source.toLowerCase() === term.source.toLowerCase() && t.target === term.target;
    });
  }

  function renderCands() {
    var rows = state.cands.filter(function (c) { return c.isBest; });
    $('candCount').textContent = rows.length + ' 条';
    if (!rows.length) {
      $('candList').innerHTML = '<div class="empty">还没有候选。点上方「抽取术语候选」。</div>';
      return;
    }
    $('candList').innerHTML = rows.map(function (c, i) {
      var isAd = adopted(c);
      return '<div class="cand ' + (isAd ? 'adopted' : '') + '">' +
        '<span class="src-t">' + esc(c.source) + '</span><span class="arrow">→</span>' +
        '<span class="tgt-t">' + esc(c.target) + '</span>' +
        '<span class="grow"></span>' +
        '<span class="chip neutral">共现 ' + c.cooc + '/' + c.enFreq + '</span>' +
        '<span class="chip mute">权重 ' + c.score + '</span>' +
        (isAd ? '<span class="chip ok">已入库</span>'
          : '<button class="btn tiny" data-act="adopt" data-i="' + i + '">采纳</button>') +
        '</div>';
    }).join('');
    state.candRows = rows;
  }

  function renderTerms() {
    $('termCount').textContent = state.terms.length + ' 条';
    if (!state.terms.length) {
      $('termList').innerHTML = '<div class="empty">术语库还是空的。从左侧候选里「采纳」，或在上方手工添加。</div>';
    } else {
      $('termList').innerHTML = state.terms.map(function (t, i) {
        return '<div class="term-row"><span class="src-t">' + esc(t.source) + '</span><span class="arrow">→</span>' +
          '<span class="tgt-t">' + esc(t.target) + '</span>' +
          '<span class="chip mute">' + esc(t.cooc ? '共现 ' + t.cooc : '手工') + '</span>' +
          '<button class="del rm" data-act="delterm" data-i="' + i + '">移除</button></div>';
      }).join('');
    }
    var issues = TERM.validate(state.terms, state.pairs);
    $('issueCount').textContent = issues.length + ' 条提示';
    $('termIssues').innerHTML = issues.length ? issues.map(function (is) {
      return '<div class="issue ' + (is.type === 'duplicate' ? 'bad' : 'warn') + '">' +
        (is.pairIndex < 0 ? '<span class="where">术语库</span>' : '') + esc(is.message) + '</div>';
    }).join('') : '<div class="empty">术语与译文暂未发现冲突。</div>';
  }

  function addTerm(source, target, cooc) {
    source = (source || '').trim(); target = (target || '').trim();
    if (!source || !target) { toast('源术语和译法都要填'); return; }
    if (adopted({ source: source, target: target })) { toast('这条术语已经在库里'); return; }
    state.terms.push({ source: source, target: target, cooc: cooc || 0, src: cooc ? '抽取' : '手工' });
    renderTerms(); renderAssets(); save();
    toast('已加入术语库：' + source + ' → ' + target);
  }

  /* ---------------- 04 资产与导出 ---------------- */
  function calcSavings(silent) {
    var text = $('inPending').value;
    state.pending = text;
    var segs = A.splitSegments(text, 'line');
    if (!segs.length) { $('savingsBox').innerHTML = '<div class="empty">没有待译句段，先粘贴几行。</div>'; return; }
    var r = T.savings(segs, tmEntries());
    var maxCount = Math.max.apply(null, r.bands.map(function (b) { return b.count; }).concat([1]));
    $('savingsBox').innerHTML = r.bands.map(function (b) {
      var w = b.count ? Math.max(6, Math.round(b.count / maxCount * 100)) : 0;
      return '<div class="bar-row"><span class="bl">' + b.band.label + '</span>' +
        '<span class="bar-track"><span class="bar-fill ' + (b.count ? '' : 'dim') + '" style="width:' + (b.count ? w : 100) + '%;opacity:' + (b.count ? 1 : .25) + '"></span></span>' +
        '<span class="bv">' + b.count + ' 句 · ' + Math.round(b.saved) + ' 字</span></div>';
    }).join('') +
      '<div class="savings-total">共 ' + segs.length + ' 句、' + fmt(r.total) + ' 字符；按区间折扣估算可节省 <b>' + fmt(r.saved) +
      '</b> 字符，复用率 <b>' + r.rate + '%</b>。</div>';
    $('kpiRate').textContent = r.rate + '%';
    $('kpiSaved').textContent = '约省 ' + fmt(r.saved) + ' 字符';
    $('calcNote').textContent = '折扣模型：100% × 0.9、95–99% × 0.6、85–94% × 0.4、75–84% × 0.2、<75% × 0.05。';
    if (!silent) { saveSoon(); }
  }

  function renderAssets() {
    var srcChars = 0;
    state.pairs.forEach(function (p) { srcChars += A.charLen(p.src); });
    $('kpiPairs').textContent = state.pairs.length;
    $('kpiPairs').nextElementSibling.textContent = '已确认 ' + confirmedCount();
    $('kpiSrcChars').textContent = fmt(srcChars);
    $('kpiTM').textContent = tmEntries().length;
    $('kpiTerms').textContent = state.terms.length;
    $('pendingMeta').textContent = A.splitSegments($('inPending').value, 'line').length + ' 段';
  }

  function exportTMX() {
    var pairs = state.pairs.filter(function (p) { return p.src && p.tgt; });
    if (!pairs.length) { toast('没有可导出的段对'); return; }
    var name = 'AlignMem-' + X.stamp() + '.tmx';
    X.download(name, X.buildTMX(pairs, state.langs), 'application/xml');
    toast('已导出 ' + name + '（' + pairs.length + ' 条记忆库条目）');
  }
  function exportTBX() {
    if (!state.terms.length) { toast('术语库为空，无可导出'); return; }
    var name = 'AlignMem-terms-' + X.stamp() + '.tbx';
    X.download(name, X.buildTBX(state.terms, state.langs), 'application/xml');
    toast('已导出 ' + name + '（' + state.terms.length + ' 条术语）');
  }
  function exportCSVpairs() {
    var name = 'AlignMem-pairs-' + X.stamp() + '.csv';
    X.download(name, X.exportPairsCSV(state.pairs), 'text/csv');
    toast('已导出对齐表 CSV');
  }
  function exportCSVterms() {
    var name = 'AlignMem-terms-' + X.stamp() + '.csv';
    X.download(name, X.exportTermsCSV(state.terms), 'text/csv');
    toast('已导出术语表 CSV');
  }
  function exportJSON() {
    var name = 'AlignMem-project-' + X.stamp() + '.json';
    X.download(name, X.exportProjectJSON(state), 'application/json');
    toast('已导出项目 JSON');
  }

  /* ---------------- 导入 ---------------- */
  function mergePairs(rows) {
    var added = 0;
    rows.forEach(function (r) {
      if (!r.src || !r.tgt) return;
      var dup = state.pairs.some(function (p) {
        return T.normalize(p.src) === T.normalize(r.src) && T.normalize(p.tgt) === T.normalize(r.tgt);
      });
      if (dup) return;
      state.pairs.push(newPair(r.src, r.tgt, { ratio: 0, conf: 0.9, flag: '', ok: true }));
      added++;
    });
    return added;
  }

  function handleFile(file) {
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () {
      var text = String(reader.result || ''), n = 0;
      try {
        if (/\.json$/i.test(file.name)) {
          var obj = JSON.parse(text);
          n = mergePairs(obj.pairs || []);
          (obj.terms || []).forEach(function (t) { if (!adopted(t)) { state.terms.push(t); } });
          $('importNote').textContent = '已合并 ' + n + ' 条语段、' + (obj.terms || []).length + ' 条术语（重复项已跳过）。';
        } else {
          var rows = X.parseTMX(text);
          if (!rows) { toast('这个 TMX 解析失败，请检查文件'); return; }
          n = mergePairs(rows);
          $('importNote').textContent = '已从 TMX 合并 ' + n + ' 条语段（按原文+译文去重）。';
        }
        renderAll(); save();
        if (n) { $('inSrc').value = state.pairs.map(function (p) { return p.src; }).join('\n'); $('inTgt').value = state.pairs.map(function (p) { return p.tgt; }).join('\n'); }
        toast('导入完成，新增 ' + n + ' 条');
      } catch (e) {
        toast('导入失败：' + e.message);
      }
    };
    reader.readAsText(file, 'utf-8');
  }

  /* ---------------- 渲染总控 ---------------- */
  function renderAll() {
    $('chipPairs').textContent = state.pairs.length;
    $('chipTM').textContent = tmEntries().length;
    $('chipTerms').textContent = state.terms.length;
    $('srcMeta').textContent = A.splitSegments($('inSrc').value, $('segMode').value).length + ' 段';
    $('tgtMeta').textContent = A.splitSegments($('inTgt').value, $('segMode').value).length + ' 段';
    renderPairs();
    renderTMSide();
    renderCands();
    renderTerms();
    renderAssets();
    if ($('inPending').value.trim()) calcSavings(true);
  }

  /* ---------------- 示例 / 清空 ---------------- */
  function loadDemo() {
    state = { langs: { src: 'en', tgt: 'zh' }, pairs: [], terms: [], cands: [], pending: '', seq: 1 };
    var demo = D.demo;
    state.pairs = demo.src.map(function (s, i) { return newPair(s, demo.tgt[i]); });
    var r = A.estimateRatio(demo.src, demo.tgt);
    state.pairs.forEach(function (p) {
      p.ratio = Math.round((A.charLen(p.tgt) / Math.max(1, A.charLen(p.src))) * 100) / 100;
      p.conf = A.confidence(p.src, p.tgt, r);
      p.flag = A.flagOf(p.src, p.tgt, r);
      p.ok = true;
    });
    $('inSrc').value = demo.src.join('\n');
    $('inTgt').value = demo.tgt.join('\n');
    $('inPending').value = demo.pending.join('\n');
    state.pending = $('inPending').value;
    state.cands = TERM.extract(state.pairs, { minFreq: 2 });
    // 示例默认采纳前 6 条候选，便于直接查看术语库与校验效果
    state.cands.slice(0, 6).forEach(function (c) {
      state.terms.push({ source: c.source, target: c.target, cooc: c.cooc, src: '抽取' });
    });
    $('tmQuery').value = 'The digital twin is updated with real-time data from the sensor network every two seconds.';
    state.tmQuery = $('tmQuery').value;
    $('alignNote').innerHTML = '示例已载入：10 组语段 · 长度比基准 ' + (Math.round(r * 1000) / 1000) + ' · 动态对齐结果可直接编辑';
    renderAll();
    runSearch(true);
    calcSavings(true);
    save();
  }

  function clearAll() {
    if (!confirm('清空当前项目的全部语段、术语与本地缓存？此操作不可撤销。')) return;
    try { localStorage.removeItem(KEY); } catch (e) {}
    state = { langs: { src: 'en', tgt: 'zh' }, pairs: [], terms: [], cands: [], pending: '', seq: 1 };
    ['inSrc', 'inTgt', 'inPending', 'tmQuery', 'inTermSrc', 'inTermTgt'].forEach(function (id) { $(id).value = ''; });
    $('tmResults').innerHTML = '<div class="tm-empty">输入原文后自动检索；也可以先到「对齐台」载入示例。</div>';
    $('savingsBox').innerHTML = '';
    $('kpiRate').textContent = '—'; $('kpiSaved').textContent = '尚未测算';
    $('alignNote').textContent = '已清空。粘贴新文本后点「开始对齐」。';
    renderAll(); toast('项目已清空');
  }

  /* ---------------- 视图切换 ---------------- */
  function showView(name) {
    var tabs = document.querySelectorAll('.tab');
    for (var i = 0; i < tabs.length; i++) {
      tabs[i].classList.toggle('active', tabs[i].dataset.view === name);
    }
    var views = document.querySelectorAll('.view');
    for (var j = 0; j < views.length; j++) {
      views[j].classList.toggle('active', views[j].id === 'view-' + name);
    }
    if (location.hash !== '#' + name) history.replaceState(null, '', '#' + name);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  /* ---------------- 事件绑定 ---------------- */
  function bind() {
    document.getElementById('tabbar').addEventListener('click', function (e) {
      var b = e.target.closest('.tab');
      if (b) showView(b.dataset.view);
    });

    $('btnDemo').addEventListener('click', loadDemo);
    $('btnClear').addEventListener('click', clearAll);
    $('btnAlign').addEventListener('click', doAlign);
    $('segMode').addEventListener('change', function () { renderAll(); });
    $('btnConfirmAll').addEventListener('click', function () {
      state.pairs.forEach(function (p) { p.ok = true; });
      renderAll(); save(); toast('全部标为已确认');
    });

    ['inSrc', 'inTgt'].forEach(function (id) {
      $(id).addEventListener('input', function () {
        $('srcMeta').textContent = A.splitSegments($('inSrc').value, $('segMode').value).length + ' 段';
        $('tgtMeta').textContent = A.splitSegments($('inTgt').value, $('segMode').value).length + ' 段';
      });
    });

    // 配对卡片：编辑、确认、删除、合并
    $('pairList').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-act]');
      if (!btn) return;
      var i = Number(btn.dataset.i), act = btn.dataset.act;
      if (act === 'ok') state.pairs[i].ok = !state.pairs[i].ok;
      if (act === 'del') state.pairs.splice(i, 1);
      if (act === 'merge' && state.pairs[i + 1]) {
        var cur = state.pairs[i], nxt = state.pairs[i + 1];
        cur.src = (cur.src + ' ' + nxt.src).trim();
        cur.tgt = (cur.tgt + nxt.tgt).trim();
        state.pairs.splice(i + 1, 1);
      }
      renderAll(); save();
    });
    $('pairList').addEventListener('change', function (e) {
      var ta = e.target.closest('textarea');
      if (!ta) return;
      var i = Number(ta.dataset.i), p = state.pairs[i];
      if (ta.classList.contains('src')) p.src = ta.value;
      if (ta.classList.contains('tgt')) p.tgt = ta.value;
      var r = A.estimateRatio(state.pairs.map(function (x) { return x.src; }), state.pairs.map(function (x) { return x.tgt; }));
      p.ratio = Math.round((A.charLen(p.tgt) / Math.max(1, A.charLen(p.src))) * 100) / 100;
      p.conf = A.confidence(p.src, p.tgt, r);
      p.flag = A.flagOf(p.src, p.tgt, r);
      renderAll(); save();
    });

    $('tmQuery').addEventListener('input', debounce(function () { runSearch(false); }, 260));
    $('btnSearch').addEventListener('click', function () { runSearch(false); });
    $('tmResults').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-copy]');
      if (!btn) return;
      var text = btn.getAttribute('data-copy');
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(function () { toast('译文已复制'); },
          function () { fallbackCopy(text); });
      } else { fallbackCopy(text); }
    });

    $('btnExtract').addEventListener('click', extractCands);
    $('btnAddTerm').addEventListener('click', function () {
      addTerm($('inTermSrc').value, $('inTermTgt').value, 0);
      $('inTermSrc').value = ''; $('inTermTgt').value = '';
    });
    $('candList').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-act="adopt"]');
      if (!btn) return;
      var c = (state.candRows || state.cands)[Number(btn.dataset.i)];
      addTerm(c.source, c.target, c.cooc);
    });
    $('termList').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-act="delterm"]');
      if (!btn) return;
      state.terms.splice(Number(btn.dataset.i), 1);
      renderCands(); renderTerms(); renderAssets(); save();
    });

    $('btnCalc').addEventListener('click', function () { calcSavings(false); });
    $('inPending').addEventListener('change', function () { calcSavings(false); });
    $('inPending').addEventListener('input', debounce(function () { renderAssets(); }, 300));

    $('btnTmx').addEventListener('click', exportTMX);
    $('btnTbx').addEventListener('click', exportTBX);
    $('btnCsv').addEventListener('click', exportCSVpairs);
    $('btnTermsCsv').addEventListener('click', exportCSVterms);
    $('btnJson').addEventListener('click', exportJSON);

    $('fileImport').addEventListener('change', function (e) { handleFile(e.target.files[0]); });
    var dz = $('dropZone');
    ['dragenter', 'dragover'].forEach(function (ev) {
      dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.add('over'); });
    });
    ['dragleave', 'drop'].forEach(function (ev) {
      dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.remove('over'); });
    });
    dz.addEventListener('drop', function (e) {
      if (e.dataTransfer.files && e.dataTransfer.files[0]) handleFile(e.dataTransfer.files[0]);
    });

    window.addEventListener('hashchange', function () {
      var name = location.hash.replace('#', '');
      if (name && document.getElementById('view-' + name)) showView(name);
    });
  }

  function fallbackCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); toast('译文已复制'); } catch (e) { toast('复制失败，请手动选中'); }
    ta.remove();
  }

  /* ---------------- 启动 ---------------- */
  function boot() {
    bind();
    var raw = null;
    try { raw = localStorage.getItem(KEY); } catch (e) {}
    if (raw) {
      try {
        var s = JSON.parse(raw);
        state = { langs: s.langs || { src: 'en', tgt: 'zh' }, pairs: s.pairs || [], terms: s.terms || [],
          cands: s.cands || [], pending: s.pending || '', seq: s.seq || (s.pairs || []).length + 1 };
        $('inSrc').value = state.pairs.map(function (p) { return p.src; }).join('\n');
        $('inTgt').value = state.pairs.map(function (p) { return p.tgt; }).join('\n');
        $('inPending').value = state.pending || '';
        $('tmQuery').value = state.tmQuery || '';
        renderAll();
        if ($('tmQuery').value) runSearch(true);
        calcSavings(true);
      } catch (e) { loadDemo(); }
    } else {
      loadDemo();
    }
    var name = location.hash.replace('#', '');
    showView(name && document.getElementById('view-' + name) ? name : 'align');
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
