/* Free image generation chain (method from the MIT-licensed A3.6Pro project):
   Flux via Pollinations (keyless)  →  Stable Horde (anonymous fallback),
   then a flush bottom-right black badge watermark with the Astro logo + wordmark. */
const sharp = require('sharp');
const path = require('path');
const fs = require('fs');
const { db, uid, DATA_DIR } = require('./db');

const FLUX_DIMS = { '1:1': [1024, 1024], '16:9': [1280, 720], '9:16': [720, 1280], '4:3': [1024, 768], '3:4': [768, 1024] };
const HORDE_DIMS = { '1:1': [512, 512], '16:9': [768, 448], '9:16': [448, 768], '4:3': [640, 512], '3:4': [512, 640] };

async function pollinationsFlux(prompt, aspect, signal) {
  const dims = FLUX_DIMS[aspect] || FLUX_DIMS['1:1'];
  const seed = Math.floor(Math.random() * 1e9);
  const url = 'https://image.pollinations.ai/prompt/' + encodeURIComponent(prompt) +
    '?width=' + dims[0] + '&height=' + dims[1] + '&nologo=true&seed=' + seed + '&model=flux';
  const res = await fetch(url, { signal: signal || AbortSignal.timeout(90000) });
  if (!res.ok) throw new Error('Flux HTTP ' + res.status);
  const type = res.headers.get('content-type') || '';
  if (!/^image\//.test(type)) throw new Error('Flux returned non-image');
  return Buffer.from(await res.arrayBuffer());
}

async function stableHorde(prompt, aspect, signal, onStatus) {
  const dims = HORDE_DIMS[aspect] || HORDE_DIMS['1:1'];
  const H = { apikey: '0000000000', 'Client-Agent': 'Astro:1.0:server', 'Content-Type': 'application/json' };
  const res = await fetch('https://stablehorde.net/api/v2/generate/async', {
    method: 'POST', headers: H, signal,
    body: JSON.stringify({
      prompt,
      params: { width: dims[0], height: dims[1], steps: 16, sampler_name: 'k_euler', cfg_scale: 7, n: 1 },
      models: ['stable_diffusion'], nsfw: false
    })
  });
  if (!res.ok) throw new Error('Horde HTTP ' + res.status);
  const j = await res.json();
  if (!j.id) throw new Error('no job id');
  const deadline = Date.now() + 240000;
  while (Date.now() < deadline) {
    if (signal && signal.aborted) { const e = new Error('aborted'); e.name = 'AbortError'; throw e; }
    await new Promise(r => setTimeout(r, 5000));
    const c = await (await fetch('https://stablehorde.net/api/v2/generate/check/' + j.id, { headers: H, signal })).json();
    onStatus && onStatus(c);
    if (c.faulted) throw new Error('faulted');
    if (c.done) {
      const s = await (await fetch('https://stablehorde.net/api/v2/generate/status/' + j.id, { headers: H, signal })).json();
      const g = (s.generations || [])[0];
      if (!g || !g.img) throw new Error('no image');
      if (/^https?:/.test(g.img)) {
        const r = await fetch(g.img, { signal });
        return Buffer.from(await r.arrayBuffer());
      }
      return Buffer.from(g.img, 'base64');
    }
  }
  throw new Error('timeout');
}

/* Astro mark: an eight-point compass star with an orbital dot (carbon black on light,
   white when stamped on the watermark badge). */
function logoSvg(color, size) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 64 64">
  <path fill="${color}" d="M32 2 L38.5 20.5 L52 8 L43.5 24.5 L62 26 L44.5 32 L62 38 L43.5 39.5 L52 56 L38.5 43.5 L32 62 L25.5 43.5 L12 56 L20.5 39.5 L2 38 L19.5 32 L2 26 L20.5 24.5 L12 8 L25.5 20.5 Z"/>
  <circle cx="51" cy="13" r="4.5" fill="${color}"/>
</svg>`;
}

/* Flush bottom-right jet-black badge, rounded top-left corner, logo + wordmark. */
async function watermark(inputBuffer) {
  const img = sharp(inputBuffer);
  const meta = await img.metadata();
  const W = meta.width, H = meta.height;
  const fs_ = Math.max(14, Math.round(H * 0.032));
  const pad = Math.round(fs_ * 0.62);
  const lh = Math.round(fs_ * 1.35);
  const textW = Math.round(fs_ * 3.1);
  const bw = Math.ceil(pad * 2 + lh + pad * 0.6 + textW);
  const bh = Math.ceil(lh + pad * 1.15);
  const r = Math.round(bh * 0.32);
  const badge = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${bw}" height="${bh}" viewBox="0 0 ${bw} ${bh}">
  <path d="M ${r} 0 H ${bw} V ${bh} H 0 V ${r} Q 0 0 ${r} 0 Z" fill="#000000"/>
  <g transform="translate(${pad},${(bh - lh) / 2}) scale(${lh / 64})">
    <path fill="#ffffff" d="M32 2 L38.5 20.5 L52 8 L43.5 24.5 L62 26 L44.5 32 L62 38 L43.5 39.5 L52 56 L38.5 43.5 L32 62 L25.5 43.5 L12 56 L20.5 39.5 L2 38 L19.5 32 L2 26 L20.5 24.5 L12 8 L25.5 20.5 Z"/>
    <circle cx="51" cy="13" r="4.5" fill="#ffffff"/>
  </g>
  <text x="${pad + lh + pad * 0.6}" y="${bh / 2}" dominant-baseline="central"
    font-family="DejaVu Sans, Arial, Helvetica, sans-serif" font-weight="700"
    font-size="${fs_}" fill="#ffffff">Astro</text>
</svg>`);
  return sharp(inputBuffer)
    .composite([{ input: badge, left: W - bw, top: H - bh }])
    .png()
    .toBuffer();
}

async function generateImage(prompt, aspect, userId, chatId, onStatus, signal) {
  let buffer, engine;
  try {
    onStatus && onStatus('Generating with Flux…');
    buffer = await pollinationsFlux(prompt, aspect, signal);
    engine = 'flux';
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    onStatus && onStatus('Flux unavailable — switching to Stable Horde (queue)…');
    buffer = await stableHorde(prompt, aspect, signal, c => {
      onStatus && onStatus(`Stable Horde — queue ${c.queue_position ?? '?'}, wait ~${c.wait_time ?? '?'}s`);
    });
    engine = 'horde';
  }
  const stamped = await watermark(buffer);
  const id = uid();
  const file = path.join(DATA_DIR, 'media', id + '.png');
  fs.writeFileSync(file, stamped);
  db.prepare('INSERT INTO creations (id,user_id,chat_id,type,title,url,content,created_at) VALUES (?,?,?,?,?,?,?,?)')
    .run(id, userId, chatId || null, 'image', prompt.slice(0, 120), '/media/' + id + '.png', null, Date.now());
  return { id, url: '/media/' + id + '.png', engine };
}

module.exports = { generateImage, watermark, logoSvg };