-- MTTP v4.0 engine schema (src/trading/mttp/). Additive, alongside the
-- untouched v3.1 `trading_state` table/migration -- v3.1 is archived and
-- unchanged per the v4.0 spec's versioning policy.
--
-- Multi-row by design: v3.1's `trading_state` is a singleton (one symbol,
-- one position at a time); v4.0 tracks 4 concurrent (symbol x direction)
-- state machines across SPY+QQQ, so every table here is keyed accordingly.

-- One row per (symbol, direction, session_date) pullback state-machine
-- instance. A new row is created each time SCANNING re-arms after a prior
-- setup reaches CLOSED/INVALIDATED (spec section 7's unique setup ID is
-- (session_date, symbol, direction, pullback_start_time); setup_id is NULL
-- until a pullback actually starts, since a SCANNING/TREND_CONFIRMED row
-- hasn't started one yet).
CREATE TABLE mttp_setups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  setup_id TEXT UNIQUE,
  session_date TEXT NOT NULL,
  symbol TEXT NOT NULL CHECK (symbol IN ('SPY', 'QQQ')),
  direction INTEGER NOT NULL CHECK (direction IN (1, -1)),
  state TEXT NOT NULL CHECK (state IN (
    'SCANNING', 'TREND_CONFIRMED', 'PULLBACK_TRACKING', 'AWAITING_CONFIRMATION',
    'ENTRY_CANDIDATE', 'ENTRY_PENDING', 'POSITION_OPEN', 'EXIT_PENDING', 'CLOSED', 'INVALIDATED'
  )),
  state_started_at INTEGER NOT NULL,
  last_processed_bar_time TEXT,
  trigger_id TEXT,
  pullback_high REAL,
  pullback_low REAL,
  pullback_bar_count INTEGER,
  pullback_start_time TEXT,
  pullback_end_time TEXT,
  pullback_volume_ratio REAL,
  counter_ema_seen INTEGER NOT NULL DEFAULT 0,
  confirmation_bar_index INTEGER,
  ema_cross_seen INTEGER NOT NULL DEFAULT 0,
  rsi_cross_seen INTEGER NOT NULL DEFAULT 0,
  signal_close REAL,
  signal_atr REAL,
  signal_timestamp TEXT,
  entry_boundary REAL,
  technical_stop REAL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX idx_mttp_setups_symbol_dir_date ON mttp_setups(symbol, direction, session_date);

-- One row per entered (paper) position. There is no options order-placement
-- tool in the Robinhood integration at all, so every fill here is a
-- simulated paper fill against live option quotes -- PAPER mode is enforced
-- structurally, not just by a config flag.
CREATE TABLE mttp_positions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  setup_id TEXT NOT NULL REFERENCES mttp_setups(setup_id),
  symbol TEXT NOT NULL CHECK (symbol IN ('SPY', 'QQQ')),
  direction INTEGER NOT NULL CHECK (direction IN (1, -1)),
  contract_id TEXT NOT NULL,
  option_type TEXT NOT NULL CHECK (option_type IN ('CALL', 'PUT')),
  strike REAL NOT NULL,
  expiration TEXT NOT NULL,
  delta REAL,
  entry_order_state TEXT NOT NULL DEFAULT 'PENDING' CHECK (entry_order_state IN ('PENDING', 'FILLED', 'CANCELED', 'REJECTED')),
  entry_submitted_at INTEGER,
  entry_limit_price REAL,
  entry_fill_price REAL,
  entry_fill_quantity INTEGER,
  entry_filled_at INTEGER,
  technical_stop REAL,
  signal_atr REAL,
  exit_state TEXT NOT NULL DEFAULT 'NONE' CHECK (exit_state IN ('NONE', 'EXIT_PENDING', 'CLOSED')),
  exit_reason TEXT,
  exit_fill_price REAL,
  exit_filled_at INTEGER,
  realized_pnl REAL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX idx_mttp_positions_setup ON mttp_positions(setup_id);

-- One row per trading day: E0 frozen at session start, realized P/L,
-- filled-entry count, consecutive-net-loss streak (spec section 10).
CREATE TABLE mttp_risk_ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_date TEXT NOT NULL UNIQUE,
  starting_equity REAL NOT NULL,
  realized_net REAL NOT NULL DEFAULT 0,
  filled_entries_count INTEGER NOT NULL DEFAULT 0,
  consecutive_net_losses INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

-- Append-only audit trail (spec section 14): every gate evaluation,
-- rejection, candidate emission, and fill. `payload_json` carries the full
-- structured detail (gate id/observed/operator/threshold/timeframe, reason
-- codes, etc.) -- this table is intentionally schema-light since its whole
-- point is to never lose detail to a rigid column set.
CREATE TABLE mttp_journal (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  timestamp INTEGER NOT NULL,
  session_date TEXT NOT NULL,
  symbol TEXT,
  direction INTEGER,
  setup_id TEXT,
  event_type TEXT NOT NULL,
  payload_json TEXT NOT NULL
);

CREATE INDEX idx_mttp_journal_session ON mttp_journal(session_date, timestamp);
