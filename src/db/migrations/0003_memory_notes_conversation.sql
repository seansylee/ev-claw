-- Scope memory_notes per conversation, just like messages (migration 0002).
-- Lets each channel build up its own durable, curated knowledge (e.g. a
-- trading channel's strategy/watchlist, a code channel's conventions) that
-- survives past the recent-message window instead of scrolling out of context.
-- NULL means a global note not tied to any one channel (e.g. from a DM).
ALTER TABLE memory_notes ADD COLUMN conversation_id TEXT;
CREATE INDEX IF NOT EXISTS idx_memory_notes_conversation_ts ON memory_notes(conversation_id, ts);
