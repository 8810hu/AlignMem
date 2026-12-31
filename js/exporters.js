/* 译忆 AlignMem · exporters.js
 * 交换层：把对齐结果导出为行业标准格式（TMX 1.4 记忆库、TBX-Basic 术语库、CSV、项目 JSON），
 * 并把外部 TMX 读回来合并。导出的文件可直接导入 Trados / memoQ 等 CAT 工具。
 */
(function (root) {
  'use strict';

  function esc(s) {
    return String(s === undefined || s === null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
  }

  function nowIso() { return new Date().toISOString().replace(/\.\d+Z$/, 'Z'); }

  function stamp() {
    var d = new Date(), p = function (n) { return (n < 10 ? '0' : '') + n; };
    return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes());
  }

  // TMX 1.4：一句一对 <tu>，可被 Trados 直接作为翻译记忆库打开
  function buildTMX(pairs, opts) {
    opts = opts || {};
    var src = opts.srcLang || 'en', tgt = opts.tgtLang || 'zh';
    var body = pairs.filter(function (p) { return p.src && p.tgt; }).map(function (p, i) {
      return '  <tu tuid="' + (i + 1) + '" creationdate="' + nowIso() + '">\n' +
        '    <tuv xml:lang="' + esc(src) + '"><seg>' + esc(p.src) + '</seg></tuv>\n' +
        '    <tuv xml:lang="' + esc(tgt) + '"><seg>' + esc(p.tgt) + '</seg></tuv>\n' +
        '  </tu>';
    }).join('\n');
    return '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<tmx version="1.4">\n' +
      '  <header creationtool="AlignMem" creationtoolversion="' + (root.AM_DATA ? root.AM_DATA.version : '1.0') + '" ' +
      'segtype="sentence" o-tmf="AlignMem" adminlang="en" srclang="' + esc(src) + '" datatype="plaintext" ' +
      'creationdate="' + nowIso() + '"/>\n' +
      '  <body>\n' + body + '\n  </body>\n</tmx>\n';
  }

  // TBX-Basic：一条术语一个 termEntry，中英各一个 langSet
  function buildTBX(terms, opts) {
    opts = opts || {};
    var src = opts.srcLang || 'en', tgt = opts.tgtLang || 'zh';
    var body = terms.map(function (t, i) {
      return '  <termEntry id="c' + (i + 1) + '">\n' +
        '    <langSet xml:lang="' + esc(src) + '"><tig><term>' + esc(t.source) + '</term></tig></langSet>\n' +
        '    <langSet xml:lang="' + esc(tgt) + '"><tig><term>' + esc(t.target) + '</term></tig></langSet>\n' +
        '  </termEntry>';
    }).join('\n');
    return '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<!DOCTYPE tbx SYSTEM "tbx-basic.dtd">\n' +
      '<tbx style="dca" type="TBX-Basic" xml:lang="' + esc(src) + '" ' +
      'xmlns="urn:iso:std:iso:30042:ed-2">\n' +
      '  <header><fileDesc><sourceDesc><p>AlignMem export</p></sourceDesc></fileDesc></header>\n' +
      '  <body>\n' + body + '\n  </body>\n</tbx>\n';
  }

  function csvCell(v) {
    var s = String(v === undefined || v === null ? '' : v);
    if (/[",\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  // CSV 带 BOM，Excel 打开不乱码
  function buildCSV(rows, header) {
    var lines = [header.map(csvCell).join(',')];
    rows.forEach(function (r) { lines.push(r.map(csvCell).join(',')); });
    return '\uFEFF' + lines.join('\r\n') + '\r\n';
  }

  function exportPairsCSV(pairs, opts) {
    var B = (root.AM_DATA && root.AM_DATA.bands) || [];
    var rows = pairs.map(function (p, i) {
      var sim = p.sim === undefined ? '' : Math.round(p.sim * 100) + '%';
      var band = p.sim === undefined ? '' : (function () {
        for (var k = 0; k < B.length; k++) if (p.sim >= B[k].lo && p.sim <= B[k].hi + 0.0001) return B[k].label;
        return '';
      })();
      return [i + 1, p.src, p.tgt, p.ratio || '', p.conf === undefined ? '' : p.conf, band, sim, p.flag || '', p.ok ? '已确认' : '待确认'];
    });
    return buildCSV(rows, ['序号', '原文(源语言)', '译文(目标语言)', '长度比', '对齐置信度', '记忆库匹配区间', '记忆库相似度', '质量提示', '状态']);
  }

  function exportTermsCSV(terms) {
    var rows = terms.map(function (t, i) { return [i + 1, t.source, t.target, t.cooc || '', t.src || '手工添加']; });
    return buildCSV(rows, ['序号', '源术语', '标准译法', '共现语段数', '来源']);
  }

  function exportProjectJSON(state) {
    return JSON.stringify({
      app: 'AlignMem', version: (root.AM_DATA ? root.AM_DATA.version : '1.0'),
      exportedAt: nowIso(), langs: state.langs, pairs: state.pairs, terms: state.terms
    }, null, 2);
  }

  // 读回外部 TMX：取每条 <tu> 的前两种语言，返回 {src, tgt}
  function parseTMX(text) {
    var doc = new DOMParser().parseFromString(text, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) return null;
    var tus = doc.getElementsByTagName('tu'), out = [];
    for (var i = 0; i < tus.length; i++) {
      var tuvs = tus[i].getElementsByTagName('tuv'), segs = [];
      for (var j = 0; j < tuvs.length; j++) {
        var seg = tuvs[j].getElementsByTagName('seg')[0];
        segs.push({ lang: tuvs[j].getAttribute('xml:lang') || tuvs[j].getAttribute('lang') || '', text: seg ? seg.textContent : '' });
      }
      if (segs.length >= 2) out.push({ src: segs[0].text, tgt: segs[1].text, srcLang: segs[0].lang, tgtLang: segs[1].lang });
    }
    return out;
  }

  function download(filename, content, mime) {
    var blob = new Blob([content], { type: (mime || 'text/plain') + ';charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 1200);
    return filename;
  }

  root.AM_EXPORT = {
    esc: esc, buildTMX: buildTMX, buildTBX: buildTBX, buildCSV: buildCSV,
    exportPairsCSV: exportPairsCSV, exportTermsCSV: exportTermsCSV,
    exportProjectJSON: exportProjectJSON, parseTMX: parseTMX,
    download: download, stamp: stamp
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
