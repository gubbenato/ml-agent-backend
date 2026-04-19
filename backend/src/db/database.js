const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

const DB_DIR = path.join(__dirname, '../../data');
const DB_PATH = path.join(DB_DIR, 'agent.db');

// Ensure data directory exists
if (!fs.existsSync(DB_DIR)) {
  fs.mkdirSync(DB_DIR, { recursive: true });
}

const db = new Database(DB_PATH);

// Enable WAL mode for better performance
db.pragma('journal_mode = WAL');

// ── Schema ──────────────────────────────────────────────────
db.exec(`
  CREATE TABLE IF NOT EXISTS sent_offers (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    item_id     TEXT NOT NULL,
    title       TEXT NOT NULL,
    price       REAL NOT NULL,
    original_price REAL,
    discount_pct INTEGER,
    affiliate_url TEXT,
    category_id TEXT,
    sent_at     TEXT NOT NULL DEFAULT (datetime('now')),
    run_id      INTEGER
  );

  CREATE INDEX IF NOT EXISTS idx_sent_offers_item_id ON sent_offers(item_id);
  CREATE INDEX IF NOT EXISTS idx_sent_offers_sent_at ON sent_offers(sent_at);

  CREATE TABLE IF NOT EXISTS runs (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    started_at  TEXT NOT NULL DEFAULT (datetime('now')),
    finished_at TEXT,
    status      TEXT NOT NULL DEFAULT 'running',
    trigger     TEXT NOT NULL DEFAULT 'scheduled',
    offers_sent INTEGER DEFAULT 0,
    error       TEXT
  );

  CREATE TABLE IF NOT EXISTS logs (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id      INTEGER,
    level       TEXT NOT NULL DEFAULT 'info',
    message     TEXT NOT NULL,
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS config (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS ml_tokens (
    id            INTEGER PRIMARY KEY CHECK (id = 1),
    access_token  TEXT,
    refresh_token TEXT,
    expires_at    TEXT,
    user_id       TEXT
  );
`);

// ── Helpers ─────────────────────────────────────────────────

const queries = {
  // Offers
  wasItemSentToday: db.prepare(`
    SELECT 1 FROM sent_offers
    WHERE item_id = ? AND date(sent_at) = date('now')
    LIMIT 1
  `),

  insertSentOffer: db.prepare(`
    INSERT INTO sent_offers (item_id, title, price, original_price, discount_pct, affiliate_url, category_id, run_id)
    VALUES (@item_id, @title, @price, @original_price, @discount_pct, @affiliate_url, @category_id, @run_id)
  `),

  getTodaySentOffers: db.prepare(`
    SELECT * FROM sent_offers
    WHERE date(sent_at) = date('now')
    ORDER BY sent_at DESC
  `),

  getRecentOffers: db.prepare(`
    SELECT * FROM sent_offers
    ORDER BY sent_at DESC
    LIMIT 200
  `),

  // Runs
  startRun: db.prepare(`
    INSERT INTO runs (trigger) VALUES (?)
  `),

  finishRun: db.prepare(`
    UPDATE runs SET finished_at = datetime('now'), status = ?, offers_sent = ?, error = ?
    WHERE id = ?
  `),

  getRuns: db.prepare(`
    SELECT * FROM runs ORDER BY started_at DESC LIMIT 50
  `),

  getRunById: db.prepare(`SELECT * FROM runs WHERE id = ?`),

  // Logs
  insertLog: db.prepare(`
    INSERT INTO logs (run_id, level, message) VALUES (?, ?, ?)
  `),

  getLogsByRun: db.prepare(`
    SELECT * FROM logs WHERE run_id = ? ORDER BY created_at ASC
  `),

  getRecentLogs: db.prepare(`
    SELECT * FROM logs ORDER BY created_at DESC LIMIT 500
  `),

  // Tokens
  saveToken: db.prepare(`
    INSERT INTO ml_tokens (id, access_token, refresh_token, expires_at, user_id)
    VALUES (1, @access_token, @refresh_token, @expires_at, @user_id)
    ON CONFLICT(id) DO UPDATE SET
      access_token = @access_token,
      refresh_token = @refresh_token,
      expires_at = @expires_at,
      user_id = @user_id
  `),

  getToken: db.prepare(`SELECT * FROM ml_tokens WHERE id = 1`),

  // Config
  getConfig: db.prepare(`SELECT value FROM config WHERE key = ?`),
  setConfig: db.prepare(`
    INSERT INTO config (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = ?
  `),
};

function log(runId, level, message) {
  console.log(`[${level.toUpperCase()}] ${message}`);
  queries.insertLog.run(runId, level, message);
}

function getConfig(key, defaultValue = null) {
  const row = queries.getConfig.get(key);
  return row ? row.value : defaultValue;
}

function setConfig(key, value) {
  queries.setConfig.run(key, value, value);
}

module.exports = { db, queries, log, getConfig, setConfig };
