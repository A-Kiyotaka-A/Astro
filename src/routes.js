const express = require('express');
const bcrypt = require('bcryptjs');
const fs = require('fs');
const path = require('path');
const { db, uid, getUser, publicUser, saveSettings, bumpUsage, DATA_DIR } = require('./db');
const { requireAuth } = require('./auth');
const gemini = require('./gemini');
const { generateImage } = require('./imagegen');

const router = express.Router();
router.use(requireAuth);

/* ── Models (unified catalog, Astro display names) ── */
router.get('/models', async (req, res) => {
  res.json({ models: await gemini.listModels() });
});

/* ── Profile ── */
router.get('/me', (req, res) => res.json({ user: publicUser(req.user) }));

router.patch('/me', (req, res) => {
  const { name, picture } = req.body || {};
  if (name !== undefined) {
    if (!String(name).trim()) return res.status(400).json({ error: 'Name cannot be empty' });
    db.prepare('UPDATE users SET name = ? WHERE id = ?').run(String(name).trim().slice(0, 80), req.user.id);
  }
  if (picture !== undefined) {
    if (picture === null || picture === '') {
      db.prepare('UPDATE users SET picture = NULL WHERE id = ?').run(req.user.id);
    } else {
      const m = /^data:(image\/(png|jpeg|webp|gif));base64,(.+)$/.exec(picture);
      if (!m) return res.status(400).json({ error: 'Invalid image' });
      const buf = Buffer.from(m[3], 'base64');
      if (buf.length > 5 * 1024 * 1024) return res.status(400).json({ error: 'Image too large (max 5 MB)' });
      const file = 'u_' + req.user.id + '.img';
      fs.writeFileSync(path.join(DATA_DIR, 'avatars', file), buf);
      db.prepare('UPDATE users SET picture = ? WHERE id = ?').run('/avatars/' + file + '?v=' + Date.now(), req.user.id);
    }
  }
  res.json({ user: publicUser(getUser(req.user.id)) });
});

router.post('/me/password', (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (!newPassword || newPassword.length < 8) return res.status(400).json({ error: 'New password must be at least 8 characters' });
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  if (u.password_hash && !bcrypt.compareSync(currentPassword || '', u.password_hash)) {
    return res.status(401).json({ error: 'Current password is incorrect' });
  }
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(bcrypt.hashSync(newPassword, 10), req.user.id);
  res.json({ ok: true });
});

router.delete('/me', (req, res) => {
  db.prepare('DELETE FROM users WHERE id = ?').run(req.user.id);
  res.clearCookie('astro_session');
  res.json({ ok: true });
});

/* ── Settings ── */
router.put('/settings', (req, res) => {
  res.json({ settings: saveSettings(req.user.id, req.body || {}) });
});

/* ── Memories ── */
router.get('/memories', (req, res) => res.json({ memories: getUser(req.user.id).memories }));
router.delete('/memories/:idx', (req, res) => {
  const u = getUser(req.user.id);
  const i = Number(req.params.idx);
  if (i >= 0 && i < u.memories.length) {
    u.memories.splice(i, 1);
    db.prepare('UPDATE users SET memories = ? WHERE id = ?').run(JSON.stringify(u.memories), req.user.id);
  }
  res.json({ memories: u.memories });
});
router.delete('/memories', (req, res) => {
  db.prepare('UPDATE users SET memories = ? WHERE id = ?').run('[]', req.user.id);
  res.json({ memories: [] });
});

/* ── Usage ── */
router.get('/usage', (req, res) => {
  const u = getUser(req.user.id);
  const chats = db.prepare('SELECT COUNT(*) n FROM chats WHERE user_id = ?').get(req.user.id).n;
  const creations = db.prepare('SELECT COUNT(*) n FROM creations WHERE user_id = ?').get(req.user.id).n;
  res.json({ usage: u.usage, chats, creations });
});

/* ── Projects ── */
router.get('/projects', (req, res) => {
  const projects = db.prepare('SELECT * FROM projects WHERE user_id = ? ORDER BY created_at DESC').all(req.user.id);
  projects.forEach(p => { p.chatCount = db.prepare('SELECT COUNT(*) n FROM chats WHERE project_id = ?').get(p.id).n; });
  res.json({ projects });
});
router.post('/projects', (req, res) => {
  const { name, instructions } = req.body || {};
  if (!name || !String(name).trim()) return res.status(400).json({ error: 'Project name required' });
  const id = uid();
  db.prepare('INSERT INTO projects (id,user_id,name,instructions,created_at) VALUES (?,?,?,?,?)')
    .run(id, req.user.id, String(name).trim().slice(0, 80), String(instructions || '').slice(0, 4000), Date.now());
  res.json({ project: db.prepare('SELECT * FROM projects WHERE id = ?').get(id) });
});
router.patch('/projects/:id', (req, res) => {
  const p = db.prepare('SELECT * FROM projects WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id);
  if (!p) return res.status(404).json({ error: 'Not found' });
  db.prepare('UPDATE projects SET name = ?, instructions = ? WHERE id = ?')
    .run(String(req.body.name || p.name).slice(0, 80), String(req.body.instructions ?? p.instructions).slice(0, 4000), p.id);
  res.json({ project: db.prepare('SELECT * FROM projects WHERE id = ?').get(p.id) });
});
router.delete('/projects/:id', (req, res) => {
  db.prepare('DELETE FROM projects WHERE id = ? AND user_id = ?').run(req.params.id, req.user.id);
  res.json({ ok: true });
});

/* ── Chats ── */
router.get('/chats', (req, res) => {
  const q = req.query.q;
  let rows;
  if (q) {
    rows = db.prepare(`SELECT c.* FROM chats c WHERE c.user_id = ? AND (c.title LIKE ? OR EXISTS
      (SELECT 1 FROM messages m WHERE m.chat_id = c.id AND m.content LIKE ?)) ORDER BY c.updated_at DESC LIMIT 100`)
      .all(req.user.id, '%' + q + '%', '%' + q + '%');
  } else if (req.query.project) {
    rows = db.prepare('SELECT * FROM chats WHERE user_id = ? AND project_id = ? ORDER BY updated_at DESC').all(req.user.id, req.query.project);
  } else {
    rows = db.prepare('SELECT * FROM chats WHERE user_id = ? ORDER BY updated_at DESC LIMIT 200').all(req.user.id);
  }
  res.json({ chats: rows });
});

router.get('/chats/export', (req, res) => {
  const chats = db.prepare('SELECT * FROM chats WHERE user_id = ? ORDER BY created_at').all(req.user.id);
  const out = chats.map(c => ({
    ...c,
    messages: db.prepare('SELECT role,content,thinking,images,sources,created_at FROM messages WHERE chat_id = ? ORDER BY created_at').all(c.id)
  }));
  res.setHeader('Content-Disposition', 'attachment; filename="astro-chats.json"');
  res.json(out);
});

router.get('/chats/:id', (req, res) => {
  const c = db.prepare('SELECT * FROM chats WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id);
  if (!c) return res.status(404).json({ error: 'Not found' });
  const messages = db.prepare('SELECT * FROM messages WHERE chat_id = ? ORDER BY created_at').all(c.id);
  messages.forEach(m => {
    m.images = JSON.parse(m.images); m.sources = JSON.parse(m.sources); m.attachments = JSON.parse(m.attachments);
  });
  res.json({ chat: c, messages });
});

router.patch('/chats/:id', (req, res) => {
  const c = db.prepare('SELECT * FROM chats WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id);
  if (!c) return res.status(404).json({ error: 'Not found' });
  if (req.body.title !== undefined) db.prepare('UPDATE chats SET title = ? WHERE id = ?').run(String(req.body.title).slice(0, 120), c.id);
  if (req.body.project_id !== undefined) db.prepare('UPDATE chats SET project_id = ? WHERE id = ?').run(req.body.project_id || null, c.id);
  res.json({ chat: db.prepare('SELECT * FROM chats WHERE id = ?').get(c.id) });
});

router.delete('/chats/:id', (req, res) => {
  db.prepare('DELETE FROM chats WHERE id = ? AND user_id = ?').run(req.params.id, req.user.id);
  res.json({ ok: true });
});

router.delete('/chats', (req, res) => {
  db.prepare('DELETE FROM chats WHERE user_id = ?').run(req.user.id);
  res.json({ ok: true });
});

/* ── Creations ── */
router.get('/creations', (req, res) => {
  const t = req.query.type;
  const rows = t && t !== 'all'
    ? db.prepare('SELECT * FROM creations WHERE user_id = ? AND type = ? ORDER BY created_at DESC').all(req.user.id, t)
    : db.prepare('SELECT * FROM creations WHERE user_id = ? ORDER BY created_at DESC').all(req.user.id);
  res.json({ creations: rows });
});
router.post('/creations', (req, res) => {
  const { type, title, content, chatId } = req.body || {};
  if (!['document', 'webdev'].includes(type)) return res.status(400).json({ error: 'Invalid type' });
  const id = uid();
  db.prepare('INSERT INTO creations (id,user_id,chat_id,type,title,content,created_at) VALUES (?,?,?,?,?,?,?)')
    .run(id, req.user.id, chatId || null, type, String(title || 'Untitled').slice(0, 120), String(content || ''), Date.now());
  res.json({ creation: db.prepare('SELECT * FROM creations WHERE id = ?').get(id) });
});
router.delete('/creations/:id', (req, res) => {
  const c = db.prepare('SELECT * FROM creations WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id);
  if (c && c.url && c.url.startsWith('/media/')) {
    try { fs.unlinkSync(path.join(DATA_DIR, c.url.replace('/media/', 'media' + path.sep))); } catch (e) {}
  }
  db.prepare('DELETE FROM creations WHERE id = ? AND user_id = ?').run(req.params.id, req.user.id);
  res.json({ ok: true });
});

/* ── Chat streaming (SSE) ── */
function buildSystemPrompt(user, chat, opts, extraContext) {
  const s = user.settings;
  let sys = `You are Astro, a helpful, knowledgeable AI assistant on the Astro platform. Today's date is ${new Date().toISOString().slice(0, 10)}. `;
  sys += 'Answer in the language the user writes in. Use Markdown formatting (headings, lists, tables, code blocks) when helpful. ';
  if (opts.mode === 'agent') {
    sys += 'You are running in Agent mode: break the task into steps, work autonomously, verify intermediate results, and deliver a complete final result. Explain briefly what you are doing as you go. ';
  }
  if (opts.webdev) {
    sys += 'The user requested a web page/app. Respond with ONE complete, self-contained, production-quality HTML document inside a single ```html code block (inline CSS and JS, no external build steps, responsive, polished design). Add a one-sentence intro before the code block and nothing after it. ';
  }
  if (s.nickname) sys += `The user likes to be called ${s.nickname}. `;
  if (s.occupation) sys += `The user's occupation: ${s.occupation}. `;
  if (s.aboutYou) sys += `About the user: ${s.aboutYou}. `;
  if (s.traits) sys += `Desired assistant traits: ${s.traits}. `;
  if (s.customInstructions) sys += `User instructions: ${s.customInstructions}. `;
  if (s.memoryEnabled && s.historyEnabled && user.memories.length) {
    sys += 'Saved memories about the user (reference when relevant): ' + user.memories.map(m => '- ' + m.text).join(' ') + ' ';
  }
  if (s.memoryEnabled) {
    sys += 'If the user shares a durable personal fact or preference worth remembering across conversations, end your reply with a line [[MEMORY: short fact]] (it will be stored silently). Only for genuinely durable facts. ';
  }
  if (chat && chat.project_id) {
    const p = db.prepare('SELECT * FROM projects WHERE id = ?').get(chat.project_id);
    if (p) sys += `This chat belongs to project "${p.name}". Project instructions: ${p.instructions || 'none'}. `;
  }
  if (extraContext) sys += '\n\n' + extraContext;
  return sys;
}

function thinkingConfigFor(model, enabled) {
  if (!enabled) {
    if (/2\.5-flash/.test(model)) return { thinkingBudget: 0 };
    if (/3/.test(model)) return { thinkingLevel: 'low' };
    return undefined;
  }
  if (/3/.test(model)) return { thinkingLevel: 'high', includeThoughts: true };
  if (/2\.5-pro/.test(model)) return { thinkingBudget: -1, includeThoughts: true };
  if (/2\.5-flash/.test(model)) return { thinkingBudget: -1, includeThoughts: true };
  return { includeThoughts: true };
}

router.post('/chat', async (req, res) => {
  const user = req.user;
  const { chatId, message, attachments = [], mode = 'chat', model: reqModel, thinking = false, search = false, imageGen = false, webdev = false, aspect = '1:1', regenerate = false } = req.body || {};
  if (!message && !attachments.length && !regenerate) return res.status(400).json({ error: 'Empty message' });

  const models = await gemini.listModels();
  const model = (reqModel && models.some(m => m.id === reqModel)) ? reqModel : models[0].id;

  let chat = chatId && db.prepare('SELECT * FROM chats WHERE id = ? AND user_id = ?').get(chatId, user.id);
  let isNew = false;
  if (!chat) {
    const id = uid();
    db.prepare('INSERT INTO chats (id,user_id,title,mode,project_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?)')
      .run(id, user.id, 'New chat', mode, req.body.projectId || null, Date.now(), Date.now());
    chat = db.prepare('SELECT * FROM chats WHERE id = ?').get(id);
    isNew = true;
    bumpUsage(user.id, 'chats');
  }

  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  const send = (type, data) => res.write(`data: ${JSON.stringify({ type, ...data })}\n\n`);
  const ac = new AbortController();
  req.on('close', () => ac.abort());

  try {
    let userMsgId = null;
    if (regenerate) {
      const last = db.prepare("SELECT * FROM messages WHERE chat_id = ? AND role = 'assistant' ORDER BY created_at DESC LIMIT 1").get(chat.id);
      if (last) db.prepare('DELETE FROM messages WHERE id = ?').run(last.id);
    } else {
      userMsgId = uid();
      const attMeta = attachments.map(a => ({ name: a.name, mime: a.mime, size: a.size }));
      db.prepare('INSERT INTO messages (id,chat_id,role,content,attachments,created_at) VALUES (?,?,?,?,?,?)')
        .run(userMsgId, chat.id, 'user', message || '', JSON.stringify(attMeta), Date.now());
    }
    send('meta', { chatId: chat.id, userMessageId: userMsgId, isNew });

    /* Image generation branch: free Flux → Stable Horde chain + watermark */
    if (imageGen) {
      send('status', { text: 'Preparing image generation…' });
      const img = await generateImage(message, aspect, user.id, chat.id, t => send('status', { text: t }), ac.signal);
      const content = `Here is your generated image for: "${message}"`;
      const mid = uid();
      db.prepare('INSERT INTO messages (id,chat_id,role,content,images,model,created_at) VALUES (?,?,?,?,?,?,?)')
        .run(mid, chat.id, 'assistant', content, JSON.stringify([{ url: img.url, id: img.id }]), 'Astro Image (Flux)', Date.now());
      bumpUsage(user.id, 'images'); bumpUsage(user.id, 'messages');
      db.prepare('UPDATE chats SET updated_at = ? WHERE id = ?').run(Date.now(), chat.id);
      send('image', { url: img.url, id: img.id });
      send('text', { text: content });
      let title = null;
      if (isNew && user.settings.autoTitle) title = message.slice(0, 60);
      if (title) db.prepare('UPDATE chats SET title = ? WHERE id = ?').run(title, chat.id);
      send('done', { messageId: mid, title, engine: img.engine });
      return res.end();
    }

    /* Build history */
    const history = db.prepare('SELECT * FROM messages WHERE chat_id = ? ORDER BY created_at').all(chat.id);
    const contents = [];
    for (const m of history) {
      const parts = [];
      if (m.role === 'user') {
        let text = m.content;
        if (m.id === userMsgId && attachments.length) {
          for (const a of attachments) {
            if (!a.data) continue;
            if (/^image\//.test(a.mime) || a.mime === 'application/pdf') {
              parts.push({ inlineData: { mimeType: a.mime, data: a.data } });
            } else if (/^text\/|json|javascript|xml|csv|markdown/.test(a.mime) || /\.(txt|md|csv|json|js|ts|py|html|css|xml|yml|yaml|log|java|c|cpp|rs|go|rb|php|sh)$/i.test(a.name || '')) {
              const txt = Buffer.from(a.data, 'base64').toString('utf8').slice(0, 100000);
              text += `\n\n[Attached file: ${a.name}]\n${txt}`;
            } else {
              text += `\n\n[Attached file: ${a.name} (${a.mime}) — binary content not readable]`;
            }
          }
        }
        if (text) parts.push({ text });
        if (!parts.length) parts.push({ text: '(attachment)' });
        contents.push({ role: 'user', parts });
      } else {
        const imgs = JSON.parse(m.images || '[]');
        const parts2 = [];
        if (m.content) parts2.push({ text: m.content });
        if (imgs.length) parts2.push({ text: '[Generated image shared with the user]' });
        if (parts2.length) contents.push({ role: 'model', parts: parts2 });
      }
    }

    /* Web extraction: pull text from URLs in the newest message */
    let extraContext = '';
    if (user.settings.webExtraction && user.settings.advanced && message) {
      const urls = (message.match(/https?:\/\/[^\s<>"')\]]+/g) || []).slice(0, 2);
      for (const u of urls) {
        send('status', { text: 'Reading ' + new URL(u).hostname + '…' });
        const text = await gemini.extractUrl(u);
        if (text) extraContext += `Content extracted from ${u}:\n${text}\n\n`;
      }
    }

    const body = {
      systemInstruction: { parts: [{ text: buildSystemPrompt(user, chat, { mode, webdev }, extraContext) }] },
      contents
    };
    const tc = thinkingConfigFor(model, thinking || mode === 'agent');
    if (tc) body.generationConfig = { thinkingConfig: tc };
    if (search || mode === 'agent') body.tools = [{ google_search: {} }];

    let result;
    try {
      result = await gemini.chatStream(model, body, {
        signal: ac.signal,
        onText: t => send('text', { text: t }),
        onThought: t => send('thought', { text: t })
      });
    } catch (e) {
      /* Grounded search failed → free keyless search fallback, retry once */
      if (body.tools && (e.code === 400 || e.code === 403 || e.code === 429)) {
        send('status', { text: 'Using free web search…' });
        const hits = await gemini.freeSearch(message, user.settings.language);
        if (hits.length) {
          extraContext += 'Web search results (use these and cite them):\n' +
            hits.map(h => `Source: ${h.title} (${h.uri})\n${h.text}`).join('\n\n');
          send('sources', { items: hits.map(h => ({ title: h.title, uri: h.uri })) });
        }
        delete body.tools;
        body.systemInstruction.parts[0].text = buildSystemPrompt(user, chat, { mode, webdev }, extraContext);
        result = await gemini.chatStream(model, body, {
          signal: ac.signal,
          onText: t => send('text', { text: t }),
          onThought: t => send('thought', { text: t })
        });
      } else { throw e; }
    }

    if (result.block) throw new Error('The request was blocked by safety filters (' + result.block + '). Try rephrasing.');
    let text = result.text || '';
    if (!text && result.finish && result.finish !== 'STOP') throw new Error('Generation stopped: ' + result.finish);

    /* Silent memory extraction */
    const memRe = /\[\[MEMORY:\s*([^\]]+)\]\]/g;
    let mm; const u2 = getUser(user.id);
    while ((mm = memRe.exec(text))) {
      if (u2.settings.memoryEnabled) {
        u2.memories.push({ text: mm[1].trim().slice(0, 300), at: Date.now() });
        send('memory', { text: mm[1].trim() });
      }
    }
    text = text.replace(memRe, '').trim();
    if (u2.memories.length > 100) u2.memories = u2.memories.slice(-100);
    db.prepare('UPDATE users SET memories = ? WHERE id = ?').run(JSON.stringify(u2.memories), user.id);

    /* Grounding sources */
    let sources = [];
    if (result.grounding && result.grounding.groundingChunks) {
      sources = result.grounding.groundingChunks.filter(c => c.web).map(c => ({ title: c.web.title || c.web.uri, uri: c.web.uri }));
      if (sources.length) send('sources', { items: sources });
    }

    /* Web dev artifact */
    let artifact = null;
    if (webdev) {
      const m = /```html\s*([\s\S]*?)```/i.exec(text);
      if (m) {
        artifact = m[1].trim();
        const cid = uid();
        db.prepare('INSERT INTO creations (id,user_id,chat_id,type,title,content,created_at) VALUES (?,?,?,?,?,?,?)')
          .run(cid, user.id, chat.id, 'webdev', (message || 'Web app').slice(0, 120), artifact, Date.now());
        send('artifact', { html: artifact, creationId: cid });
      }
    }

    const mid = uid();
    db.prepare('INSERT INTO messages (id,chat_id,role,content,thinking,sources,artifact,model,created_at) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(mid, chat.id, 'assistant', text, result.thought || '', JSON.stringify(sources), artifact, gemini.displayName(model), Date.now());
    bumpUsage(user.id, 'messages');
    if (result.usage && result.usage.totalTokenCount) bumpUsage(user.id, 'tokens', result.usage.totalTokenCount);
    db.prepare('UPDATE chats SET updated_at = ?, mode = ? WHERE id = ?').run(Date.now(), mode, chat.id);

    /* Auto title */
    let title = null;
    if (isNew && user.settings.autoTitle) {
      try {
        const t = await gemini.generate('gemini-2.5-flash-lite', {
          contents: [{ role: 'user', parts: [{ text: `Write a concise title (max 6 words, no quotes, same language as the text) for a conversation that starts with:\n${(message || '').slice(0, 500)}\nAssistant: ${text.slice(0, 300)}` }] }]
        }, AbortSignal.timeout(15000));
        title = (t.text || '').trim().replace(/^["']|["']$/g, '').slice(0, 80) || null;
      } catch (e) { title = (message || 'New chat').slice(0, 60); }
      if (title) db.prepare('UPDATE chats SET title = ? WHERE id = ?').run(title, chat.id);
    }

    send('done', { messageId: mid, title, model: gemini.displayName(model) });
    res.end();
  } catch (e) {
    if (e.name !== 'AbortError') send('error', { message: e.message || 'Something went wrong' });
    res.end();
  }
});

module.exports = router;