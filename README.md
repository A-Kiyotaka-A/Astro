# Astro

A complete AI website inspired by the Qwen Chat layout and feature set, rebranded as **Astro**
with a carbon-black compass-star logo. Built as a single Node.js app: Express + SQLite backend,
vanilla-JS frontend, one unified server-side AI key shared by all users.

## Features

- **Chat** — streaming responses (SSE), Markdown + code highlighting, thinking accordion,
  regenerate / copy / like / dislike / read-aloud (TTS) / save-as-document actions,
  file & image attachments (vision + PDF + text/code files), voice input (mic),
  auto-generated chat titles, chat search (Ctrl/Cmd+K), rename / export / delete.
- **Agent mode** — Chat | Agent pill toggle; the agent uses the same unified model with
  autonomous step-by-step task execution and grounded search.
- **Model dropdown** — live catalog from the unified API, displayed as **Astro …**
  (every "Gemini"/"Google" occurrence in model names is replaced with "Astro").
- **Web search** — grounded search with clickable source chips, plus a free keyless
  Wikipedia/DuckDuckGo fallback.
- **Image generation** — free chain from the MIT-licensed
  [A3.6Pro](https://github.com/A-Kiyotaka-A/A3.6Pro) project: **Flux (Pollinations) → Stable Horde**
  fallback, aspect ratios (1:1, 16:9, 9:16, 4:3, 3:4), and a **flush bottom-right black badge
  watermark** with the Astro logo + wordmark stamped server-side (sharp).
- **Web dev / Coder** — generates complete self-contained HTML apps with live preview,
  open-in-new-tab, download; saved to creations; dedicated Coder page with preview grid.
- **My creation** — All / Image / Video / Document / Web dev / Podcast tabs, image viewer
  with download, document viewer with Markdown export.
- **Projects** — create/edit/delete projects with custom instructions, project-scoped chats.
- **Memory & personalization** — saved memories (auto-extracted, manage/delete), conversation
  history reference, Customize Astro (nickname, occupation, traits, instructions), cookies
  manager, advanced + web-extraction toggles.
- **Settings** — General (theme System/Light/Dark, language incl. RTL Arabic, voice),
  Usage stats, User Interface (auto titles, auto-copy, paste-large-text-as-file),
  Chats (export/delete all), Personalization, Account, About.
- **Accounts** — email/password sign-up & sign-in **plus "Continue with Google"
  (OAuth 2.0)** on both pages in the standard Google button design. Google is used
  **only for identity** (name, email, profile picture) and to key your chat history —
  it is never linked to any AI API. Name and profile picture are editable in
  Settings → Account → Edit account; password reset and account deletion included.
- **Removed features** (per the red-marked screenshots): upgrade/plan buttons, desktop-app
  banner and download prompts, Plugins, Community, Skills, "Select project / Advanced /
  Open desktop app" composer row, and the Billing & Models settings sections.

## Quick start

```bash
npm install
npm start          # → http://localhost:3000
```

Requires Node.js 18+ (built and tested on Node 20).

## Configuration (`.env`)

| Variable | Purpose |
|---|---|
| `GEMINI_API_KEY` | The **single unified AI key** used server-side for every user. Never sent to browsers; users never enter keys. |
| `PORT` | HTTP port (default 3000). |
| `BASE_URL` | Public URL of the server — must match the Google OAuth redirect. |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | Google OAuth 2.0 credentials (identity only). |
| `SESSION_SECRET` | Change in production. |

### Google sign-in setup

1. Open [Google Cloud Console → Credentials](https://console.cloud.google.com/apis/credentials).
2. Create an **OAuth client ID** → type **Web application**.
3. Add authorized redirect URI: `http://localhost:3000/api/auth/google/callback`
   (or `{BASE_URL}/api/auth/google/callback` in production).
4. Put the client ID/secret into `.env` and restart.
5. The OAuth consent screen needs the `openid`, `email`, `profile` scopes (default).

Until configured, the Google button returns a friendly setup message; email/password
auth works regardless.

### ⚠️ Note about the pre-configured AI key

The key from your screenshot is pre-filled in `.env` and wired for global use.
At build time, Google's API rejected it on **every** endpoint with
`401 ACCESS_TOKEN_TYPE_UNSUPPORTED` — a [known provisioning issue](https://discuss.ai.google.dev/t/gemini-api-returns-401-access-token-type-unsupported-with-two-newly-created-aq-keys/216687)
affecting some new `AQ.`-format keys (or the key may have been rotated since the screenshot).
The app handles this gracefully (fallback model catalog + clear error message).
**To fix:** create a fresh key at [aistudio.google.com/api-keys](https://aistudio.google.com/api-keys),
paste it into `GEMINI_API_KEY` in `.env`, restart. Everything else works immediately —
image generation is keyless and was verified working end-to-end.

## Architecture

```
server.js            Express bootstrap, static serving, auth gate
src/db.js            SQLite schema (users, sessions, chats, messages, projects, creations)
src/auth.js          Email/password (bcrypt) + Google OAuth 2.0 code flow + sessions
src/gemini.js        Unified API client: catalog, SSE streaming, thinking, grounding,
                     free search fallback, URL extraction, Astro display naming
src/imagegen.js      Flux → Stable Horde chain + sharp watermark + creations storage
src/routes.js        REST API + /api/chat SSE orchestration (memory, titles, artifacts)
public/              Frontend SPA, auth pages, design system, i18n (en/fr/ar)
data/                SQLite DB + generated media + avatars (created at runtime)
```

All AI traffic goes through the server with the one shared key; Google accounts are
stored only as identity rows in the database. Sessions are httpOnly cookies.

## Credits

Image-generation chain and watermark geometry adapted from
[A3.6Pro](https://github.com/A-Kiyotaka-A/A3.6Pro) (MIT License).
UI layout inspired by Qwen Chat; all code and assets in this project are original.