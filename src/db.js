const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const DATA_DIR = path.join(__dirname, '..', 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(path.join(DATA_DIR, 'media'), { recursive: true });
fs.mkdirSync(path.join(DATA_DIR, 'avatars'), { recursive: true });

const db = new Database(path.join(DATA_DIR, 'astro.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT,
  google_id TEXT,
  name TEXT NOT NULL,
  picture TEXT,
  settings TEXT NOT NULL DEFAULT '{}',
  memories TEXT NOT NULL DEFAULT '[]',
  usage TEXT NOT NULL DEFAULT '{"messages":0,"images":0,"tokens":0,"chats":0}',
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  instructions TEXT DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS chats (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  title TEXT NOT NULL DEFAULT 'New chat',
  mode TEXT NOT NULL DEFAULT 'chat',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  thinking TEXT DEFAULT '',
  images TEXT NOT NULL DEFAULT '[]',
  sources TEXT NOT NULL DEFAULT '[]',
  attachments TEXT NOT NULL DEFAULT '[]',
  artifact TEXT,
  model TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS creations (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  chat_id TEXT,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  url TEXT,
  content TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_chats_user ON chats(user_id, updated_at);
CREATE INDEX IF NOT EXISTS idx_messages_chat ON messages(chat_id, created_at);
CREATE INDEX IF NOT EXISTS idx_creations_user ON creations(user_id, created_at);
`);

const uid = () => crypto.randomBytes(12).toString('hex');

const DEFAULT_SETTINGS = {
  theme: 'system',
  language: 'en',
  voice: '',
  autoTitle: true,
  autoCopy: false,
  pasteAsFile: true,
  memoryEnabled: true,
  historyEnabled: true,
  webExtraction: true,
  advanced: true,
  customInstructions: '',
  nickname: '',
  occupation: '',
  aboutYou: '',
  traits: ''
};

function getUser(id) {
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!u) return null;
  u.settings = { ...DEFAULT_SETTINGS, ...JSON.parse(u.settings || '{}') };
  u.memories = JSON.parse(u.memories || '[]');
  u.usage = JSON.parse(u.usage || '{}');
  return u;
}

function publicUser(u) {
  return { id: u.id, email: u.email, name: u.name, picture: u.picture, hasPassword: !!u.password_hash, googleLinked: !!u.google_id, settings: u.settings, createdAt: u.created_at };
}

function saveSettings(id, settings) {
  const u = getUser(id);
  const merged = { ...u.settings, ...settings };
  db.prepare('UPDATE users SET settings = ? WHERE id = ?').run(JSON.stringify(merged), id);
  return merged;
}

function bumpUsage(id, field, n = 1) {
  const u = getUser(id);
  const usage = { messages: 0, images: 0, tokens: 0, chats: 0, ...u.usage };
  usage[field] = (usage[field] || 0) + n;
  db.prepare('UPDATE users SET usage = ? WHERE id = ?').run(JSON.stringify(usage), id);
}

module.exports = { db, uid, getUser, publicUser, saveSettings, bumpUsage, DEFAULT_SETTINGS, DATA_DIR };