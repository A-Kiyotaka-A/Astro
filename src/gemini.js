/* Unified AI API client — one server-side key shared by every user.
   The key lives only in .env on the server; it is never sent to browsers
   and is never associated with any user's Google account. */
const BASE = 'https://generativelanguage.googleapis.com/v1beta';
const KEY = () => process.env.GEMINI_API_KEY;

const EXCLUDE = /embedding|aqa|live|tts|transcribe|robotics|computer-use|native-audio|lyria|imagen|gemma|customtools|antigravity|decision|genie|omni|deep-research/i;
const IMAGE_RE = /image|nano-banana/i;
const PRIORITY = ['gemini-3-pro-preview', 'gemini-3-flash-preview', 'gemini-2.5-pro', 'gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-flash-latest', 'gemini-pro-latest'];

const FALLBACK = [
  { id: 'gemini-3-pro-preview', description: 'Most capable — advanced reasoning and coding' },
  { id: 'gemini-3-flash-preview', description: 'Fast and intelligent — great for everyday tasks' },
  { id: 'gemini-2.5-pro', description: 'Stable flagship for complex problems' },
  { id: 'gemini-2.5-flash', description: 'Balanced speed and quality' },
  { id: 'gemini-2.5-flash-lite', description: 'Lightest and fastest responses' }
];

/* Display naming: replace Gemini/Google with Astro, keep the rest of the model name. */
function displayName(id) {
  let s = id.replace(/^models\//, '').replace(/gemini/gi, 'Astro').replace(/google/gi, 'Astro');
  s = s.replace(/-preview$/i, ' Preview').replace(/-latest$/i, ' Latest').replace(/-lite/gi, '-Lite').replace(/-flash/gi, '-Flash').replace(/-pro/gi, '-Pro');
  s = s.replace(/^Astro-?/i, 'Astro ').replace(/-/g, ' ').replace(/\s+/g, ' ').trim();
  return s;
}

function headers() {
  return { 'Content-Type': 'application/json', 'x-goog-api-key': KEY() };
}

async function apiError(res) {
  let msg = 'HTTP ' + res.status;
  try { const j = await res.json(); if (j.error) msg = j.error.message || msg; } catch (e) {}
  const err = new Error(msg);
  err.code = res.status;
  return err;
}

let catalogCache = { at: 0, models: null };

async function listModels() {
  if (catalogCache.models && Date.now() - catalogCache.at < 10 * 60 * 1000) return catalogCache.models;
  try {
    const res = await fetch(BASE + '/models?pageSize=200', { headers: headers() });
    if (!res.ok) throw await apiError(res);
    const j = await res.json();
    const ids = (j.models || [])
      .filter(m => (m.supportedGenerationMethods || []).includes('generateContent'))
      .map(m => (m.name || '').replace('models/', ''))
      .filter(id => id && !EXCLUDE.test(id) && !IMAGE_RE.test(id));
    ids.sort((a, b) => {
      const ia = PRIORITY.indexOf(a), ib = PRIORITY.indexOf(b);
      if (ia !== -1 || ib !== -1) return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib);
      return a.localeCompare(b);
    });
    const models = ids.slice(0, 12).map(id => ({ id, name: displayName(id), description: descFor(id) }));
    if (models.length) { catalogCache = { at: Date.now(), models }; return models; }
    throw new Error('empty catalog');
  } catch (e) {
    return FALLBACK.map(m => ({ id: m.id, name: displayName(m.id), description: m.description }));
  }
}

function descFor(id) {
  if (/3.*pro|pro.*3/i.test(id)) return 'Most capable — advanced reasoning and coding';
  if (/3.*flash/i.test(id)) return 'Fast and intelligent — great for everyday tasks';
  if (/2\.5-pro/.test(id)) return 'Stable flagship for complex problems';
  if (/lite/.test(id)) return 'Lightest and fastest responses';
  if (/flash/.test(id)) return 'Balanced speed and quality';
  if (/pro/.test(id)) return 'Deep reasoning for complex tasks';
  return 'General purpose model';
}

/* Streaming chat. cb: {onText, onThought, onGrounding, signal} */
async function chatStream(model, body, cb) {
  const res = await fetch(BASE + '/models/' + encodeURIComponent(model) + ':streamGenerateContent?alt=sse', {
    method: 'POST', headers: headers(), body: JSON.stringify(body), signal: cb.signal
  });
  if (!res.ok) throw await apiError(res);
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '', full = '', thought = '', grounding = null, finish = null, block = null, usage = null;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (!payload || payload === '[DONE]') continue;
      let j;
      try { j = JSON.parse(payload); } catch (e) { continue; }
      if (j.usageMetadata) usage = j.usageMetadata;
      if (j.promptFeedback && j.promptFeedback.blockReason) block = j.promptFeedback.blockReason;
      const cand = j.candidates && j.candidates[0];
      if (!cand) continue;
      if (cand.finishReason) finish = cand.finishReason;
      if (cand.groundingMetadata) grounding = cand.groundingMetadata;
      const parts = (cand.content && cand.content.parts) || [];
      for (const p of parts) {
        if (p.thought) { thought += p.text || ''; cb.onThought && cb.onThought(p.text || ''); continue; }
        if (typeof p.text === 'string' && p.text) { full += p.text; cb.onText && cb.onText(p.text, full); }
      }
    }
  }
  return { text: full, thought, grounding, finish, block, usage };
}

async function generate(model, body, signal) {
  const res = await fetch(BASE + '/models/' + encodeURIComponent(model) + ':generateContent', {
    method: 'POST', headers: headers(), body: JSON.stringify(body), signal
  });
  if (!res.ok) throw await apiError(res);
  const j = await res.json();
  const cand = j.candidates && j.candidates[0];
  const parts = (cand && cand.content && cand.content.parts) || [];
  const text = parts.filter(p => typeof p.text === 'string' && !p.thought).map(p => p.text).join('');
  return { text, usage: j.usageMetadata };
}

/* Free keyless web search fallback: Wikipedia + DuckDuckGo Instant Answer. */
async function freeSearch(query, lang) {
  const results = [];
  const wl = ['ar', 'en', 'fr', 'es', 'de', 'ja', 'zh'].includes(lang) ? lang : 'en';
  try {
    const s = await (await fetch('https://' + wl + '.wikipedia.org/w/api.php?action=query&list=search&srsearch=' +
      encodeURIComponent(query) + '&srlimit=3&format=json&origin=*')).json();
    const hits = (s.query && s.query.search) || [];
    if (hits.length) {
      const titles = hits.map(h => h.title).join('|');
      const e = await (await fetch('https://' + wl + '.wikipedia.org/w/api.php?action=query&prop=extracts&exintro&explaintext&titles=' +
        encodeURIComponent(titles) + '&format=json&origin=*')).json();
      const pages = (e.query && e.query.pages) || {};
      Object.values(pages).forEach(p => {
        if (p.extract) results.push({ title: p.title, text: p.extract.slice(0, 1200), uri: 'https://' + wl + '.wikipedia.org/wiki/' + encodeURIComponent(p.title.replace(/ /g, '_')) });
      });
    }
  } catch (e) {}
  try {
    const d = await (await fetch('https://api.duckduckgo.com/?q=' + encodeURIComponent(query) + '&format=json&no_html=1&skip_disambig=1')).json();
    if (d.AbstractText) results.push({ title: d.Heading || query, text: d.AbstractText.slice(0, 1200), uri: d.AbstractURL || 'https://duckduckgo.com/?q=' + encodeURIComponent(query) });
    (d.RelatedTopics || []).slice(0, 3).forEach(t => {
      if (t.Text && t.FirstURL) results.push({ title: (t.Text.split(' - ')[0] || '').slice(0, 80), text: t.Text.slice(0, 500), uri: t.FirstURL });
    });
  } catch (e) {}
  return results;
}

/* Extract a page's readable text (web extraction feature). */
async function extractUrl(url) {
  try {
    const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; AstroBot/1.0)' }, signal: AbortSignal.timeout(15000) });
    const html = await res.text();
    const text = html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/\s+/g, ' ').trim();
    return text.slice(0, 12000);
  } catch (e) { return ''; }
}

module.exports = { listModels, displayName, chatStream, generate, freeSearch, extractUrl };