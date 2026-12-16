-- Store each row's human-readable channel name (e.g. "#trading") alongside
-- its conversation_id, so a cross-channel digest (see 'overview channels' in
-- contextBuilder.ts) can label rows by channel without a live Discord API
-- lookup for old history. NULL for rows predating this migration, and for
-- DMs (which have no channel name).
ALTER TABLE messages ADD COLUMN conversation_name TEXT;
ALTER TABLE memory_notes ADD COLUMN conversation_name TEXT;
