#!/usr/bin/env python3
"""Inject click-to-expand views (radial rings / step-by-step tree) with relation filters and
direction toggle into a graphify graph.html.

Usage:  python radial_focus.py <path-to-graph.html> [more.html ...]

Idempotent: re-running replaces the previously injected block. graphify regenerates
graph.html on every `update` / `export html`, so run this again after each rebuild.
Only the standard library is used; the page is edited in place (a .bak is not kept,
the file is derived output).
"""
import sys
from pathlib import Path

START = "<!-- graphify-radial:start -->"
END = "<!-- graphify-radial:end -->"

BLOCK = r"""
<!-- graphify-radial:start -->
<style>
#radial-panel{position:fixed;left:12px;top:12px;z-index:20;display:flex;flex-direction:column;gap:6px;
  width:max-content;max-width:440px;padding:8px 10px;border-radius:6px;font:12px system-ui,sans-serif;
  color:var(--text,#e0e0e0);background:var(--bg,#0f0f1a);border:1px solid var(--neighbor-border,#333);opacity:.96}
#radial-panel .rp-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
#radial-panel select,#radial-panel button{font:inherit;color:inherit;background:transparent;
  border:1px solid var(--neighbor-border,#333);border-radius:4px;padding:2px 8px;cursor:pointer}
#radial-panel option{color:#222;background:#fff}
#radial-panel button:disabled{opacity:.4;cursor:default}
#radial-panel summary{cursor:pointer}
#radial-panel .rp-filters{display:grid;grid-template-columns:1fr 1fr;gap:2px 14px;margin-top:4px}
#radial-panel label{display:flex;gap:5px;align-items:center;cursor:pointer;white-space:nowrap}
#radial-status{max-width:420px;white-space:normal;opacity:.85}
</style>
<script>
(function () {
  // Globals declared with const/let by graphify's page script are visible here (same global scope).
  if (typeof network === 'undefined' || typeof nodesDS === 'undefined' || typeof edgesDS === 'undefined') return;

  const RING_GAP = 170, MIN_SPACING = 22, DURATION = 650, STAGGER = 140;
  const COL_GAP = 300, ROW_GAP = 46, TREE_MAX_DEPTH = 8;

  const state = {
    mode: 'radial',      // 'radial' | 'tree'
    dir: 'both',         // 'both' | 'down' (follows edge direction: depends on) | 'up' (used by)
    depth: 2,            // radial only
    root: null,
    expanded: new Set(), // tree only: nodes whose children are shown
    hideTests: true,
    hideConcepts: false,
    rel: new Map(),      // relation -> enabled
  };
  let saved = null, anim = 0, settled = false, lastVisible = new Set();

  // ---- static data derived once ----
  const origLabel = new Map(nodesDS.get().map(n => [n.id, n.label]));
  const origFont = new Map(nodesDS.get().map(n => [n.id, n.font]));
  const treeFont = n => Object.assign({}, origFont.get(n), { size: Math.max((origFont.get(n) || {}).size || 0, 12) });
  const nodeInfo = new Map(nodesDS.get().map(n => [n.id, {
    test: /\.(test|spec)\.[cm]?[jt]sx?$|\/(__tests__|tests?)\//.test(n.source_file || ''),
    concept: n.file_type === 'concept',
  }]));
  const relOf = e => (String(e.title || '').split(' ')[0] || 'unknown');
  const allEdges = edgesDS.get().map(e => ({ id: e.id, from: e.from, to: e.to, rel: relOf(e) }));
  const relCount = new Map();
  allEdges.forEach(e => relCount.set(e.rel, (relCount.get(e.rel) || 0) + 1));
  const DEFAULT_OFF = new Set(['contains']);
  relCount.forEach((_, r) => state.rel.set(r, !DEFAULT_OFF.has(r)));

  // ---- filtering ----
  const nodeOK = id => {
    if (id === state.root) return true;
    const i = nodeInfo.get(id);
    return !(state.hideTests && i.test) && !(state.hideConcepts && i.concept);
  };
  const edgeOK = e => state.rel.get(e.rel) !== false && nodeOK(e.from) && nodeOK(e.to);

  function buildAdj(dir) {
    dir = dir || state.dir;
    const adj = new Map();
    const add = (a, b, e) => { if (!adj.has(a)) adj.set(a, []); adj.get(a).push({ n: b, e: e.id }); };
    allEdges.forEach(e => {
      if (!edgeOK(e)) return;
      if (dir !== 'up') add(e.from, e.to, e);
      if (dir !== 'down') add(e.to, e.from, e);
    });
    return adj;
  }

  // Breadth-first layers from src over the filtered, direction-aware adjacency.
  function bfs(src, limit, adj) {
    const depth = new Map([[src, 0]]), parent = new Map(), parentEdge = new Map(), layers = [[src]];
    let frontier = [src];
    for (let d = 1; d <= limit && frontier.length; d++) {
      const next = [];
      for (const u of frontier) for (const { n: v, e } of adj.get(u) || []) {
        if (!depth.has(v)) { depth.set(v, d); parent.set(v, u); parentEdge.set(v, e); next.push(v); }
      }
      if (next.length) layers.push(next);
      frontier = next;
    }
    return { depth, parent, parentEdge, layers };
  }

  // Concentric rings; children are ordered by their parent's angle to keep edges short.
  function radialLayout(res) {
    const pos = new Map([[res.layers[0][0], { x: 0, y: 0, a: 0 }]]);
    let prevR = 0;
    for (let d = 1; d < res.layers.length; d++) {
      const nodes = res.layers[d].slice();
      nodes.sort((a, b) => pos.get(res.parent.get(a)).a - pos.get(res.parent.get(b)).a);
      const r = Math.max(prevR + RING_GAP, nodes.length * MIN_SPACING / (2 * Math.PI));
      nodes.forEach((id, i) => {
        const a = (2 * Math.PI * i) / nodes.length - Math.PI / 2;
        pos.set(id, { x: r * Math.cos(a), y: r * Math.sin(a), a });
      });
      prevR = r;
    }
    return pos;
  }

  // One side of the tree: one column per depth (sign -1 = left, +1 = right), parents centred on their
  // visible children, then shifted so the root sits at y = 0.
  function treeLayout(res, visible, kids, sign) {
    const pos = new Map();
    let row = 0;
    (function place(u) {
      const ks = (kids.get(u) || []).filter(k => visible.has(k));
      const x = sign * res.depth.get(u) * COL_GAP;
      if (!ks.length) { pos.set(u, { x, y: row * ROW_GAP }); row++; return; }
      ks.forEach(place);
      const ys = ks.map(k => pos.get(k).y);
      pos.set(u, { x, y: (Math.min(...ys) + Math.max(...ys)) / 2 });
    })(state.root);
    const ry = pos.get(state.root).y;
    pos.forEach(p => { p.y -= ry; });
    return pos;
  }

  // ---- i18n (panel text only; graphify's own sidebar is left untouched) ----
  const I18N = {
    en: {
      view: 'View ', direction: 'Direction ', depth: 'Depth ', reset: 'Reset layout', langBtn: '\u4e2d\u6587',
      modeRadial: 'Radial', modeTree: 'Tree (expand step by step)',
      dirRadial: ['Both ways', 'Depends on (down)', 'Used by (up)'],
      dirTree: ['Inputs left + outputs right', 'Inputs only (left)', 'Outputs only (right)'],
      filters: 'Filters (relations, tests, concepts)', hideTests: 'hide test files', hideConcepts: 'hide concept nodes',
      hint: 'Click a node to start from it', settling: 'Layout is still settling, click again in a moment',
      capIn: 'Inputs (used by the selected node)', capOut: 'Outputs (used by other nodes)',
      themeLight: 'Light', themeDark: 'Dark', themeSystem: 'System', themeAria: 'Theme',
      searchPh: 'Search nodes...', infoTitle: 'Node Info', infoEmpty: 'Click a node to inspect it',
      legendTitle: 'Communities', selectAll: 'Select All',
      stats: (n, e, c) => n + ' nodes ' + String.fromCharCode(183) + ' ' + e + ' edges ' + String.fromCharCode(183) + ' ' + c + ' communities',
      fType: 'Type: ', fCommunity: 'Community: ', fSource: 'Source: ', fMembers: 'Members: ', fDegree: 'Degree: ',
      fNeighbors: n => 'Neighbors (' + n + ')', nodeCount: n => n + (n === '1' ? ' node' : ' nodes'), typeMap: {},
      statusRadial: (l, n, d) => l + ': ' + n + ' nodes, depth ' + d,
      statusTree: (l, v, t) => l + ': ' + v + ' shown of ' + t + ' reachable. Click = expand/collapse, double-click = make root',
    },
    zh: {
      view: '\u6aa2\u8996 ', direction: '\u65b9\u5411 ', depth: '\u6df1\u5ea6 ', reset: '\u91cd\u8a2d\u7248\u9762', langBtn: 'EN',
      modeRadial: '\u653e\u5c04\u5708', modeTree: '\u6a39\u72c0\uff08\u9010\u5c64\u5c55\u958b\uff09',
      dirRadial: ['\u96d9\u5411', '\u4f9d\u8cf4\u8ab0\uff08\u5f80\u4e0b\uff09', '\u88ab\u8ab0\u4f7f\u7528\uff08\u5f80\u4e0a\uff09'],
      dirTree: ['\u5de6\u9032\u5165\u3001\u53f3\u8f38\u51fa', '\u53ea\u770b\u9032\u5165\uff08\u5de6\uff09', '\u53ea\u770b\u8f38\u51fa\uff08\u53f3\uff09'],
      filters: '\u7be9\u9078\uff08\u95dc\u4fc2\u3001\u6e2c\u8a66\u6a94\u3001\u6982\u5ff5\uff09', hideTests: '\u96b1\u85cf\u6e2c\u8a66\u6a94', hideConcepts: '\u96b1\u85cf\u6982\u5ff5\u7bc0\u9ede',
      hint: '\u9ede\u64ca\u7bc0\u9ede\u958b\u59cb', settling: '\u7248\u9762\u9084\u5728\u7a69\u5b9a\u4e2d\uff0c\u8acb\u7a0d\u5f8c\u518d\u9ede',
      capIn: '\u9032\u5165\uff08\u7d66\u88ab\u9078\u7bc0\u9ede\u4f7f\u7528\uff09', capOut: '\u8f38\u51fa\uff08\u7d66\u5176\u4ed6\u7bc0\u9ede\u4f7f\u7528\uff09',
      themeLight: '\u6dfa\u8272', themeDark: '\u6df1\u8272', themeSystem: '\u8ddf\u96a8\u7cfb\u7d71', themeAria: '\u4e3b\u984c',
      searchPh: '\u641c\u5c0b\u7bc0\u9ede\u2026', infoTitle: '\u7bc0\u9ede\u8cc7\u8a0a', infoEmpty: '\u9ede\u64ca\u7bc0\u9ede\u67e5\u770b\u8cc7\u8a0a',
      legendTitle: '\u793e\u7fa4', selectAll: '\u5168\u9078',
      stats: (n, e, c) => n + ' \u500b\u7bc0\u9ede ' + String.fromCharCode(183) + ' ' + e + ' \u689d\u908a ' + String.fromCharCode(183) + ' ' + c + ' \u500b\u793e\u7fa4',
      fType: '\u985e\u578b\uff1a', fCommunity: '\u793e\u7fa4\uff1a', fSource: '\u4f86\u6e90\uff1a', fMembers: '\u6210\u54e1\u6578\uff1a', fDegree: '\u9023\u7dda\u6578\uff1a',
      fNeighbors: n => '\u9130\u5c45\uff08' + n + '\uff09', nodeCount: n => n + ' \u500b\u7bc0\u9ede',
      typeMap: { code: '\u7a0b\u5f0f\u78bc', concept: '\u6982\u5ff5', document: '\u6587\u4ef6', paper: '\u8ad6\u6587', image: '\u5716\u7247', video: '\u5f71\u7247' },
      statusRadial: (l, n, d) => l + '\uff1a' + n + ' \u500b\u7bc0\u9ede\uff0c\u6df1\u5ea6 ' + d,
      statusTree: (l, v, t) => l + '\uff1a\u5df2\u986f\u793a ' + v + ' / ' + t + ' \u500b\u53ef\u9054\u7bc0\u9ede\u3002\u55ae\u64ca = \u5c55\u958b/\u6536\u5408\uff0c\u96d9\u64ca = \u8a2d\u70ba\u8d77\u9ede',
    },
  };
  const REL_ZH = {
    imports: '\u532f\u5165', imports_from: '\u81ea\u2026\u532f\u5165', calls: '\u547c\u53eb', contains: '\u5305\u542b',
    indirect_call: '\u9593\u63a5\u547c\u53eb', references: '\u53c3\u7167', method: '\u65b9\u6cd5', re_exports: '\u91cd\u65b0\u532f\u51fa',
    dynamic_import: '\u52d5\u614b\u532f\u5165', inherits: '\u7e7c\u627f',
  };
  const LANG_KEY = 'graphify-radial-lang';
  let lang = ((navigator.language || '').toLowerCase().indexOf('zh') === 0) ? 'zh' : 'en';
  try { const sv = localStorage.getItem(LANG_KEY); if (sv === 'zh' || sv === 'en') lang = sv; } catch (e) {}
  const t = k => I18N[lang][k];

  // ---- control panel (DOM API only, no innerHTML) ----
  const hooks = [];   // each hook re-applies the current language to one element
  const el = (tag, props, ...kids) => { const x = document.createElement(tag); Object.assign(x, props || {}); kids.forEach(k => x.append(k)); return x; };
  const mkSelect = (opts, val, onChange) => {
    const sl = el('select');
    opts.forEach(([v, text]) => { const o = el('option', { value: v, textContent: text }); if (v === val) o.selected = true; sl.appendChild(o); });
    sl.addEventListener('change', () => onChange(sl.value));
    return sl;
  };
  const panel = el('div', { id: 'radial-panel' });

  const viewLbl = el('span'); hooks.push(() => { viewLbl.textContent = t('view'); });
  const modeSel = mkSelect([['radial', ''], ['tree', '']], state.mode, v => { state.mode = v; syncUi(); rerender(true); });
  hooks.push(() => { modeSel.options[0].textContent = t('modeRadial'); modeSel.options[1].textContent = t('modeTree'); });
  const dirLbl = el('span'); hooks.push(() => { dirLbl.textContent = t('direction'); });
  const dirSel = mkSelect([['both', ''], ['down', ''], ['up', '']], state.dir, v => { state.dir = v; rerender(true); });
  const depthSel = mkSelect([1, 2, 3, 4, 5].map(n => [String(n), String(n)]), String(state.depth), v => { state.depth = parseInt(v, 10); rerender(false); });
  const depthLbl = el('span'); hooks.push(() => { depthLbl.textContent = t('depth'); });
  const depthWrap = el('span', {}, depthLbl, depthSel);
  const btn = el('button', { disabled: true }); hooks.push(() => { btn.textContent = t('reset'); });
  const langBtn = el('button', { title: 'Language / \u8a9e\u8a00' }); hooks.push(() => { langBtn.textContent = t('langBtn'); });
  // direction names and the depth selector depend on both the view and the language
  function syncUi() {
    const tree = state.mode === 'tree';
    depthWrap.style.display = tree ? 'none' : '';
    const names = tree ? t('dirTree') : t('dirRadial');
    Array.from(dirSel.options).forEach((o, i) => { o.textContent = names[i]; });
  }
  hooks.push(syncUi);
  panel.appendChild(el('div', { className: 'rp-row' }, viewLbl, modeSel, dirLbl, dirSel, depthWrap, btn, langBtn));

  const filters = el('div', { className: 'rp-filters' });
  const mkCheck = (textFn, checked, onChange) => {
    const c = el('input', { type: 'checkbox', checked });
    c.addEventListener('change', () => onChange(c.checked));
    const span = el('span'); hooks.push(() => { span.textContent = textFn(); });
    return el('label', {}, c, span);
  };
  filters.appendChild(mkCheck(() => t('hideTests'), state.hideTests, v => { state.hideTests = v; rerender(true); }));
  filters.appendChild(mkCheck(() => t('hideConcepts'), state.hideConcepts, v => { state.hideConcepts = v; rerender(true); }));
  Array.from(relCount.entries()).sort((a, b) => b[1] - a[1]).forEach(([r, c]) => {
    filters.appendChild(mkCheck(() => (lang === 'zh' && REL_ZH[r] ? REL_ZH[r] + ' ' : '') + r + ' (' + c + ')', state.rel.get(r) !== false, v => { state.rel.set(r, v); rerender(true); }));
  });
  const summary = el('summary'); hooks.push(() => { summary.textContent = t('filters'); });
  panel.appendChild(el('details', {}, summary, filters));

  // ---- graphify's own sidebar: static text, plus the info panel that the page builds in English ----
  const $ = id => document.getElementById(id);
  const setText = (node, text) => { if (node) node.textContent = text; };
  document.querySelectorAll('[data-theme-choice]').forEach(b => {
    const key = { light: 'themeLight', dark: 'themeDark', system: 'themeSystem' }[b.dataset.themeChoice];
    if (key) hooks.push(() => setText(b, t(key)));
  });
  hooks.push(() => { const g = $('theme-wrap'); if (g) g.setAttribute('aria-label', t('themeAria')); });
  hooks.push(() => { const i = $('search'); if (i) i.placeholder = t('searchPh'); });
  hooks.push(() => setText(document.querySelector('#info-panel h3'), t('infoTitle')));
  hooks.push(() => setText(document.querySelector('#legend-wrap h3'), t('legendTitle')));
  hooks.push(() => {
    const lb = document.querySelector('#legend-controls label');
    if (lb && lb.lastChild && lb.lastChild.nodeType === 3) lb.lastChild.nodeValue = t('selectAll');
  });
  const statsEl = $('stats');
  const sm = statsEl && /(\d+) nodes\D+(\d+) edges\D+(\d+) communities/.exec(statsEl.textContent);
  if (sm) hooks.push(() => setText(statsEl, t('stats')(sm[1], sm[2], sm[3])));

  // The page renders the info panel with English labels; remember which node it shows so a language
  // switch can ask the page to render it again, then rewrite the labels when the language is Chinese.
  let lastInfoId = null;
  if (typeof showInfo === 'function') {
    const origShowInfo = showInfo;
    window.showInfo = function (id) { lastInfoId = id; return origShowInfo.apply(this, arguments); };
  }
  const FIELD_RES = [[/^Type: (.*)$/, 'fType'], [/^Community: (.*)$/, 'fCommunity'], [/^Source: (.*)$/, 'fSource'],
                     [/^Members: (.*)$/, 'fMembers'], [/^Degree: (.*)$/, 'fDegree']];
  function localizeInfo() {
    const box = $('info-content');
    if (!box) return;
    const empty = box.querySelector('.empty');
    if (empty) { lastInfoId = null; empty.textContent = t('infoEmpty'); return; }
    if (lang !== 'zh') return;
    box.querySelectorAll('.field').forEach(f => {
      const txt = f.textContent;
      for (const [re, key] of FIELD_RES) {
        const m = re.exec(txt);
        if (m) { f.textContent = t(key) + (key === 'fType' ? (t('typeMap')[m[1]] || m[1]) : m[1]); return; }
      }
      const nm = /^Neighbors \((\d+)\)$/.exec(txt);
      if (nm) f.textContent = t('fNeighbors')(nm[1]);
    });
  }
  if ($('info-content')) new MutationObserver(localizeInfo).observe($('info-content'), { childList: true });
  hooks.push(() => {
    if (lastInfoId !== null && typeof window.showInfo === 'function') window.showInfo(lastInfoId);
    else localizeInfo();
  });
  // legend count tooltip ("12 nodes")
  if (typeof sidebarTip !== 'undefined') {
    new MutationObserver(() => {
      const m = lang === 'zh' && /^(\d+) nodes?$/.exec(sidebarTip.textContent);
      if (m) sidebarTip.textContent = t('nodeCount')(m[1]);
    }).observe(sidebarTip, { childList: true, characterData: true, subtree: true });
  }

  let statusFn = () => t('hint');
  const status = el('div', { id: 'radial-status' });
  hooks.push(() => { status.textContent = statusFn(); });
  panel.appendChild(status);
  document.body.appendChild(panel);
  function setStatus(fn) { statusFn = fn; status.textContent = fn(); }
  function applyLang() { hooks.forEach(h => h()); network.redraw(); }
  langBtn.addEventListener('click', () => {
    lang = lang === 'zh' ? 'en' : 'zh';
    try { localStorage.setItem(LANG_KEY, lang); } catch (e) {}
    applyLang();
  });
  applyLang();

  // ---- render ----
  const ORIG_ARROWS = { to: { enabled: true, scaleFactor: 0.5 } };
  // Tree view reads left to right as provider -> consumer, so the arrowhead goes on the `from` end
  // (graph edges point from the user to the thing it uses).
  const FLOW_ARROWS = { from: { enabled: true, scaleFactor: 0.5 }, to: { enabled: false } };
  let captions = null;

  function rerender(resetExpanded) {
    if (state.root === null) return;
    if (resetExpanded) state.expanded = new Set();
    render();
  }

  function render(focusId) {
    const my = ++anim;
    if (!saved) {
      saved = {
        pos: network.getPositions(),
        hidden: new Map(nodesDS.get().map(n => [n.id, n.hidden === true])),
        eHidden: new Map(edgesDS.get().map(e => [e.id, e.hidden === true])),
      };
    }
    network.setOptions({ physics: { enabled: false } });
    const root = state.root, isTree = state.mode === 'tree';

    let visible, target, delayOf, shownEdge, parentOf, statusText;
    const labelOf = new Map();
    captions = null;

    if (isTree) {
      // left = inputs (what the selected node uses), right = outputs (who uses the selected node)
      const sides = [];
      if (state.dir !== 'up') sides.push({ sign: -1, res: bfs(root, TREE_MAX_DEPTH, buildAdj('down')) });
      if (state.dir !== 'down') sides.push({ sign: 1, res: bfs(root, TREE_MAX_DEPTH, buildAdj('up')) });
      // a node reachable on both sides belongs to the nearer one (tie: outputs)
      const owner = new Map();
      sides.forEach((sd, i) => sd.res.depth.forEach((d, n) => {
        if (n === root) return;
        const o = owner.get(n);
        if (o === undefined || d < sides[o].res.depth.get(n) || (d === sides[o].res.depth.get(n) && sd.sign > 0)) owner.set(n, i);
      }));
      parentOf = new Map();
      visible = new Set([root]);
      target = new Map([[root, { x: 0, y: 0 }]]);
      const treeEdges = new Set();
      sides.forEach((sd, i) => {
        sd.kids = new Map();
        sd.res.parent.forEach((par, c) => {
          if (owner.get(c) !== i) return;
          if (!sd.kids.has(par)) sd.kids.set(par, []);
          sd.kids.get(par).push(c);
          parentOf.set(c, par);
        });
        sd.kids.forEach(a => a.sort((x, y) => String(origLabel.get(x)).localeCompare(String(origLabel.get(y)))));
        sd.vis = new Set([root]);
        const q = [root];
        while (q.length) {
          const u = q.pop();
          if (u === root || state.expanded.has(u)) (sd.kids.get(u) || []).forEach(c => { sd.vis.add(c); visible.add(c); q.push(c); });
        }
        sd.vis.forEach(c => { if (c !== root) treeEdges.add(sd.res.parentEdge.get(c)); });
        treeLayout(sd.res, sd.vis, sd.kids, sd.sign).forEach((pt, n) => target.set(n, pt));
      });
      delayOf = () => 0;
      visible.forEach(n => {
        const k = n === root ? 0 : ((sides[owner.get(n)].kids.get(n)) || []).length;
        labelOf.set(n, n !== root && !state.expanded.has(n) && k > 0 ? origLabel.get(n) + '  [+' + k + ']' : origLabel.get(n));
      });
      shownEdge = e => treeEdges.has(e.id);
      const lab = origLabel.get(root), shown = visible.size, reach = owner.size + 1;
      statusText = () => I18N[lang].statusTree(lab, shown, reach);
      captions = { left: state.dir !== 'up', right: state.dir !== 'down', y: 0 };
    } else {
      const res = bfs(root, state.depth, buildAdj());
      target = radialLayout(res);
      visible = new Set(target.keys());
      parentOf = res.parent;
      delayOf = n => STAGGER * (res.depth.get(n) - 1);
      visible.forEach(n => labelOf.set(n, origLabel.get(n)));
      shownEdge = e => {
        if (!(visible.has(e.from) && visible.has(e.to)) || !edgeOK(e)) return false;
        const diff = res.depth.get(e.to) - res.depth.get(e.from);
        return state.dir === 'down' ? diff === 1 : state.dir === 'up' ? diff === -1 : Math.abs(diff) === 1;
      };
      const lab = origLabel.get(root), shown = visible.size, dep = res.layers.length - 1;
      statusText = () => I18N[lang].statusRadial(lab, shown, dep);
    }

    // starting positions (before nodes are hidden/shown)
    const cur = network.getPositions();
    const startOf = n => {
      if (!isTree) return { x: 0, y: 0 };
      if (lastVisible.has(n) && cur[n]) return cur[n];
      const par = parentOf.get(n);
      return par !== undefined ? startOf(par) : target.get(n);
    };
    const start = new Map();
    visible.forEach(n => start.set(n, startOf(n)));

    nodesDS.update(nodesDS.getIds().map(n => ({ id: n, hidden: !visible.has(n), label: labelOf.has(n) ? labelOf.get(n) : origLabel.get(n), font: isTree ? treeFont(n) : origFont.get(n) })));
    const arrows = isTree ? FLOW_ARROWS : ORIG_ARROWS;
    edgesDS.update(allEdges.map(e => ({ id: e.id, hidden: !shownEdge(e), arrows })));
    start.forEach((pt, n) => network.moveNode(n, pt.x, pt.y));
    lastVisible = visible;
    network.selectNodes([root]);
    btn.disabled = false;
    setStatus(statusText);

    // final view box
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    target.forEach(pt => { x0 = Math.min(x0, pt.x); x1 = Math.max(x1, pt.x); y0 = Math.min(y0, pt.y); y1 = Math.max(y1, pt.y); });
    if (captions) captions.y = y0 - 60;
    const pad = isTree ? 130 : 0, w = Math.max(x1 - x0 + 2 * pad, RING_GAP), h = Math.max(y1 - y0 + (isTree ? 120 : 0), RING_GAP);
    const cw = container.clientWidth, ch = container.clientHeight;
    const fit = 0.9 * Math.min(cw / w, ch / h);
    let s1 = Math.min(isTree ? 1.2 : 1.5, fit);
    let c1 = { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
    // A wide tree would shrink labels to nothing: keep a readable zoom and look at the node just touched.
    if (isTree && fit < 0.6) {
      s1 = 0.6;
      const f = target.get(focusId !== undefined && target.has(focusId) ? focusId : root);
      c1 = { x: f.x + Math.sign(f.x) * COL_GAP * 0.8, y: f.y };
    }
    const s0 = network.getScale(), v0 = network.getViewPosition();
    let maxDelay = 0; target.forEach((_, n) => { maxDelay = Math.max(maxDelay, delayOf(n)); });
    const t0 = performance.now(), dur = isTree ? 450 : DURATION, total = dur + maxDelay;

    // Zoom/pan are driven per frame with non-animated moveTo: vis' animated moveTo/fit read stale
    // bounding boxes and fought with this animation.
    function step() {
      if (my !== anim) return;
      const t = Math.max(0, performance.now() - t0);
      target.forEach((pt, n) => {
        const k = Math.min(1, Math.max(0, (t - delayOf(n)) / dur));
        const e = 1 - Math.pow(1 - k, 3), a = start.get(n);
        network.moveNode(n, a.x + (pt.x - a.x) * e, a.y + (pt.y - a.y) * e);
      });
      const z = 1 - Math.pow(1 - Math.min(1, t / total), 3);
      network.moveTo({ position: { x: v0.x + (c1.x - v0.x) * z, y: v0.y + (c1.y - v0.y) * z }, scale: s0 + (s1 - s0) * z, animation: false });
      if (t < total) requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  }

  // Column captions for the tree view, drawn in graph coordinates above the tree.
  network.on('afterDrawing', ctx => {
    if (!captions) return;
    const sc = network.getScale();
    ctx.save();
    ctx.font = (15 / sc) + 'px system-ui, sans-serif';
    ctx.fillStyle = '#8a94a6';
    ctx.textBaseline = 'bottom';
    if (captions.left) { ctx.textAlign = captions.right ? 'right' : 'center'; ctx.fillText(t('capIn'), captions.right ? -COL_GAP * 0.25 : -COL_GAP, captions.y); }
    if (captions.right) { ctx.textAlign = captions.left ? 'left' : 'center'; ctx.fillText(t('capOut'), captions.left ? COL_GAP * 0.25 : COL_GAP, captions.y); }
    ctx.restore();
  });

  function reset() {
    if (!saved) return;
    anim++;
    nodesDS.update(nodesDS.getIds().map(n => ({ id: n, hidden: saved.hidden.get(n) === true, label: origLabel.get(n), font: origFont.get(n) })));
    edgesDS.update(edgesDS.get().map(e => ({ id: e.id, hidden: saved.eHidden.get(e.id) === true, arrows: ORIG_ARROWS })));
    captions = null;
    Object.keys(saved.pos).forEach(n => network.moveNode(n, saved.pos[n].x, saved.pos[n].y));
    network.unselectAll();
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    Object.values(saved.pos).forEach(p => { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); });
    const sc = Math.min(1.5, 0.9 * Math.min(container.clientWidth / Math.max(x1 - x0, 1), container.clientHeight / Math.max(y1 - y0, 1)));
    network.moveTo({ position: { x: (x0 + x1) / 2, y: (y0 + y1) / 2 }, scale: sc, animation: false });
    state.root = null; state.expanded = new Set(); lastVisible = new Set(); saved = null; btn.disabled = true;
    setStatus(() => t('hint'));
  }

  function setRoot(id) { state.root = id; state.expanded = new Set(); render(); }

  // The page's own initial layout run ends with an auto-fit that would undo our zoom; wait for it.
  network.once('stabilizationIterationsDone', () => { settled = true; });
  setTimeout(() => { if (!network.physics || !network.physics.physicsEnabled) settled = true; }, 0);

  network.on('click', params => {
    if (!params.nodes.length) return;
    if (!settled) { setStatus(() => t('settling')); return; }
    const id = params.nodes[0];
    if (state.mode === 'tree' && state.root !== null && lastVisible.has(id)) {
      if (id === state.root) return;
      if (state.expanded.has(id)) state.expanded.delete(id); else state.expanded.add(id);
      render(id);
    } else if (id !== state.root) {
      setRoot(id);
    }
  });
  network.on('doubleClick', params => {
    if (!settled || !params.nodes.length) return;
    if (params.nodes[0] !== state.root) setRoot(params.nodes[0]);
  });
  btn.addEventListener('click', reset);
})();
</script>
<!-- graphify-radial:end -->
"""


def inject(path: Path) -> str:
    html = path.read_text(encoding="utf-8")
    if START in html and END in html:
        a = html.index(START)
        b = html.index(END) + len(END)
        html = html[:a].rstrip("\n") + "\n" + html[b:].lstrip("\n")
        action = "replaced"
    else:
        action = "added"
    i = html.rfind("</body>")
    if i < 0:
        raise SystemExit(f"{path}: no </body> found, not a graphify graph.html?")
    if "vis.Network" not in html:
        raise SystemExit(f"{path}: no vis.Network found, not a graphify graph.html?")
    html = html[:i] + BLOCK.strip("\n") + "\n" + html[i:]
    path.write_text(html, encoding="utf-8", newline="\n")
    return action


if __name__ == "__main__":
    if len(sys.argv) < 2:
        raise SystemExit(__doc__)
    for arg in sys.argv[1:]:
        p = Path(arg)
        if not p.is_file():
            raise SystemExit(f"{p}: file not found")
        print(f"{p}: radial focus block {inject(p)}")
