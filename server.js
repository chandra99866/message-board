const express = require('express');
const session = require('express-session');
const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

const app = express();

// Ensure data directory exists
const dataDir = path.join(__dirname, '/app/data');
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

// Initialize SQLite database
const db = new Database(path.join(dataDir, 'messages.db'));
db.pragma('journal_mode = WAL');
db.exec(`
  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL,
    text TEXT NOT NULL,
    timestamp TEXT NOT NULL
  )
`);

const insertMessageStmt = db.prepare(
  'INSERT INTO messages (username, text, timestamp) VALUES (?, ?, ?)'
);
const getLatestMessagesStmt = db.prepare(
  'SELECT id, username, text, timestamp FROM messages ORDER BY id DESC LIMIT ?'
);
const getOlderMessagesStmt = db.prepare(
  'SELECT id, username, text, timestamp FROM messages WHERE id < ? ORDER BY id DESC LIMIT ?'
);

// Track active unique usernames: normalizedUsername -> sessionID
const activeUsers = new Map();

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(
  session({
    secret: process.env.SESSION_SECRET || 'dev-secret-key',
    resave: false,
    saveUninitialized: true,
    cookie: { maxAge: 24 * 60 * 60 * 1000 }
  })
);

// --- HTML Routes ---

app.get('/', (req, res) => res.redirect('/display'));

app.get('/send', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'send.html'));
});

app.get('/display', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'display.html'));
});

// --- Session & Unique Username APIs ---

app.get('/api/session', (req, res) => {
  res.json({ username: req.session.username || null });
});

app.post('/api/session', (req, res) => {
  const rawName = (req.body.username || '').trim().slice(0, 30);
  if (!rawName) {
    return res.status(400).json({ error: 'Username is required.' });
  }

  const normalized = rawName.toLowerCase();
  const currentHolder = activeUsers.get(normalized);

  if (currentHolder && currentHolder !== req.sessionID) {
    return res.status(409).json({
      error: `"${rawName}" is currently taken. Please choose another name.`
    });
  }

  // Release previous username held by this session if different
  if (req.session.username) {
    const prevNormalized = req.session.username.toLowerCase();
    if (prevNormalized !== normalized && activeUsers.get(prevNormalized) === req.sessionID) {
      activeUsers.delete(prevNormalized);
    }
  }

  activeUsers.set(normalized, req.sessionID);
  req.session.username = rawName;
  res.json({ username: rawName });
});

app.delete('/api/session', (req, res) => {
  if (req.session.username) {
    const prevNormalized = req.session.username.toLowerCase();
    if (activeUsers.get(prevNormalized) === req.sessionID) {
      activeUsers.delete(prevNormalized);
    }
    req.session.username = null;
  }
  res.json({ ok: true });
});

// --- Message APIs ---

app.post('/api/messages', (req, res) => {
  if (!req.session.username) {
    return res.status(401).json({ error: 'Please claim a username first.' });
  }

  const text = (req.body.text || '').trim().slice(0, 1000);
  if (!text) {
    return res.status(400).json({ error: 'Message cannot be empty.' });
  }

  const timestamp = new Date().toISOString();
  const info = insertMessageStmt.run(req.session.username, text, timestamp);

  res.status(201).json({
    id: info.lastInsertRowid,
    username: req.session.username,
    text,
    timestamp
  });
});

app.get('/api/messages', (req, res) => {
  const limit = Math.min(parseInt(req.query.limit, 10) || 15, 50);
  const beforeId = req.query.before ? parseInt(req.query.before, 10) : null;

  const rows = beforeId
    ? getOlderMessagesStmt.all(beforeId, limit + 1)
    : getLatestMessagesStmt.all(limit + 1);

  const hasMore = rows.length > limit;
  const messages = rows.slice(0, limit);

  res.json({ messages, hasMore });
});

app.listen(3000, () => {
  console.log('Server running at http://localhost:3000/send');
});
