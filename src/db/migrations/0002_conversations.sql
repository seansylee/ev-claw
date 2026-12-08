-- Per-channel conversation memory. Each Discord server channel (and thread)
-- gets its own history, keyed by its Discord channel id. DMs use the fixed
-- key 'dm'. Background turns (cron/watchdog/task_step) leave it NULL; they're
-- delivered to the owner's DMs, so the DM conversation includes them too.
-- Rows that existed before this migration are NULL as well, which keeps the
-- pre-channels history visible in the DM conversation.
ALTER TABLE messages ADD COLUMN conversation_id TEXT;
CREATE INDEX IF NOT EXISTS idx_messages_conversation_ts ON messages(conversation_id, ts);
