
const express = require('express');
const session = require('express-session');
const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

const app = express();
const PORT = process.env.PORT || 3000;

// =====================================
// SQLite Database Configuration
// =====================================

// Use the Docker persistent volume directly
const dataDir = '/app/data';

// Ensure data directory exists
fs.mkdirSync(dataDir, { recursive: true });

// Initialize SQLite database
const dbPath = path.join(dataDir, 'messages.db');

console.log('Using SQLite database:', dbPath);

const db = new Database(dbPath);

// Enable SQLite WAL mode
db.pragma('journal_mode = WAL');

// Create messages table if it does not exist
db.exec(`
  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL,
    text TEXT NOT NULL,
    timestamp TEXT NOT NULL
  )
`);

// Prepared statements
const insertMessageStmt = db.prepare(`
  INSERT INTO messages (username, text, timestamp)
  VALUES (?, ?, ?)
`);

const getLatestMessagesStmt = db.prepare(`
  SELECT id, username, text, timestamp
  FROM messages
  ORDER BY id DESC
  LIMIT ?
`);

const getOlderMessagesStmt = db.prepare(`
  SELECT id, username, text, timestamp
  FROM messages
  WHERE id < ?
  ORDER BY id DESC
  LIMIT ?
`);

// Database startup diagnostics
const messageCount = db.prepare(
  'SELECT COUNT(*) AS count FROM messages'
).get().count;

console.log('SQLite database initialized successfully.');
console.log('Total saved messages:', messageCount);

// =====================================
// Active Username Tracking
// =====================================

// normalizedUsername -> sessionID
const activeUsers = new Map();

// =====================================
// Middleware
// =====================================

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use(
  session({
    secret: process.env.SESSION_SECRET || 'dev-secret-key',
    resave: false,
    saveUninitialized: true,
    cookie: {
      maxAge: 24 * 60 * 60 * 1000,
      httpOnly: true,
      sameSite: 'lax'
    }
  })
);

// =====================================
// HTML Routes
// =====================================

app.get('/', (req, res) => {
  res.redirect('/display');
});

app.get('/send', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'send.html'));
});

app.get('/display', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'display.html'));
});

// =====================================
// Session & Username APIs
// =====================================

app.get('/api/session', (req, res) => {
  res.json({
    username: req.session.username || null
  });
});

app.post('/api/session', (req, res) => {
  const rawName = (req.body.username || '').trim().slice(0, 30);

  if (!rawName) {
    return res.status(400).json({
      error: 'Username is required.'
    });
  }

  const normalized = rawName.toLowerCase();
  const currentHolder = activeUsers.get(normalized);

  if (currentHolder && currentHolder !== req.sessionID) {
    return res.status(409).json({
      error: `"${rawName}" is currently taken. Please choose another name.`
    });
  }

  // Release previous username if changed
  if (req.session.username) {
    const prevNormalized = req.session.username.toLowerCase();

    if (
      prevNormalized !== normalized &&
      activeUsers.get(prevNormalized) === req.sessionID
    ) {
      activeUsers.delete(prevNormalized);
    }
  }

  activeUsers.set(normalized, req.sessionID);
  req.session.username = rawName;

  res.json({
    username: rawName
  });
});

app.delete('/api/session', (req, res) => {
  if (req.session.username) {
    const prevNormalized = req.session.username.toLowerCase();

    if (activeUsers.get(prevNormalized) === req.sessionID) {
      activeUsers.delete(prevNormalized);
    }

    req.session.username = null;
  }

  res.json({
    ok: true
  });
});

// =====================================
// Message APIs
// =====================================

// Send a new message
app.post('/api/messages', (req, res) => {
  if (!req.session.username) {
    return res.status(401).json({
      error: 'Please claim a username first.'
    });
  }

  const text = (req.body.text || '').trim().slice(0, 1000);

  if (!text) {
    return res.status(400).json({
      error: 'Message cannot be empty.'
    });
  }

  try {
    const timestamp = new Date().toISOString();

    const info = insertMessageStmt.run(
      req.session.username,
      text,
      timestamp
    );

    res.status(201).json({
      id: Number(info.lastInsertRowid),
      username: req.session.username,
      text,
      timestamp
    });
  } catch (error) {
    console.error('Error saving message:', error);

    res.status(500).json({
      error: 'Failed to save message.'
    });
  }
});

// Get latest messages or older messages
app.get('/api/messages', (req, res) => {
  try {
    const requestedLimit = parseInt(req.query.limit, 10) || 15;
    const limit = Math.min(Math.max(requestedLimit, 1), 50);

    const beforeId = req.query.before
      ? parseInt(req.query.before, 10)
      : null;

    if (
      req.query.before &&
      (!Number.isInteger(beforeId) || beforeId <= 0)
    ) {
      return res.status(400).json({
        error: 'Invalid before parameter.'
      });
    }

    const rows = beforeId
      ? getOlderMessagesStmt.all(beforeId, limit + 1)
      : getLatestMessagesStmt.all(limit + 1);

    const hasMore = rows.length > limit;
    const messages = rows.slice(0, limit);

    res.json({
      messages,
      hasMore
    });

  } catch (error) {
    console.error('Error fetching messages:', error);

    res.status(500).json({
      error: 'Failed to fetch messages.'
    });
  }
});

// =====================================
// Server Startup
// =====================================

const server = app.listen(PORT, '0.0.0.0', () => {
  console.log(`Server running on port ${PORT}`);
  console.log(`Database location: ${dbPath}`);
});

// =====================================
// Graceful Shutdown
// =====================================

function shutdown() {
  console.log('Shutting down server...');

  server.close(() => {
    try {
      db.close();
      console.log('Database connection closed.');
      process.exit(0);
    } catch (error) {
      console.error('Error closing database:', error);
      process.exit(1);
    }
  });
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
