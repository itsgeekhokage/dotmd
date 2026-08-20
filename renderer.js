/* MD Reader - renderer logic
   Features:
   - Folder open + VS Code-style tree sidebar
   - Multi-tab opening
   - Per-pane tab bar; split into 2 panes (left/right)
   - Per-tab view mode: editor | preview | split (editor + preview side by side)
   - Open a file in pane 2 via context menu ("Open to the Side")
*/

const MARKED = window.marked;
const PURIFY = window.DOMPurify;
const HLJS = window.hljs;

// Configure marked
if (MARKED) {
  MARKED.setOptions({
    gfm: true,
    breaks: false,
    highlight: (code, lang) => {
      if (HLJS && lang && HLJS.getLanguage(lang)) {
        try { return HLJS.highlight(code, { language: lang }).value; } catch (e) {}
      }
      try { return HLJS ? HLJS.highlightAuto(code).value : code; } catch (e) { return code; }
    }
  });
}

function renderMarkdown(md) {
  if (!MARKED) return '<pre>' + escapeHtml(md) + '</pre>';
  try {
    const html = MARKED.parse(md);
    return PURIFY ? PURIFY.sanitize(html) : html;
  } catch (e) {
    return '<pre>' + escapeHtml(md) + '</pre>';
  }
}
function escapeHtml(s) {
  return s.replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}

// ---------- Global state ----------
const state = {
  folderPath: null,
  tree: [],
  openFiles: new Map(), // path -> { path, name, content, dirty, savedContent, view }
  panes: [
    { tabs: [], activePath: null },
    { tabs: [], activePath: null }
  ],
  activePane: 0,
  splitOn: false,
  sidebarVisible: true,
  theme: 'dark'
};

// ---------- DOM refs ----------
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const treeContainer = $('#tree-container');
const sidebarEmpty = $('#sidebar-empty');
const sidebarTitle = $('#sidebar-title');
const statusFolder = $('#status-folder');
const statusInfo = $('#status-info');

// ---------- Tree ----------
function renderTree() {
  treeContainer.innerHTML = '';
  if (!state.tree || state.tree.length === 0) {
    sidebarEmpty.style.display = 'block';
    return;
  }
  sidebarEmpty.style.display = 'none';
  const root = document.createElement('div');
  root.className = 'tree-children';
  for (const node of state.tree) {
    root.appendChild(buildTreeNode(node, 0));
  }
  treeContainer.appendChild(root);
}

function buildTreeNode(node, depth) {
  const wrap = document.createElement('div');
  wrap.className = 'tree-node';
  const row = document.createElement('div');
  row.className = 'tree-row ' + node.type;
  row.style.paddingLeft = (depth * 14 + 6) + 'px';
  row.dataset.path = node.path;

  const chev = document.createElement('span');
  chev.className = 'chev';
  chev.innerHTML = '<svg viewBox="0 0 24 24" width="10" height="10"><path fill="currentColor" d="M9 6l6 6-6 6z"/></svg>';

  const icon = document.createElement('span');
  icon.className = 'icon ' + node.type;
  if (node.type === 'dir') {
    // sync with chev state later
    icon.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14"><path fill="currentColor" d="M10 4H2v16h20V6H12L10 4z"/></svg>';
  } else {
    chev.classList.add('open'); // files have no chevron (hidden), keep neutral
    icon.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14"><path fill="currentColor" d="M6 2a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8l-6-6H6zm7 1.5L17.5 8H13V3.5z"/></svg>';
  }

  const label = document.createElement('span');
  label.className = 'label';
  label.textContent = node.name;

  row.appendChild(chev);
  row.appendChild(icon);
  row.appendChild(label);
  wrap.appendChild(row);

  if (node.type === 'file') {
    row.addEventListener('click', () => {
      openFile(node.path, state.activePane);
      markSelectedRow(row);
    });
    row.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      showContextMenu(e.clientX, e.clientY, [
        { label: 'Open', fn: () => openFile(node.path, state.activePane) },
        { label: 'Open to the Side', fn: () => openFile(node.path, 1) },
        { label: 'Reveal in Pane 1', fn: () => openFile(node.path, 0) }
      ]);
    });
  } else {
    let open = true;
    const childrenWrap = document.createElement('div');
    childrenWrap.className = 'tree-children';
    childrenWrap.style.display = 'block';
    node.children.forEach(c => childrenWrap.appendChild(buildTreeNode(c, depth + 1)));
    wrap.appendChild(childrenWrap);
    row.addEventListener('click', () => {
      open = !open;
      childrenWrap.style.display = open ? 'block' : 'none';
      chev.classList.toggle('open', open);
    });
  }
  return wrap;
}

function markSelectedRow(row) {
  $$('.tree-row.selected').forEach(r => r.classList.remove('selected'));
  row.classList.add('selected');
}

// ---------- Context menu ----------
const ctxMenu = (() => {
  const el = document.createElement('div');
  el.id = 'context-menu';
  document.body.appendChild(el);
  document.addEventListener('click', () => el.style.display = 'none');
  document.addEventListener('contextmenu', (e) => {
    // hide if opening elsewhere not handled
    if (!e.defaultPrevented) el.style.display = 'none';
  });
  return el;
})();
function showContextMenu(x, y, items) {
  ctxMenu.innerHTML = '';
  items.forEach(it => {
    if (it.sep) {
      const s = document.createElement('div'); s.className = 'sep'; ctxMenu.appendChild(s); return;
    }
    const d = document.createElement('div');
    d.className = 'item';
    d.textContent = it.label;
    d.addEventListener('click', () => { ctxMenu.style.display = 'none'; it.fn(); });
    ctxMenu.appendChild(d);
  });
  ctxMenu.style.left = x + 'px';
  ctxMenu.style.top = y + 'px';
  ctxMenu.style.display = 'block';
}

// ---------- Open file ----------
async function openFile(filePath, paneIdx = 0) {
  // If already open in target pane, just activate.
  const pane = state.panes[paneIdx];
  if (pane.tabs.includes(filePath)) {
    setActive(paneIdx, filePath);
    return;
  }
  // If open in other pane, move? No -- allow duplicate in second pane.
  let content = '';
  try {
    content = await window.api.readFile(filePath);
  } catch (e) {
    content = '*Could not read file.*';
  }
  const name = filePath.split(/[/\\]/).pop();
  state.openFiles.set(filePath, {
    path: filePath,
    name,
    content,
    savedContent: content,
    dirty: false,
    view: 'preview'
  });
  pane.tabs.push(filePath);
  setActive(paneIdx, filePath);
}

function setActive(paneIdx, filePath) {
  const pane = state.panes[paneIdx];
  pane.activePath = filePath;
  state.activePane = paneIdx;
  // ensure pane visible
  if (paneIdx === 1 && !state.splitOn) setSplit(true);
  renderPanes();
  syncTreeSelection();
}

function closeTab(paneIdx, filePath) {
  const pane = state.panes[paneIdx];
  const idx = pane.tabs.indexOf(filePath);
  if (idx === -1) return;
  pane.tabs.splice(idx, 1);
  if (pane.activePath === filePath) {
    pane.activePath = pane.tabs[idx] || pane.tabs[idx - 1] || null;
  }
  // If file is closed in both panes and clean, drop from cache.
  const otherPane = paneIdx === 0 ? state.panes[1] : state.panes[0];
  const stillOpen = otherPane.tabs.includes(filePath);
  if (!stillOpen) {
    state.openFiles.delete(filePath);
  }
  // If pane 2 has no tabs and no others, optionally collapse split
  if (paneIdx === 1 && state.panes[1].tabs.length === 0) {
    setSplit(false);
  }
  renderPanes();
  syncTreeSelection();
}

function syncTreeSelection() {
  $$('.tree-row.selected').forEach(r => r.classList.remove('selected'));
  const active = state.panes[state.activePane].activePath;
  if (active) {
    const row = treeContainer.querySelector('.tree-row[data-path="' + CSS.escape(active) + '"]');
    if (row) {
      row.classList.add('selected');
      row.scrollIntoView({ block: 'nearest' });
    }
  }
}

// ---------- Render panes ----------
function renderPanes() {
  const panesRoot = $('#panes');
  panesRoot.innerHTML = '';
  $$('.pane').forEach(() => {});
  // create 1 or 2 panes
  const count = state.splitOn ? 2 : 1;
  for (let i = 0; i < count; i++) {
    const pane = state.panes[i];
    const el = document.createElement('div');
    el.className = 'pane';
    el.dataset.pane = i;

    const tabBar = document.createElement('div');
    tabBar.className = 'tab-bar';
    if (pane.tabs.length === 0) {
      const empty = document.createElement('div');
      empty.style.cssText = 'padding: 10px 14px; color:#5a5a5a; font-style:italic; font-size:12px;';
      empty.textContent = 'No file';
      tabBar.appendChild(empty);
    } else {
      pane.tabs.forEach(p => {
        const f = state.openFiles.get(p);
        const tab = document.createElement('div');
        tab.className = 'tab' + (pane.activePath === p ? ' active' : '') + ((f && f.dirty) ? ' dirty' : '');
        const icon = document.createElement('span');
        icon.className = 'tab-icon';
        icon.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14"><path fill="currentColor" d="M6 2a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8l-6-6H6zm7 1.5L17.5 8H13V3.5z"/></svg>';
        const lbl = document.createElement('span');
        lbl.className = 'tab-label';
        lbl.textContent = f ? f.name : p.split(/[/\\]/).pop();
        const close = document.createElement('span');
        close.className = 'tab-close';
        close.innerHTML = '&times;';
        close.addEventListener('click', (e) => { e.stopPropagation(); closeTab(i, p); });
        tab.appendChild(icon);
        tab.appendChild(lbl);
        tab.appendChild(close);
        tab.addEventListener('click', () => setActive(i, p));
        tab.addEventListener('auxclick', (e) => { if (e.button === 1) { e.preventDefault(); closeTab(i, p); } });
        tabBar.appendChild(tab);
      });
    }
    const body = document.createElement('div');
    body.className = 'pane-body' + (pane.activePath ? '' : ' empty');
    if (pane.activePath) {
      const f = state.openFiles.get(pane.activePath);
      if (f) body.appendChild(buildViewer(i, f));
    }
    el.appendChild(tabBar);
    el.appendChild(body);
    el.addEventListener('mousedown', () => { state.activePane = i; syncTreeSelection(); }, true);
    panesRoot.appendChild(el);
  }
  updateButtons();
  updateStatus();
}

function buildViewer(paneIdx, file) {
  const wrap = document.createElement('div');
  wrap.className = 'viewer';

  // content row holds editor + preview; its class drives the layout
  const contentRow = document.createElement('div');
  const modeClass = file.view === 'split' ? 'split'
    : (file.view === 'preview' ? 'single-preview' : 'single-editor');
  contentRow.className = 'content-row ' + modeClass;
  contentRow.dataset.mode = file.view;

  // toolbar (full width on top)
  const tb = document.createElement('div');
  tb.className = 'view-toolbar';
  const mkBtn = (mode, label) => {
    const b = document.createElement('button');
    b.className = 'view-btn' + (file.view === mode ? ' active' : '');
    b.textContent = label;
    b.addEventListener('click', () => {
      file.view = mode;
      const mc = mode === 'split' ? 'split'
        : (mode === 'preview' ? 'single-preview' : 'single-editor');
      contentRow.className = 'content-row ' + mc;
      contentRow.dataset.mode = mode;
      renderPanes();
    });
    return b;
  };
  tb.appendChild(mkBtn('editor', 'Edit'));
  tb.appendChild(mkBtn('split', 'Split'));
  tb.appendChild(mkBtn('preview', 'Preview'));
  const sp = document.createElement('div'); sp.className = 'spacer'; tb.appendChild(sp);
  const fp = document.createElement('div'); fp.className = 'file-path'; fp.textContent = file.path; tb.appendChild(fp);

  const editorWrap = document.createElement('div');
  editorWrap.className = 'editor-wrap';
  const ta = document.createElement('textarea');
  ta.className = 'editor';
  ta.value = file.content;
  ta.spellcheck = false;
  ta.addEventListener('input', () => {
    file.content = ta.value;
    file.dirty = (ta.value !== file.savedContent);
    renderPanes();
    const pv = contentRow.querySelector('.preview');
    if (pv) pv.innerHTML = renderMarkdown(file.content);
  });
  ta.addEventListener('scroll', () => {
    if (file.view === 'split') {
      const pv = contentRow.querySelector('.preview');
      if (pv) syncScroll(ta, pv);
    }
  });
  editorWrap.appendChild(ta);

  const previewWrap = document.createElement('div');
  previewWrap.className = 'preview-wrap';
  const pv = document.createElement('div');
  pv.className = 'preview';
  pv.innerHTML = renderMarkdown(file.content);
  pv.addEventListener('scroll', () => {
    if (file.view === 'split') syncScroll(pv, ta, true);
  });
  previewWrap.appendChild(pv);

  contentRow.appendChild(editorWrap);
  contentRow.appendChild(previewWrap);
  wrap.appendChild(tb);
  wrap.appendChild(contentRow);

  // Intercept link clicks inside preview -> open in OS default browser
  pv.addEventListener('click', (e) => {
    const a = e.target.closest('a');
    if (!a) return;
    const href = a.getAttribute('href') || '';
    if (!href || href.startsWith('#')) return; // allow in-page anchors
    e.preventDefault();
    if (window.api && window.api.openExternal) {
      window.api.openExternal(href);
    }
  });

  // Ctrl+S handler scoped (global handler also active)
  ta.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault(); saveFile(file);
    }
  });
  return wrap;
}

function syncScroll(src, dst, fromPreview = false) {
  if (!src || !dst) return;
  const ratio = src.scrollTop / Math.max(1, src.scrollHeight - src.clientHeight);
  dst.scrollTop = ratio * Math.max(1, dst.scrollHeight - dst.clientHeight);
}

// ---------- Save ----------
async function saveFile(file) {
  if (!file) return;
  await window.api.writeFile(file.path, file.content);
  file.savedContent = file.content;
  file.dirty = false;
  renderPanes();
  updateStatus();
}

function saveActive() {
  const p = state.panes[state.activePane].activePath;
  if (!p) return;
  const f = state.openFiles.get(p);
  if (f) saveFile(f);
}

// ---------- Split toggle ----------
function setSplit(on) {
  state.splitOn = on;
  renderPanes();
}
function toggleSplit() {
  setSplit(!state.splitOn);
}

// ---------- Sidebar toggle ----------
function setSidebar(visible) {
  state.sidebarVisible = visible;
  document.getElementById('app').classList.toggle('sidebar-collapsed', !visible);
  $('#btn-toggle-sidebar').classList.toggle('active-toggle', visible);
  $('#btn-toggle-sidebar').disabled = !state.folderPath;
}
function toggleSidebar() { if (state.folderPath) setSidebar(!state.sidebarVisible); }

// ---------- Theme toggle ----------
function setTheme(theme) {
  state.theme = theme;
  document.body.classList.toggle('theme-light', theme === 'light');
  const darkLink = document.getElementById('hljs-theme-dark');
  const lightLink = document.getElementById('hljs-theme-light');
  if (darkLink && lightLink) {
    darkLink.disabled = theme !== 'dark';
    lightLink.disabled = theme !== 'light';
  }
  const btn = $('#btn-theme');
  if (btn) {
    btn.classList.toggle('active-toggle', theme === 'light');
    btn.innerHTML = theme === 'light'
      ? '<svg viewBox="0 0 24 24" width="22" height="22"><path fill="currentColor" d="M12 7a5 5 0 100 10 5 5 0 000-10zm0-5v2m0 16v2m-10-10h2m16 0h2M4.2 4.2l1.4 1.4m12.8 12.8l1.4 1.4M4.2 19.8l1.4-1.4m12.8-12.8l1.4-1.4"/></svg>'
      : '<svg viewBox="0 0 24 24" width="22" height="22"><path fill="currentColor" d="M12 3a9 9 0 109 9c0-.46-.04-.92-.1-1.36a5.4 5.4 0 01-1.36.17A5.39 5.39 0 0112.1 6.5c0-.46.06-.92.17-1.36A5.4 5.4 0 0112 3z"/></svg>';
  }
}
function toggleTheme() { setTheme(state.theme === 'dark' ? 'light' : 'dark'); }

// ---------- Folder ----------
async function openFolder() {
  const p = await window.api.openFolderDialog();
  if (!p) return;
  const data = await window.api.listFolder(p);
  state.folderPath = data.root;
  state.tree = data.tree;
  sidebarTitle.textContent = 'EXPLORER — ' + state.folderPath.split(/[/\\]/).pop();
  renderTree();
  setSidebar(true);
  updateButtons();
  updateStatus();
}

// ---------- Buttons / status ----------
function updateButtons() {
  $('#btn-split').disabled = false;
  $('#btn-save').disabled = !state.panes[state.activePane].activePath;
  $('#btn-new-file').disabled = !state.folderPath;
  $('#btn-toggle-sidebar').disabled = !state.folderPath;
  $('#btn-split').classList.toggle('active', state.splitOn);
  $('#btn-toggle-sidebar').classList.toggle('active-toggle', state.sidebarVisible);
}
function updateStatus() {
  statusFolder.textContent = state.folderPath || '';
  const p = state.panes[state.activePane].activePath;
  if (!p) { statusInfo.textContent = ''; return; }
  const f = state.openFiles.get(p);
  if (!f) { statusInfo.textContent = ''; return; }
  const lines = f.content.split('\n').length;
  statusInfo.innerHTML =
    `<span>${f.dirty ? 'Unsaved' : 'Saved'}</span>` +
    `<span>${lines} lines</span>` +
    `<span>${f.content.length} chars</span>` +
    `<span>${f.view}</span>`;
}

// ---------- Resizer ----------
let resizing = false;
$('#sidebar-resizer').addEventListener('mousedown', (e) => {
  resizing = true;
  document.body.style.cursor = 'col-resize';
  e.preventDefault();
});
document.addEventListener('mousemove', (e) => {
  if (!resizing) return;
  const sidebar = $('#sidebar');
  const activityW = $('#activity-bar').offsetWidth;
  const newW = Math.min(500, Math.max(160, e.clientX - activityW));
  sidebar.style.width = newW + 'px';
});
document.addEventListener('mouseup', () => { if (resizing) { resizing = false; document.body.style.cursor = ''; } });

// ---------- Wiring ----------
$('#btn-open-folder').addEventListener('click', openFolder);
$('#btn-save').addEventListener('click', saveActive);
$('#btn-split').addEventListener('click', toggleSplit);
$('#btn-toggle-sidebar').addEventListener('click', toggleSidebar);
$('#btn-theme').addEventListener('click', toggleTheme);
$('#btn-zoom-in').addEventListener('click', () => window.api.zoomIn());
$('#btn-zoom-out').addEventListener('click', () => window.api.zoomOut());
$('#btn-new-file').addEventListener('click', async () => {
  if (!state.folderPath) return;
  const name = 'untitled-' + Date.now() + '.md';
  const full = state.folderPath + (navigator.platform.includes('Win') ? '\\' : '/') + name;
  await window.api.writeFile(full, '# New File\n\n');
  await openFolder(); // refresh tree
  openFile(full, state.activePane);
});

document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
    e.preventDefault(); saveActive();
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'o') {
    e.preventDefault(); openFolder();
  }
  if ((e.ctrlKey || e.metaKey) && e.key === '\\') {
    e.preventDefault(); toggleSplit();
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
    e.preventDefault(); toggleSidebar();
  }
  // Zoom: Ctrl+= / Ctrl+Plus / Ctrl+- / Ctrl+0
  if ((e.ctrlKey || e.metaKey) && (e.key === '=' || e.key === '+')) {
    e.preventDefault(); window.api.zoomIn();
  }
  if ((e.ctrlKey || e.metaKey) && e.key === '-') {
    e.preventDefault(); window.api.zoomOut();
  }
  if ((e.ctrlKey || e.metaKey) && e.key === '0') {
    e.preventDefault(); window.api.zoomReset();
  }
});

renderPanes();
updateButtons();
updateStatus();
setTheme('dark');