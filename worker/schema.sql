-- D1: cookie-ebook-orders (skema semasa). Lajur claim_hash/full_name ditambah melalui ALTER (lihat docs/cookie-ebook/OPERASI.md).
CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY, chip_purchase_id TEXT UNIQUE, email TEXT NOT NULL, full_name TEXT,
  amount_sen INTEGER NOT NULL, currency TEXT NOT NULL DEFAULT 'MYR', status TEXT NOT NULL DEFAULT 'pending',
  claim_hash TEXT, token_hash TEXT, download_count INTEGER NOT NULL DEFAULT 0, max_downloads INTEGER NOT NULL DEFAULT 5,
  expires_at INTEGER, revoked INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, paid_at INTEGER
);
CREATE TABLE IF NOT EXISTS webhook_events (event_key TEXT PRIMARY KEY, received_at INTEGER NOT NULL);
