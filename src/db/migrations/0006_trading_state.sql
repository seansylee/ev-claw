-- Singleton row tracking the MTTP scanner's day-scoped state: today's trade
-- count (for the playbook's max-3-trades/day rule) and the current open
-- position's risk metadata (stop/target), since Robinhood's own position
-- data has no notion of OUR strategy's calculated stop/target levels.
-- trading_date resets trades_today to 0 on a new ET trading day (see
-- scheduler/tradingScanJob.ts).
CREATE TABLE IF NOT EXISTS trading_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  trading_date TEXT,
  trades_today INTEGER NOT NULL DEFAULT 0,
  position_open INTEGER NOT NULL DEFAULT 0,
  position_side TEXT,
  position_entry_price REAL,
  position_stop_price REAL,
  position_target_price REAL,
  position_entry_time TEXT,
  position_quantity TEXT,
  updated_at INTEGER NOT NULL
);
