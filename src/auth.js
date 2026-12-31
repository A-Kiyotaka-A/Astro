/* Authentication: email/password + Google OAuth 2.0.
   Google is used ONLY for identity (name, email, profile picture) and to key
   the user's stored chat history. It is never linked to any AI API. */
const express = require('express');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { db, uid, getUser, publicUser, DATA_DIR } = require('./db');

const router = express.Router();
const SESSION_DAYS = 30;

function createSession(res, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions (token,user_id,expires) VALUES (?,?,?)')
    .run(token, userId, Date.now() + SESSION_DAYS * 864e5);
  res.cookie('astro_session', token, {
    httpOnly: true, sameSite: 'lax', maxAge: SESSION_DAYS * 864e5 * 1000
  });
}

function currentUser(req) {
  const token = req.cookies && req.cookies.astro_session;
  if (!token) return null;
  const s = db.prepare('SELECT * FROM sessions WHERE token = ? AND expires > ?').get(token, Date.now());
  if (!s) return null;
  return getUser(s.user_id);
}

function requireAuth(req, res, next) {
  const u = currentUser(req);
  if (!u) return res.status(401).json({ error: 'Not signed in' });
  req.user = u;
  next();
}

router.post('/register', (req, res) => {
  const { email, password, name } = req.body || {};
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return res.status(400).json({ error: 'Enter a valid email address' });
  if (!password || password.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });
  if (db.prepare('SELECT id FROM users WHERE email = ?').get(email.toLowerCase())) return res.status(409).json({ error: 'An account with this email already exists' });
  const id = uid();
  db.prepare('INSERT INTO users (id,email,password_hash,name,created_at) VALUES (?,?,?,?,?)')
    .run(id, email.toLowerCase(), bcrypt.hashSync(password, 10), (name || email.split('@')[0]).slice(0, 80), Date.now());
  createSession(res, id);
  res.json({ user: publicUser(getUser(id)) });
});

router.post('/login', (req, res) => {
  const { email, password } = req.body || {};
  const u = email && db.prepare('SELECT * FROM users WHERE email = ?').get(email.toLowerCase());
  if (!u || !u.password_hash || !bcrypt.compareSync(password || '', u.password_hash)) {
    return res.status(401).json({ error: 'Incorrect email or password' });
  }
  createSession(res, u.id);
  res.json({ user: publicUser(getUser(u.id)) });
});

router.post('/logout', (req, res) => {
  const token = req.cookies && req.cookies.astro_session;
  if (token) db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
  res.clearCookie('astro_session');
  res.json({ ok: true });
});

/* ── Google OAuth 2.0 (authorization-code flow) ── */
const oauthStates = new Map();

router.get('/google', (req, res) => {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  if (!clientId) return res.status(503).send('Google sign-in is not configured yet. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in .env — see README.');
  const state = crypto.randomBytes(16).toString('hex');
  oauthStates.set(state, Date.now());
  for (const [k, t] of oauthStates) if (Date.now() - t > 600000) oauthStates.delete(k);
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: process.env.BASE_URL + '/api/auth/google/callback',
    response_type: 'code',
    scope: 'openid email profile',
    state,
    prompt: 'select_account'
  });
  res.redirect('https://accounts.google.com/o/oauth2/v2/auth?' + params);
});

router.get('/google/callback', async (req, res) => {
  try {
    const { code, state } = req.query;
    if (!code || !state || !oauthStates.has(state)) return res.redirect('/login.html?error=google_state');
    oauthStates.delete(state);
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: process.env.GOOGLE_CLIENT_ID,
        client_secret: process.env.GOOGLE_CLIENT_SECRET,
        redirect_uri: process.env.BASE_URL + '/api/auth/google/callback',
        grant_type: 'authorization_code'
      })
    });
    if (!tokenRes.ok) return res.redirect('/login.html?error=google_token');
    const tok = await tokenRes.json();
    const uiRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { Authorization: 'Bearer ' + tok.access_token }
    });
    if (!uiRes.ok) return res.redirect('/login.html?error=google_profile');
    const profile = await uiRes.json();
    if (!profile.email) return res.redirect('/login.html?error=google_email');

    let u = db.prepare('SELECT * FROM users WHERE google_id = ? OR email = ?').get(profile.sub, profile.email.toLowerCase());
    if (u) {
      db.prepare('UPDATE users SET google_id = ?, name = COALESCE(name, ?), picture = COALESCE(picture, ?) WHERE id = ?')
        .run(profile.sub, profile.name || profile.email.split('@')[0], profile.picture || null, u.id);
    } else {
      const id = uid();
      let picture = null;
      if (profile.picture) {
        try {
          const r = await fetch(profile.picture, { signal: AbortSignal.timeout(10000) });
          if (r.ok) {
            picture = '/avatars/' + id + '.jpg';
            fs.writeFileSync(path.join(DATA_DIR, 'avatars', id + '.jpg'), Buffer.from(await r.arrayBuffer()));
          }
        } catch (e) { picture = profile.picture; }
      }
      db.prepare('INSERT INTO users (id,email,google_id,name,picture,created_at) VALUES (?,?,?,?,?,?)')
        .run(id, profile.email.toLowerCase(), profile.sub, (profile.name || profile.email.split('@')[0]).slice(0, 80), picture, Date.now());
      u = { id };
    }
    createSession(res, u.id);
    res.redirect('/');
  } catch (e) {
    res.redirect('/login.html?error=google_failed');
  }
});

module.exports = { router, currentUser, requireAuth };