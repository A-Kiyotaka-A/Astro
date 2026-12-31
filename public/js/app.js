/* Astro application */
window.APP = {
  me: null, models: [], model: null, chats: [], currentChat: null,
  mode: 'chat', view: 'chat', currentProject: null, creationFilter: 'all',
  toggles: { thinking: false, search: false, imageGen: false, webdev: false },
  aspect: '1:1', attachments: [], streaming: false, abort: null, projects: []
};

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function api(url, opts = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...opts,
    body: opts.body ? JSON.stringify(opts.body) : undefined
  });
  if (res.status === 401) { location.href = '/login.html'; throw new Error('unauthorized'); }
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error || 'Request failed');
  return j;
}

function toast(msg, type) {
  const el = document.createElement('div');
  el.className = 'toast' + (type === 'error' ? ' error' : '');
  el.textContent = msg;
  $('toasts').appendChild(el);
  setTimeout(() => { el.style.opacity = '0'; el.style.transition = 'opacity .3s'; setTimeout(() => el.remove(), 320); }, 2600);
}

/* ── Theme ── */
function applyTheme() {
  const pref = APP.me.settings.theme;
  const dark = pref === 'dark' || (pref === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
}
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if (APP.me && APP.me.settings.theme === 'system') applyTheme(); });

/* ── Markdown ── */
function md(text) {
  let html;
  if (window.marked) {
    html = marked.parse(text, { breaks: true, gfm: true });
  } else {
    html = '<p>' + esc(text).replace(/\n/g, '<br>') + '</p>';
  }
  if (window.DOMPurify) html = DOMPurify.sanitize(html, { ADD_ATTR: ['target'] });
  return html;
}

function enhanceCode(container) {
  container.querySelectorAll('pre > code').forEach(code => {
    const pre = code.parentElement;
    if (pre.dataset.enhanced) return;
    pre.dataset.enhanced = '1';
    const lang = (code.className.match(/language-(\w+)/) || [])[1] || 'code';
    if (window.hljs) { try { hljs.highlightElement(code); } catch (e) {} }
    const head = document.createElement('div');
    head.className = 'code-head';
    head.innerHTML = `<span>${esc(lang)}</span><button><svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:14px;height:14px"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>Copy</button>`;
    head.querySelector('button').onclick = () => { navigator.clipboard.writeText(code.textContent); toast(t('copied')); };
    pre.prepend(head);
  });
  container.querySelectorAll('a').forEach(a => { a.target = '_blank'; a.rel = 'noopener'; });
}

/* ── Init ── */
async function init() {
  const { user } = await api('/api/me');
  APP.me = user;
  applyTheme(); applyI18n();
  renderUser();
  mountComposer();
  bindUI();
  const [{ models }, { chats }, { projects }] = await Promise.all([api('/api/models'), api('/api/chats'), api('/api/projects')]);
  APP.models = models; APP.chats = chats; APP.projects = projects;
  APP.model = localStorage.getItem('astro_model') || models[0].id;
  if (!models.some(m => m.id === APP.model)) APP.model = models[0].id;
  $('modelName').textContent = (models.find(m => m.id === APP.model) || models[0]).name;
  renderChatList(); renderProjectList();
  showHome();
}

function renderUser() {
  $('userName').textContent = APP.me.name;
  const av = $('userAvatar');
  av.innerHTML = APP.me.picture ? `<img src="${esc(APP.me.picture)}" alt="">` : esc((APP.me.name || '?')[0].toUpperCase());
}

/* ── Composer ── */
let composerEl = null;
function mountComposer() {
  composerEl = $('composerTpl').content.firstElementChild.cloneNode(true);
  $('homeComposerSlot').appendChild(composerEl);
  const input = composerEl.querySelector('#composerInput');
  input.addEventListener('input', () => {
    input.style.height = 'auto';
    input.style.height = Math.min(input.scrollHeight, 200) + 'px';
    updateSendBtn();
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); onSend(); }
  });
  input.addEventListener('paste', (e) => {
    const text = (e.clipboardData || {}).getData ? e.clipboardData.getData('text') : '';
    if (text && text.length > 2000 && APP.me.settings.pasteAsFile) {
      e.preventDefault();
      addAttachment(new File([text], 'pasted-text.txt', { type: 'text/plain' }));
      toast(t('pasteAsFile'));
    }
  });
  composerEl.querySelector('#sendBtn').onclick = () => { if (APP.streaming) stopStream(); else onSend(); };
  composerEl.querySelector('#attachBtn').onclick = () => $('fileInput').click();
  composerEl.querySelector('#modelBtn').onclick = (e) => openModelMenu(e.currentTarget);
  composerEl.querySelector('#micBtn').onclick = startMic;
  const chips = { thinkChip: 'thinking', searchChip: 'search', imageChip: 'imageGen', webdevChip: 'webdev' };
  Object.entries(chips).forEach(([id, key]) => {
    composerEl.querySelector('#' + id).onclick = () => {
      APP.toggles[key] = !APP.toggles[key];
      if (key === 'imageGen' && APP.toggles.imageGen) { APP.toggles.webdev = false; APP.toggles.search = false; APP.toggles.thinking = false; }
      if ((key === 'webdev' || key === 'search' || key === 'thinking') && APP.toggles[key]) APP.toggles.imageGen = false;
      syncChips();
    };
  });
  composerEl.querySelector('#aspectChip').onclick = (e) => openAspectMenu(e.currentTarget);
  $('fileInput').addEventListener('change', async (e) => {
    for (const f of e.target.files) await addAttachment(f);
    e.target.value = '';
  });
  syncChips();
}

function moveComposer(slotId) { $(slotId).appendChild(composerEl); }
function syncChips() {
  composerEl.querySelector('#thinkChip').classList.toggle('on', APP.toggles.thinking);
  composerEl.querySelector('#searchChip').classList.toggle('on', APP.toggles.search);
  composerEl.querySelector('#imageChip').classList.toggle('on', APP.toggles.imageGen);
  composerEl.querySelector('#webdevChip').classList.toggle('on', APP.toggles.webdev);
  composerEl.querySelector('#aspectChip').style.display = APP.toggles.imageGen ? '' : 'none';
  composerEl.querySelector('#aspectLabel').textContent = APP.aspect;
  const input = composerEl.querySelector('#composerInput');
  input.placeholder = APP.toggles.imageGen ? 'Describe the image you want…' : (APP.mode === 'agent' ? t('agentPlaceholder') : t('placeholder'));
}
function updateSendBtn() {
  const btn = composerEl.querySelector('#sendBtn');
  const has = composerEl.querySelector('#composerInput').value.trim() || APP.attachments.length;
  btn.classList.toggle('ready', !!has && !APP.streaming);
  btn.classList.toggle('stop', APP.streaming);
  btn.innerHTML = APP.streaming
    ? '<svg class="ic" viewBox="0 0 24 24" fill="currentColor"><rect x="7" y="7" width="10" height="10" rx="2"/></svg>'
    : '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 19V5"/><path d="m5 12 7-7 7 7"/></svg>';
}

async function addAttachment(file) {
  if (file.size > 15 * 1024 * 1024) { toast(file.name + ' is too large (max 15 MB)', 'error'); return; }
  const data = await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result.split(',')[1]); fr.readAsDataURL(file); });
  APP.attachments.push({ name: file.name, mime: file.type || 'application/octet-stream', size: file.size, data });
  renderAttachments();
}
function renderAttachments() {
  const row = composerEl.querySelector('#attachRow');
  row.style.display = APP.attachments.length ? 'flex' : 'none';
  row.innerHTML = '';
  APP.attachments.forEach((a, i) => {
    const chip = document.createElement('div');
    chip.className = 'attach-chip';
    const thumb = /^image\//.test(a.mime) ? `<img src="data:${a.mime};base64,${a.data}">` : '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6"/></svg>';
    chip.innerHTML = `${thumb}<span class="nm">${esc(a.name)}</span><button title="Remove"><svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:14px;height:14px"><path d="M18 6 6 18M6 6l12 12"/></svg></button>`;
    chip.querySelector('button').onclick = () => { APP.attachments.splice(i, 1); renderAttachments(); updateSendBtn(); };
    row.appendChild(chip);
  });
  updateSendBtn();
}

/* ── Menus ── */
let openMenuEl = null;
function closeMenu() { if (openMenuEl) { openMenuEl.remove(); openMenuEl = null; } }
document.addEventListener('click', (e) => { if (openMenuEl && !openMenuEl.contains(e.target) && !e.target.closest('.model-select') && !e.target.closest('.more') && !e.target.closest('#aspectChip') && !e.target.closest('#userBtn')) closeMenu(); });
function showMenu(anchor, items, opts = {}) {
  closeMenu();
  const m = document.createElement('div');
  m.className = 'menu';
  items.forEach(it => {
    if (it === '-') { m.appendChild(document.createElement('hr')); return; }
    const b = document.createElement('button');
    b.className = 'mi' + (it.danger ? ' danger' : '');
    b.innerHTML = `${it.icon || ''}<div class="col"><div>${esc(it.label)}</div>${it.sub ? `<div class="sub">${esc(it.sub)}</div>` : ''}</div>${it.checked ? '<svg class="ic check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="m5 13 4 4L19 7"/></svg>' : ''}`;
    b.onclick = () => { closeMenu(); it.onClick && it.onClick(); };
    m.appendChild(b);
  });
  document.body.appendChild(m);
  const r = anchor.getBoundingClientRect();
  const mw = m.offsetWidth, mh = m.offsetHeight;
  let left = opts.alignRight ? r.right - mw : r.left;
  left = Math.max(8, Math.min(left, innerWidth - mw - 8));
  let top = opts.up ? r.top - mh - 6 : r.bottom + 6;
  if (top + mh > innerHeight - 8) top = Math.max(8, r.top - mh - 6);
  m.style.left = left + 'px'; m.style.top = top + 'px';
  openMenuEl = m;
}
function openModelMenu(anchor) {
  showMenu(anchor, APP.models.map(m => ({
    label: m.name, sub: m.description, checked: m.id === APP.model,
    onClick: () => { APP.model = m.id; localStorage.setItem('astro_model', m.id); $('modelName').textContent = m.name; }
  })), { up: true, alignRight: true });
}
function openAspectMenu(anchor) {
  showMenu(anchor, ['1:1', '16:9', '9:16', '4:3', '3:4'].map(a => ({
    label: a, checked: a === APP.aspect, onClick: () => { APP.aspect = a; syncChips(); }
  })), { up: true });
}

/* ── Views ── */
function setView(v) {
  APP.view = v;
  document.querySelectorAll('.view').forEach(el => el.classList.remove('active'));
  $({ chat: 'chatView', creations: 'creationsView', coder: 'coderView', project: 'projectView' }[v]).classList.add('active');
  $('modeToggle').style.display = v === 'chat' ? '' : 'none';
  $('viewTitle').style.display = 'none';
  document.querySelectorAll('.side-item').forEach(el => el.classList.remove('active'));
  if (v === 'creations') { $('creationsBtn').classList.add('active'); loadCreations(); }
  if (v === 'coder') { $('coderBtn').classList.add('active'); moveComposer('coderComposerSlot'); APP.toggles.webdev = true; APP.toggles.imageGen = false; syncChips(); loadCoder(); }
  if (v === 'chat') $('newChatBtn').classList.add('active');
}
function showHome() {
  APP.currentChat = null;
  setView('chat');
  $('hero').style.display = 'flex';
  $('messages').innerHTML = '';
  moveComposer('homeComposerSlot');
  renderChatList();
  composerEl.querySelector('#composerInput').focus();
}
async function openChat(id) {
  const { chat, messages } = await api('/api/chats/' + id);
  APP.currentChat = chat;
  APP.mode = chat.mode || 'chat';
  syncMode();
  setView('chat');
  $('hero').style.display = 'none';
  moveComposer('chatComposerSlot');
  const box = $('messages');
  box.innerHTML = '';
  messages.forEach(m => box.appendChild(renderMessage(m)));
  renderChatList();
  scrollBottom();
}
function scrollBottom() { const s = $('chatScroll'); s.scrollTop = s.scrollHeight; }
function syncMode() {
  $('modeChat').classList.toggle('active', APP.mode === 'chat');
  $('modeAgent').classList.toggle('active', APP.mode === 'agent');
  syncChips();
}

/* ── Messages ── */
function renderMessage(m) {
  const wrap = document.createElement('div');
  wrap.className = 'msg ' + (m.role === 'user' ? 'msg-user' : 'msg-assistant');
  wrap.dataset.id = m.id;
  if (m.role === 'user') {
    const atts = (m.attachments || []).map(a => `<div class="attach-chip"><svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6"/></svg><span class="nm">${esc(a.name)}</span></div>`).join('');
    wrap.innerHTML = `<div>${atts ? `<div class="atts">${atts}</div>` : ''}${m.content ? `<div class="bubble">${esc(m.content)}</div>` : ''}</div>`;
    return wrap;
  }
  let inner = '';
  if (m.thinking) inner += thinkBoxHtml(m.thinking, true);
  inner += '<div class="content">' + md(m.content || '') + '</div>';
  if (m.sources && m.sources.length) inner += sourcesHtml(m.sources);
  if (m.images && m.images.length) inner += `<div class="gen-images">${m.images.map(im => `<img src="${esc(im.url)}" data-full="${esc(im.url)}">`).join('')}</div>`;
  if (m.artifact) inner += artifactCardHtml(m.artifact);
  inner += assistantActionsHtml();
  wrap.innerHTML = inner;
  enhanceCode(wrap);
  bindAssistant(wrap, m);
  return wrap;
}
function thinkBoxHtml(text, done) {
  return `<div class="think-box"><button class="think-head"><svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:15px;height:15px"><path d="M12 3a6 6 0 0 1 4.5 10c-.7.8-1.5 1.9-1.5 3h-6c0-1.1-.8-2.2-1.5-3A6 6 0 0 1 12 3Z"/><path d="M9.5 20h5"/></svg><span>${done ? t('thinkingDone') : t('thoughtProcess') + '…'}</span><svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:13px;height:13px;margin-inline-start:auto"><path d="m6 9 6 6 6-6"/></svg></button><div class="think-body" style="display:none">${esc(text)}</div></div>`;
}
function sourcesHtml(items) {
  return `<div class="sources">${items.map(s => `<a class="source-chip" href="${esc(s.uri)}" target="_blank" rel="noopener"><svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:12px;height:12px"><circle cx="12" cy="12" r="9"/><path d="M3 12h18"/></svg><span>${esc(s.title || s.uri)}</span></a>`).join('')}</div>`;
}
function artifactCardHtml(html) {
  return `<div class="artifact-card"><div class="artifact-head"><svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m8 8-4 4 4 4"/><path d="m16 8 4 4-4 4"/></svg><span class="t">Web app</span><button class="btn art-open">Open</button><button class="btn art-dl">Download</button></div><iframe class="artifact-frame" sandbox="allow-scripts allow-forms allow-modals allow-popups"></iframe></div>`;
}
function assistantActionsHtml() {
  const ic = (p) => `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">${p}</svg>`;
  return `<div class="msg-actions">
    <button class="icon-btn act-copy" title="${t('copy')}">${ic('<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>')}</button>
    <button class="icon-btn act-regen" title="${t('regenerate')}">${ic('<path d="M21 12a9 9 0 1 1-2.6-6.4"/><path d="M21 3v6h-6"/>')}</button>
    <button class="icon-btn act-tts" title="${t('readAloud')}">${ic('<path d="M11 5 6 9H2v6h4l5 4V5Z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.5 5.5a9 9 0 0 1 0 13"/>')}</button>
    <button class="icon-btn act-like" title="${t('like')}">${ic('<path d="M7 10v12H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h3Zm0 0 4-8a3 3 0 0 1 3 3v4h5.5a2 2 0 0 1 2 2.3l-1.4 8A2 2 0 0 1 18 22H7"/>')}</button>
    <button class="icon-btn act-dislike" title="${t('dislike')}">${ic('<path d="M17 14V2h3a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-3Zm0 0-4 8a3 3 0 0 1-3-3v-4H4.5a2 2 0 0 1-2-2.3l1.4-8A2 2 0 0 1 6 2h11"/>')}</button>
    <button class="icon-btn act-doc" title="${t('saveDoc')}">${ic('<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6"/><path d="M12 18v-6"/><path d="m9 15 3 3 3-3"/>')}</button>
  </div>`;
}
function bindAssistant(wrap, m) {
  const think = wrap.querySelector('.think-head');
  if (think) think.onclick = () => { const b = wrap.querySelector('.think-body'); b.style.display = b.style.display === 'none' ? 'block' : 'none'; };
  wrap.querySelectorAll('.gen-images img').forEach(img => { img.onclick = () => openViewer(img.dataset.full); });
  const frame = wrap.querySelector('.artifact-frame');
  if (frame && m.artifact) {
    frame.srcdoc = m.artifact;
    wrap.querySelector('.art-open').onclick = () => openArtifactModal(m.artifact);
    wrap.querySelector('.art-dl').onclick = () => downloadText('astro-app.html', m.artifact, 'text/html');
  }
  const content = () => wrap.querySelector('.content').innerText;
  wrap.querySelector('.act-copy').onclick = () => { navigator.clipboard.writeText(content()); toast(t('copied')); };
  wrap.querySelector('.act-regen').onclick = () => { if (!APP.streaming) regenerate(); };
  wrap.querySelector('.act-tts').onclick = (e) => speak(content(), e.currentTarget);
  wrap.querySelector('.act-like').onclick = (e) => { e.currentTarget.classList.toggle('on'); wrap.querySelector('.act-dislike').classList.remove('on'); };
  wrap.querySelector('.act-dislike').onclick = (e) => { e.currentTarget.classList.toggle('on'); wrap.querySelector('.act-like').classList.remove('on'); };
  wrap.querySelector('.act-doc').onclick = async () => {
    await api('/api/creations', { method: 'POST', body: { type: 'document', title: (APP.currentChat?.title || 'Document').slice(0, 100), content: wrap.querySelector('.content').dataset.raw || content(), chatId: APP.currentChat?.id } });
    toast(t('saved'));
  };
  wrap.querySelector('.content').dataset.raw = m.content || '';
}

/* ── Send / stream ── */
async function onSend() {
  const input = composerEl.querySelector('#composerInput');
  const message = input.value.trim();
  if ((!message && !APP.attachments.length) || APP.streaming) return;
  const fromCoder = APP.view === 'coder';
  if (fromCoder) { APP.toggles.webdev = true; setView('chat'); }
  if (!APP.currentChat) {
    $('hero').style.display = 'none';
    moveComposer('chatComposerSlot');
  }
  input.value = ''; input.style.height = 'auto';
  const atts = APP.attachments.slice();
  APP.attachments = []; renderAttachments();
  await streamChat({ message, attachments: atts, projectId: APP.currentProject });
}
async function regenerate() {
  if (!APP.currentChat || APP.streaming) return;
  const box = $('messages');
  const lastAssistant = [...box.querySelectorAll('.msg-assistant')].pop();
  if (lastAssistant) lastAssistant.remove();
  await streamChat({ message: '', regenerate: true });
}
function stopStream() { if (APP.abort) APP.abort.abort(); }

async function streamChat({ message, attachments = [], regenerate = false, projectId = null }) {
  APP.streaming = true; updateSendBtn();
  const box = $('messages');
  if (!regenerate && (message || attachments.length)) {
    box.appendChild(renderMessage({ id: 'tmp-user', role: 'user', content: message, attachments: attachments.map(a => ({ name: a.name })) }));
  }
  const wrap = document.createElement('div');
  wrap.className = 'msg msg-assistant';
  wrap.innerHTML = '<div class="status-line"><div class="spinner"></div><span>…</span></div><div class="content" style="display:none"></div>';
  box.appendChild(wrap);
  scrollBottom();

  const ac = new AbortController();
  APP.abort = ac;
  let full = '', thought = '', sources = [], images = [], artifact = null, messageId = null, errored = false;
  const statusEl = wrap.querySelector('.status-line');
  const contentEl = wrap.querySelector('.content');
  let raf = 0;
  const paint = () => {
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      contentEl.innerHTML = md(full);
      enhanceCode(contentEl);
      scrollBottom();
    });
  };

  try {
    const res = await fetch('/api/chat', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: ac.signal,
      body: JSON.stringify({
        chatId: APP.currentChat?.id || null, message, attachments, mode: APP.mode, model: APP.model,
        thinking: APP.toggles.thinking, search: APP.toggles.search, imageGen: APP.toggles.imageGen,
        webdev: APP.toggles.webdev, aspect: APP.aspect, regenerate, projectId
      })
    });
    if (res.status === 401) { location.href = '/login.html'; return; }
    if (!res.ok) { const j = await res.json().catch(() => ({})); throw new Error(j.error || 'Request failed'); }
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let idx;
      while ((idx = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, idx).trim(); buf = buf.slice(idx + 1);
        if (!line.startsWith('data:')) continue;
        let ev; try { ev = JSON.parse(line.slice(5)); } catch (e) { continue; }
        if (ev.type === 'meta') {
          const wasNew = !APP.currentChat;
          if (wasNew || APP.currentChat.id !== ev.chatId) {
            APP.currentChat = { id: ev.chatId, title: 'New chat', mode: APP.mode };
            await refreshChats();
          }
        } else if (ev.type === 'status') {
          statusEl.style.display = 'flex';
          statusEl.querySelector('span').textContent = ev.text;
        } else if (ev.type === 'thought') {
          thought += ev.text;
          let tb = wrap.querySelector('.think-box');
          if (!tb) { wrap.insertAdjacentHTML('afterbegin', thinkBoxHtml('', false)); tb = wrap.querySelector('.think-box'); tb.querySelector('.think-head').onclick = () => { const b = tb.querySelector('.think-body'); b.style.display = b.style.display === 'none' ? 'block' : 'none'; }; tb.querySelector('.think-body').style.display = 'block'; }
          tb.querySelector('.think-body').textContent = thought;
          scrollBottom();
        } else if (ev.type === 'text') {
          statusEl.style.display = 'none';
          contentEl.style.display = 'block';
          full += ev.text; paint();
        } else if (ev.type === 'sources') {
          sources = ev.items;
        } else if (ev.type === 'image') {
          images.push({ url: ev.url, id: ev.id });
        } else if (ev.type === 'artifact') {
          artifact = ev.html;
        } else if (ev.type === 'memory') {
          toast('Memory saved: ' + ev.text);
        } else if (ev.type === 'done') {
          messageId = ev.messageId;
          if (ev.title && APP.currentChat) { APP.currentChat.title = ev.title; refreshChats(); }
        } else if (ev.type === 'error') {
          errored = true;
          statusEl.style.display = 'none';
          wrap.insertAdjacentHTML('beforeend', `<div class="error-box">${esc(ev.message)}</div>`);
        }
      }
    }
  } catch (e) {
    if (e.name !== 'AbortError') {
      errored = true;
      statusEl.style.display = 'none';
      wrap.insertAdjacentHTML('beforeend', `<div class="error-box">${esc(e.message)}</div>`);
    }
  }

  statusEl.remove();
  const tb = wrap.querySelector('.think-box');
  if (tb) tb.querySelector('.think-head span').textContent = t('thinkingDone');
  if (!full && !images.length && !errored) contentEl.innerHTML = md('(stopped)');
  contentEl.style.display = 'block';
  contentEl.innerHTML = md(full || (images.length ? 'Here is your generated image:' : contentEl.textContent));
  contentEl.dataset.raw = full;
  enhanceCode(contentEl);
  if (sources.length) wrap.insertAdjacentHTML('beforeend', sourcesHtml(sources));
  if (images.length) {
    wrap.insertAdjacentHTML('beforeend', `<div class="gen-images">${images.map(im => `<img src="${esc(im.url)}" data-full="${esc(im.url)}">`).join('')}</div>`);
    wrap.querySelectorAll('.gen-images img').forEach(img => { img.onclick = () => openViewer(img.dataset.full); });
  }
  if (artifact) {
    wrap.insertAdjacentHTML('beforeend', artifactCardHtml(artifact));
    const frame = wrap.querySelector('.artifact-frame');
    frame.srcdoc = artifact;
    wrap.querySelector('.art-open').onclick = () => openArtifactModal(artifact);
    wrap.querySelector('.art-dl').onclick = () => downloadText('astro-app.html', artifact, 'text/html');
  }
  if (!errored) {
    wrap.insertAdjacentHTML('beforeend', assistantActionsHtml());
    bindAssistant(wrap, { id: messageId, role: 'assistant', content: full, artifact, images, sources });
    if (APP.me.settings.autoCopy && full) navigator.clipboard.writeText(full).catch(() => {});
  }
  APP.streaming = false; APP.abort = null; updateSendBtn();
  refreshChats();
  scrollBottom();
}

/* ── Chat list / projects ── */
async function refreshChats() {
  const { chats } = await api('/api/chats');
  APP.chats = chats;
  renderChatList();
}
function chatItemEl(c) {
  const b = document.createElement('button');
  b.className = 'chat-item' + (APP.currentChat && APP.currentChat.id === c.id ? ' active' : '');
  b.innerHTML = `<span class="t">${esc(c.title)}</span><span class="more"><svg class="ic" viewBox="0 0 24 24" fill="currentColor" style="width:15px;height:15px"><circle cx="5" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="19" cy="12" r="1.7"/></svg></span>`;
  b.onclick = () => openChat(c.id);
  b.querySelector('.more').onclick = (e) => {
    e.stopPropagation();
    showMenu(e.currentTarget, [
      { label: t('rename'), onClick: () => renameChat(c) },
      { label: t('chatExport'), onClick: () => exportChat(c) },
      '-',
      { label: t('delete'), danger: true, onClick: () => confirmModal(t('deleteChatQ'), async () => { await api('/api/chats/' + c.id, { method: 'DELETE' }); if (APP.currentChat?.id === c.id) showHome(); refreshChats(); }) }
    ]);
  };
  return b;
}
function renderChatList() {
  const list = $('chatList');
  list.innerHTML = '';
  APP.chats.forEach(c => list.appendChild(chatItemEl(c)));
}
async function renameChat(c) {
  promptModal(t('rename'), c.title, async (val) => {
    if (!val.trim()) return;
    await api('/api/chats/' + c.id, { method: 'PATCH', body: { title: val.trim() } });
    if (APP.currentChat?.id === c.id) APP.currentChat.title = val.trim();
    refreshChats();
  });
}
async function exportChat(c) {
  const { chat, messages } = await api('/api/chats/' + c.id);
  let out = '# ' + chat.title + '\n\n';
  messages.forEach(m => { out += '## ' + (m.role === 'user' ? 'You' : 'Astro') + '\n\n' + m.content + '\n\n'; });
  downloadText(chat.title.replace(/[^\w\- ]/g, '').slice(0, 50) + '.md', out, 'text/markdown');
}
function renderProjectList() {
  const list = $('projectList');
  list.innerHTML = '';
  APP.projects.forEach(p => {
    const b = document.createElement('button');
    b.className = 'chat-item';
    b.innerHTML = `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:15px;height:15px;color:var(--text-3)"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/></svg><span class="t">${esc(p.name)}</span>`;
    b.onclick = () => openProject(p.id);
    list.appendChild(b);
  });
}
async function openProject(id) {
  const p = APP.projects.find(x => x.id === id);
  APP.currentProject = id;
  setView('project');
  $('projectTitle').textContent = p.name;
  $('projectInstr').textContent = p.instructions || '';
  const { chats } = await api('/api/chats?project=' + id);
  const box = $('projectChats');
  box.innerHTML = '';
  chats.forEach(c => box.appendChild(chatItemEl(c)));
  if (!chats.length) box.innerHTML = `<div class="empty-state" style="padding:30px"><div class="t">${t('allChats')}: 0</div></div>`;
}
function projectModal(existing) {
  const body = `
    <div class="field"><label>${t('projectName')}</label><input type="text" id="pmName" value="${esc(existing?.name || '')}"></div>
    <div class="field"><label>${t('projectInstructions')}</label><textarea id="pmInstr">${esc(existing?.instructions || '')}</textarea></div>`;
  modal(existing ? t('editProject') : t('newProject'), body, async () => {
    const name = $('pmName').value.trim();
    if (!name) return false;
    if (existing) await api('/api/projects/' + existing.id, { method: 'PATCH', body: { name, instructions: $('pmInstr').value } });
    else await api('/api/projects', { method: 'POST', body: { name, instructions: $('pmInstr').value } });
    const { projects } = await api('/api/projects');
    APP.projects = projects; renderProjectList();
    if (existing && APP.currentProject === existing.id) openProject(existing.id);
  });
}

/* ── Creations ── */
async function loadCreations() {
  const { creations } = await api('/api/creations?type=' + APP.creationFilter);
  const body = $('creationsBody');
  if (!creations.length) {
    body.innerHTML = `<div class="empty-state"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.2"><path d="M21 8v13H3V8"/><path d="M1 3h22v5H1z"/><path d="M10 12h4"/></svg><div class="t">${t('emptyCreations')}</div><div>${t('emptyCreationsSub')}</div></div>`;
    return;
  }
  body.innerHTML = '<div class="creations-grid"></div>';
  const grid = body.firstChild;
  creations.forEach(c => {
    const card = document.createElement('div');
    card.className = 'creation-card';
    if (c.type === 'image') {
      card.innerHTML = `<img src="${esc(c.url)}"><div class="meta">${esc(c.title)}</div><button class="del"><svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:14px;height:14px"><path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/></svg></button>`;
      card.querySelector('img').onclick = () => openViewer(c.url);
    } else if (c.type === 'webdev') {
      card.innerHTML = `<div class="doc"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="m8 8-4 4 4 4"/><path d="m16 8 4 4-4 4"/><path d="m13 5-2 14"/></svg></div><div class="meta">${esc(c.title)}</div><button class="del"><svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:14px;height:14px"><path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/></svg></button>`;
      card.querySelector('.doc').onclick = () => openArtifactModal(c.content);
    } else {
      card.innerHTML = `<div class="doc"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6"/><path d="M8 13h8M8 17h5"/></svg></div><div class="meta">${esc(c.title)}</div><button class="del"><svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:14px;height:14px"><path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/></svg></button>`;
      card.querySelector('.doc').onclick = () => documentModal(c);
    }
    card.querySelector('.del').onclick = async (e) => { e.stopPropagation(); await api('/api/creations/' + c.id, { method: 'DELETE' }); loadCreations(); };
    grid.appendChild(card);
  });
}
async function loadCoder() {
  const { creations } = await api('/api/creations?type=webdev');
  const grid = $('coderGrid');
  grid.innerHTML = '';
  creations.forEach(c => {
    const card = document.createElement('div');
    card.className = 'coder-card';
    card.innerHTML = `<iframe sandbox="allow-scripts"></iframe><div class="meta">${esc(c.title)}</div>`;
    card.querySelector('iframe').srcdoc = c.content;
    card.onclick = () => openArtifactModal(c.content);
    grid.appendChild(card);
  });
}
function documentModal(c) {
  modal(c.title, `<div class="msg-assistant"><div class="content">${md(c.content)}</div></div>`, null, [
    { label: 'Download .md', primary: true, onClick: () => downloadText(c.title.slice(0, 50) + '.md', c.content, 'text/markdown') }
  ]);
}
function openArtifactModal(html) {
  const back = document.createElement('div');
  back.className = 'modal-back';
  back.innerHTML = `<div class="modal" style="max-width:960px;height:85vh">
    <div class="modal-head"><span>Web app</span>
      <span style="display:flex;gap:8px">
        <button class="btn" id="artNewTab">Open in new tab</button>
        <button class="btn" id="artDl">Download</button>
        <button class="icon-btn" id="artClose"><svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 6 6 18M6 6l12 12"/></svg></button>
      </span></div>
    <div class="modal-body" style="flex:1;padding:0 22px 22px"><iframe id="artFrame" sandbox="allow-scripts allow-forms allow-modals allow-popups" style="width:100%;height:100%;border:1px solid var(--border);border-radius:12px;background:#fff"></iframe></div>
  </div>`;
  document.body.appendChild(back);
  back.querySelector('#artFrame').srcdoc = html;
  const close = () => back.remove();
  back.querySelector('#artClose').onclick = close;
  back.onclick = (e) => { if (e.target === back) close(); };
  back.querySelector('#artDl').onclick = () => downloadText('astro-app.html', html, 'text/html');
  back.querySelector('#artNewTab').onclick = () => {
    const blob = new Blob([html], { type: 'text/html' });
    window.open(URL.createObjectURL(blob), '_blank');
  };
}

/* ── Viewer ── */
function openViewer(url) {
  $('viewerImg').src = url;
  $('viewer').classList.add('open');
  $('viewerDownload').onclick = async () => {
    const r = await fetch(url); const b = await r.blob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(b); a.download = 'astro-image.png'; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
}
$('viewerClose').onclick = () => $('viewer').classList.remove('open');
$('viewer').onclick = (e) => { if (e.target === $('viewer')) $('viewer').classList.remove('open'); };

/* ── Modals ── */
function modal(title, bodyHtml, onSave, extraButtons) {
  const back = document.createElement('div');
  back.className = 'modal-back';
  const foot = extraButtons
    ? extraButtons.map((b, i) => `<button class="btn${b.primary ? ' primary' : ''}" data-b="${i}">${esc(b.label)}</button>`).join('')
    : `<button class="btn" id="mCancel">${t('cancel')}</button>${onSave ? `<button class="btn primary" id="mSave">${t('save')}</button>` : ''}`;
  back.innerHTML = `<div class="modal"><div class="modal-head"><span>${esc(title)}</span><button class="icon-btn" id="mClose"><svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 6 6 18M6 6l12 12"/></svg></button></div><div class="modal-body">${bodyHtml}</div><div class="modal-foot">${foot}</div></div>`;
  document.body.appendChild(back);
  const close = () => back.remove();
  back.querySelector('#mClose').onclick = close;
  back.onclick = (e) => { if (e.target === back) close(); };
  const cancel = back.querySelector('#mCancel'); if (cancel) cancel.onclick = close;
  const save = back.querySelector('#mSave');
  if (save) save.onclick = async () => {
    save.disabled = true;
    try { const r = await onSave(); if (r !== false) close(); } catch (e) { toast(e.message, 'error'); }
    save.disabled = false;
  };
  if (extraButtons) extraButtons.forEach((b, i) => { back.querySelector(`[data-b="${i}"]`).onclick = () => { b.onClick(); if (b.keepOpen !== true) close(); }; });
  return back;
}
function promptModal(title, value, onSave) {
  modal(title, `<div class="field"><input type="text" id="pmVal" value="${esc(value)}"></div>`, () => onSave($('pmVal').value));
  setTimeout(() => { const i = $('pmVal'); i.focus(); i.select(); }, 50);
}
function confirmModal(text, onYes) {
  modal(text, '', null, [
    { label: t('cancel'), onClick: () => {} },
    { label: t('confirm'), primary: true, onClick: onYes }
  ]);
}
function downloadText(name, text, mime) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: mime }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

/* ── TTS & mic ── */
let speakingBtn = null;
function speak(text, btn) {
  if (!('speechSynthesis' in window)) { toast('Speech not supported in this browser', 'error'); return; }
  if (speechSynthesis.speaking) { speechSynthesis.cancel(); if (speakingBtn) speakingBtn.classList.remove('on'); if (speakingBtn === btn) { speakingBtn = null; return; } }
  const u = new SpeechSynthesisUtterance(text.slice(0, 5000));
  const voices = speechSynthesis.getVoices();
  const pref = APP.me.settings.voice;
  const v = voices.find(v => v.name === pref) || voices.find(v => v.lang.startsWith(document.documentElement.lang));
  if (v) u.voice = v;
  btn.classList.add('on'); speakingBtn = btn;
  u.onend = () => { btn.classList.remove('on'); speakingBtn = null; };
  speechSynthesis.speak(u);
}
function startMic() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) { toast('Voice input not supported in this browser', 'error'); return; }
  const rec = new SR();
  rec.lang = document.documentElement.lang === 'ar' ? 'ar-SA' : document.documentElement.lang;
  rec.interimResults = true;
  const input = composerEl.querySelector('#composerInput');
  const base = input.value;
  composerEl.querySelector('#micBtn').style.color = 'var(--danger)';
  rec.onresult = (e) => {
    let txt = '';
    for (const r of e.results) txt += r[0].transcript;
    input.value = (base ? base + ' ' : '') + txt;
    updateSendBtn();
  };
  rec.onend = () => { composerEl.querySelector('#micBtn').style.color = ''; };
  rec.onerror = () => { composerEl.querySelector('#micBtn').style.color = ''; };
  rec.start();
}

/* ── Settings ── */
const SETTINGS_SECTIONS = [
  ['general', 'general', '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.6-1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3h.1a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5h.1a1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9v.1a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z"/>'],
  ['usage', 'usage', '<path d="M3 3v18h18"/><path d="m7 14 4-4 3 3 5-6"/>'],
  ['ui', 'ui', '<rect x="2" y="4" width="20" height="14" rx="2"/><path d="M8 22h8M12 18v4"/>'],
  ['chats', 'chats', '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2Z"/>'],
  ['personalization', 'personalization', '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>'],
  ['account', 'account', '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>'],
  ['about', 'about', '<circle cx="12" cy="12" r="9"/><path d="M12 16v-5"/><path d="M12 8h.01"/>']
];
let settingsSection = 'general';
function openSettings(section) {
  settingsSection = section || 'general';
  $('settingsView').classList.add('open');
  renderSettings();
}
function renderSettings() {
  const nav = $('settingsNav');
  nav.innerHTML = '';
  SETTINGS_SECTIONS.forEach(([id, key, icon]) => {
    const b = document.createElement('button');
    b.className = id === settingsSection ? 'active' : '';
    b.innerHTML = `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">${icon}</svg><span>${t(key)}</span>`;
    b.onclick = () => { settingsSection = id; renderSettings(); };
    nav.appendChild(b);
  });
  const c = $('settingsContent');
  const s = APP.me.settings;
  const row = (label, right, desc) => `<div class="s-row"><div class="lbl"><div>${label}</div>${desc ? `<div class="d">${desc}</div>` : ''}</div>${right}</div>`;
  const tog = (key) => `<button class="toggle${s[key] ? ' on' : ''}" data-tog="${key}"></button>`;

  if (settingsSection === 'general') {
    c.innerHTML = `<h2>${t('general')}</h2><div class="s-card">
      ${row(t('theme'), `<div class="seg" id="themeSeg">
        <button data-th="system" class="${s.theme === 'system' ? 'active' : ''}">${t('system')}</button>
        <button data-th="light" class="${s.theme === 'light' ? 'active' : ''}">${t('light')}</button>
        <button data-th="dark" class="${s.theme === 'dark' ? 'active' : ''}">${t('dark')}</button></div>`)}
      ${row(t('language'), `<select class="select" id="langSel">
        ${[['en', 'English'], ['fr', 'Français'], ['ar', 'العربية'], ['es', 'Español'], ['de', 'Deutsch'], ['ja', '日本語'], ['zh', '中文']].map(([v, l]) => `<option value="${v}"${s.language === v ? ' selected' : ''}>${l}</option>`).join('')}</select>`)}
      ${row(t('voice'), `<select class="select" id="voiceSel"><option value="">Default</option></select>`)}
    </div>`;
    c.querySelectorAll('#themeSeg button').forEach(b => b.onclick = () => saveSetting({ theme: b.dataset.th }, true));
    $('langSel').onchange = (e) => saveSetting({ language: e.target.value }, true);
    const vs = $('voiceSel');
    const fillVoices = () => {
      if (!('speechSynthesis' in window)) return;
      const voices = speechSynthesis.getVoices();
      vs.innerHTML = '<option value="">Default</option>' + voices.map(v => `<option${v.name === s.voice ? ' selected' : ''}>${esc(v.name)}</option>`).join('');
    };
    fillVoices();
    if ('speechSynthesis' in window) speechSynthesis.onvoiceschanged = fillVoices;
    vs.onchange = () => saveSetting({ voice: vs.value });
  } else if (settingsSection === 'usage') {
    c.innerHTML = `<h2>${t('usage')}</h2><div class="usage-grid" id="usageGrid"><div class="spinner"></div></div>`;
    api('/api/usage').then(({ usage, chats, creations }) => {
      $('usageGrid').innerHTML = [
        [usage.messages || 0, t('messages')], [usage.images || 0, t('images')],
        [(usage.tokens || 0).toLocaleString(), t('tokens')], [chats, t('chats')], [creations, t('myCreation')]
      ].map(([v, k]) => `<div class="usage-card"><div class="v">${v}</div><div class="k">${k}</div></div>`).join('');
    });
  } else if (settingsSection === 'ui') {
    c.innerHTML = `<h2>${t('ui')}</h2><div class="sub">${t('chat')}</div><div class="s-card">
      ${row(t('autoTitle'), tog('autoTitle'))}
      ${row(t('autoCopy'), tog('autoCopy'))}
      ${row(t('pasteAsFile'), tog('pasteAsFile'))}
    </div>`;
  } else if (settingsSection === 'chats') {
    c.innerHTML = `<h2>${t('chats')}</h2><div class="s-card">
      ${row(t('exportChats'), `<button class="btn" id="exportAll">${t('exportChats')}</button>`)}
      ${row(t('deleteChats'), `<button class="btn danger" id="deleteAll">${t('deleteChats')}</button>`)}
    </div>`;
    $('exportAll').onclick = () => { location.href = '/api/chats/export'; };
    $('deleteAll').onclick = () => confirmModal(t('deleteAllChatsQ'), async () => {
      await api('/api/chats', { method: 'DELETE' });
      showHome(); refreshChats(); toast(t('saved'));
    });
  } else if (settingsSection === 'personalization') {
    c.innerHTML = `<h2>${t('personalization')}</h2><div class="s-card">
      ${row(t('memory'), `<button class="btn" id="memManage">${t('manage')}</button>`, 'This setting applies to Chat only.')}
      ${row(t('savedMemories'), tog('memoryEnabled'), t('savedMemoriesDesc'))}
      ${row(t('convHistory'), tog('historyEnabled'), t('convHistoryDesc'))}
      ${row(t('customize'), `<button class="btn" id="customizeBtn">${t('settings')}</button>`)}
      ${row(t('cookies'), `<button class="btn" id="cookiesBtn">${t('manage')}</button>`)}
      ${row(t('advanced'), tog('advanced'))}
      ${row(t('webExtraction'), tog('webExtraction'), t('webExtractionDesc'))}
    </div>`;
    $('memManage').onclick = memoriesModal;
    $('customizeBtn').onclick = customizeModal;
    $('cookiesBtn').onclick = () => modal(t('cookies'), `<p style="color:var(--text-2);line-height:1.6">Astro uses a single essential cookie (<code>astro_session</code>) to keep you signed in. No tracking or advertising cookies are used.</p>`, null, [{ label: 'Clear session cookie', primary: true, onClick: async () => { await api('/api/auth/logout', { method: 'POST' }); location.href = '/login.html'; } }]);
  } else if (settingsSection === 'account') {
    const u = APP.me;
    c.innerHTML = `<h2>${t('account')}</h2>
      <div class="s-card" style="margin-bottom:18px">
        <div class="s-row"><div class="account-head">
          <div class="avatar">${u.picture ? `<img src="${esc(u.picture)}">` : esc(u.name[0].toUpperCase())}</div>
          <div><div style="font-weight:700;font-size:15.5px">${esc(u.name)}</div><div class="e">${esc(u.email)}</div></div>
        </div><button class="btn" id="editAccount">${t('editAccount')}</button></div>
      </div>
      <div class="s-card">
        ${row(t('passwordMgmt'), `<button class="btn" id="resetPw">${t('resetPassword')}</button>`)}
        ${row(t('accountMgmt'), `<button class="btn danger" id="delAccount">${t('deleteAccount')}</button>`)}
      </div>`;
    $('editAccount').onclick = editAccountModal;
    $('resetPw').onclick = passwordModal;
    $('delAccount').onclick = () => confirmModal(t('deleteAccountQ'), async () => {
      await api('/api/me', { method: 'DELETE' });
      location.href = '/signup.html';
    });
  } else if (settingsSection === 'about') {
    c.innerHTML = `<h2>${t('about')}</h2><div class="s-card">
      <div class="s-row" style="flex-direction:column;align-items:center;gap:12px;padding:30px">
        <img src="/assets/logo.svg" class="logo-dark-invert" style="width:52px;height:52px" alt="">
        <div style="font-weight:700;font-size:20px">Astro</div>
        <div style="color:var(--text-2);text-align:center;max-width:460px;line-height:1.6">${t('aboutText')}</div>
      </div>
      ${row(t('version'), '<span style="color:var(--text-2)">1.0.0</span>')}
    </div>`;
    const img = c.querySelector('.logo-dark-invert');
    if (document.documentElement.dataset.theme === 'dark') img.style.filter = 'invert(1)';
  }
  c.querySelectorAll('[data-tog]').forEach(b => b.onclick = () => saveSetting({ [b.dataset.tog]: !s[b.dataset.tog] }, true));
}
async function saveSetting(patch, rerender) {
  const { settings } = await api('/api/settings', { method: 'PUT', body: patch });
  APP.me.settings = settings;
  applyTheme(); applyI18n(); syncChips();
  if (rerender) renderSettings();
}
function editAccountModal() {
  const u = APP.me;
  modal(t('editAccount'), `
    <div class="field"><label>${t('name')}</label><input type="text" id="eaName" value="${esc(u.name)}"></div>
    <div class="field"><label>${t('profilePicture')}</label>
      <div style="display:flex;align-items:center;gap:14px">
        <div class="avatar" style="width:52px;height:52px;font-size:22px" id="eaPreview">${u.picture ? `<img src="${esc(u.picture)}">` : esc(u.name[0].toUpperCase())}</div>
        <button class="btn" id="eaUpload">${t('upload')}</button>
        <button class="btn" id="eaRemove">${t('remove')}</button>
      </div>
      <input type="file" id="eaFile" accept="image/*" hidden>
      <div class="hint">PNG, JPEG, WebP or GIF · max 5 MB</div>
    </div>`, async () => {
    const body = { name: $('eaName').value };
    if (eaPicture !== undefined) body.picture = eaPicture;
    const { user } = await api('/api/me', { method: 'PATCH', body });
    APP.me = { ...APP.me, ...user };
    renderUser(); renderSettings(); toast(t('saved'));
  });
  let eaPicture;
  $('eaUpload').onclick = () => $('eaFile').click();
  $('eaFile').onchange = () => {
    const f = $('eaFile').files[0];
    if (!f) return;
    if (f.size > 5 * 1024 * 1024) { toast('Max 5 MB', 'error'); return; }
    const fr = new FileReader();
    fr.onload = () => { eaPicture = fr.result; $('eaPreview').innerHTML = `<img src="${fr.result}">`; };
    fr.readAsDataURL(f);
  };
  $('eaRemove').onclick = () => { eaPicture = null; $('eaPreview').innerHTML = esc(APP.me.name[0].toUpperCase()); };
}
function passwordModal() {
  const hasPw = APP.me.hasPassword;
  modal(t('resetPassword'), `
    ${hasPw ? `<div class="field"><label>${t('currentPassword')}</label><input type="password" id="pwCur"></div>` : ''}
    <div class="field"><label>${t('newPassword')}</label><input type="password" id="pwNew" minlength="8"><div class="hint">At least 8 characters</div></div>`,
    async () => {
      await api('/api/me/password', { method: 'POST', body: { currentPassword: hasPw ? $('pwCur').value : '', newPassword: $('pwNew').value } });
      APP.me.hasPassword = true;
      toast(t('saved'));
    });
}
async function memoriesModal() {
  const { memories } = await api('/api/memories');
  const list = memories.length
    ? memories.map((m, i) => `<div class="s-row" style="padding:11px 4px"><div class="lbl">${esc(m.text)}</div><button class="icon-btn" data-mem="${i}"><svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:15px;height:15px"><path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/></svg></button></div>`).join('')
    : `<p style="color:var(--text-3)">${t('memoriesEmpty')}</p>`;
  const back = modal(t('memory'), `<div>${list}</div>`, null, [{ label: 'Delete all', onClick: async () => { await api('/api/memories', { method: 'DELETE' }); toast(t('saved')); } }]);
  back.querySelectorAll('[data-mem]').forEach(b => b.onclick = async () => {
    await api('/api/memories/' + b.dataset.mem, { method: 'DELETE' });
    b.closest('.s-row').remove();
  });
}
function customizeModal() {
  const s = APP.me.settings;
  modal(t('customize'), `
    <div class="field"><label>${t('nickname')}</label><input type="text" id="czNick" value="${esc(s.nickname)}"></div>
    <div class="field"><label>${t('occupation')}</label><input type="text" id="czOcc" value="${esc(s.occupation)}"></div>
    <div class="field"><label>${t('aboutYou')}</label><textarea id="czAbout">${esc(s.aboutYou)}</textarea></div>
    <div class="field"><label>${t('traits')}</label><textarea id="czTraits">${esc(s.traits)}</textarea></div>
    <div class="field"><label>${t('extraInstructions')}</label><textarea id="czInstr">${esc(s.customInstructions)}</textarea></div>`,
    async () => {
      await saveSetting({ nickname: $('czNick').value, occupation: $('czOcc').value, aboutYou: $('czAbout').value, traits: $('czTraits').value, customInstructions: $('czInstr').value });
      toast(t('saved'));
    });
}

/* ── Search ── */
let searchTimer = 0;
function openSearch() {
  $('searchOverlay').classList.add('open');
  $('searchInput').value = '';
  $('searchResults').innerHTML = '';
  setTimeout(() => $('searchInput').focus(), 50);
}
$('searchInput').addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(async () => {
    const q = $('searchInput').value.trim();
    const { chats } = await api('/api/chats' + (q ? '?q=' + encodeURIComponent(q) : ''));
    const box = $('searchResults');
    box.innerHTML = '';
    chats.slice(0, 30).forEach(c => {
      const el = chatItemEl(c);
      el.onclick = () => { $('searchOverlay').classList.remove('open'); openChat(c.id); };
      box.appendChild(el);
    });
  }, 250);
});

/* ── UI bindings ── */
function bindUI() {
  $('newChatBtn').onclick = () => { APP.currentProject = null; APP.toggles.webdev = false; syncChips(); showHome(); };
  $('creationsBtn').onclick = () => setView('creations');
  $('coderBtn').onclick = () => setView('coder');
  $('collapseBtn').onclick = () => { $('sidebar').classList.add('collapsed'); $('expandBtn').style.display = ''; };
  $('expandBtn').onclick = () => { $('sidebar').classList.remove('collapsed'); $('expandBtn').style.display = 'none'; };
  $('searchBtn').onclick = openSearch;
  $('searchClose').onclick = () => $('searchOverlay').classList.remove('open');
  $('searchOverlay').onclick = (e) => { if (e.target === $('searchOverlay')) $('searchOverlay').classList.remove('open'); };
  $('modeChat').onclick = () => { APP.mode = 'chat'; syncMode(); };
  $('modeAgent').onclick = () => { APP.mode = 'agent'; syncMode(); };
  $('newProjectBtn').onclick = () => projectModal();
  $('projectNewChat').onclick = () => { showHome(); };
  $('projectEdit').onclick = () => projectModal(APP.projects.find(p => p.id === APP.currentProject));
  $('projectDelete').onclick = () => confirmModal(t('deleteProject') + '?', async () => {
    await api('/api/projects/' + APP.currentProject, { method: 'DELETE' });
    const { projects } = await api('/api/projects');
    APP.projects = projects; APP.currentProject = null;
    renderProjectList(); showHome(); refreshChats();
  });
  $('userBtn').onclick = (e) => {
    showMenu(e.currentTarget, [
      { label: t('settings'), onClick: () => openSettings() },
      '-',
      { label: t('signOut'), onClick: async () => { await api('/api/auth/logout', { method: 'POST' }); location.href = '/login.html'; } }
    ], { up: true });
  };
  $('settingsBack').onclick = () => $('settingsView').classList.remove('open');
  $('creationTabs').querySelectorAll('button').forEach(b => b.onclick = () => {
    $('creationTabs').querySelectorAll('button').forEach(x => x.classList.remove('active'));
    b.classList.add('active');
    APP.creationFilter = b.dataset.t;
    loadCreations();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeMenu();
      $('viewer').classList.remove('open');
      $('searchOverlay').classList.remove('open');
      const mb = document.querySelector('.modal-back'); if (mb) mb.remove();
    }
    if ((e.ctrlKey || e.metaKey) && e.key === 'k') { e.preventDefault(); openSearch(); }
  });
  if (innerWidth < 860) { $('sidebar').classList.add('collapsed'); $('expandBtn').style.display = ''; }
}

init().catch(e => { console.error(e); if (e.message !== 'unauthorized') toast(e.message, 'error'); });