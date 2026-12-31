require('dotenv').config();
const express = require('express');
const cookieParser = require('cookie-parser');
const path = require('path');
const { router: authRouter, currentUser } = require('./src/auth');
const apiRouter = require('./src/routes');
const { DATA_DIR } = require('./src/db');

const app = express();
app.use(express.json({ limit: '30mb' }));
app.use(cookieParser());

app.use('/api/auth', authRouter);
app.use('/api', apiRouter);
app.use('/media', express.static(path.join(DATA_DIR, 'media'), { maxAge: '7d', immutable: true }));
app.use('/avatars', express.static(path.join(DATA_DIR, 'avatars')));

app.use(express.static(path.join(__dirname, 'public'), { index: false }));

/* App shell requires a session; auth pages redirect away when signed in. */
app.get('/', (req, res) => {
  if (!currentUser(req)) return res.redirect('/login.html');
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});
app.get(['/login.html', '/signup.html'], (req, res, next) => {
  if (currentUser(req)) return res.redirect('/');
  next();
});

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Internal server error' });
});

const port = process.env.PORT || 3000;
app.listen(port, () => console.log(`Astro running at http://localhost:${port}`));