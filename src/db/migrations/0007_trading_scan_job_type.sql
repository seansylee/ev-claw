-- Adds 'trading_scan' to scheduled_jobs.job_type's CHECK constraint.
-- SQLite can't ALTER a CHECK constraint directly, so this rebuilds the
-- table: new table with the expanded constraint, copy rows (same ids, so
-- job_runs' foreign key stays valid), drop old, rename.
CREATE TABLE scheduled_jobs_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  schedule_type TEXT NOT NULL CHECK (schedule_type IN ('cron', 'interval')),
  schedule_expr TEXT NOT NULL,
  job_type TEXT NOT NULL CHECK (job_type IN ('watchdog', 'reminder', 'task_runner', 'custom_prompt', 'trading_scan')),
  payload_json TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  next_run_at INTEGER NOT NULL,
  last_run_at INTEGER,
  created_at INTEGER NOT NULL
);

INSERT INTO scheduled_jobs_new SELECT * FROM scheduled_jobs;
DROP TABLE scheduled_jobs;
ALTER TABLE scheduled_jobs_new RENAME TO scheduled_jobs;

CREATE INDEX IF NOT EXISTS idx_scheduled_jobs_next_run ON scheduled_jobs(next_run_at) WHERE enabled = 1;

-- Keep AUTOINCREMENT's next-id tracking consistent with the copied rows'
-- existing max id, regardless of whether sqlite_sequence already had a row
-- for this table name before the rebuild.
INSERT INTO sqlite_sequence (name, seq)
  SELECT 'scheduled_jobs', COALESCE((SELECT MAX(id) FROM scheduled_jobs), 0)
  WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'scheduled_jobs');
UPDATE sqlite_sequence SET seq = COALESCE((SELECT MAX(id) FROM scheduled_jobs), 0) WHERE name = 'scheduled_jobs';
