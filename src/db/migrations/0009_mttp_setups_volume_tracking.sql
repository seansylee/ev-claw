-- 0008 omitted two fields the pullback state machine needs to persist
-- across ticks while PULLBACK_TRACKING: the running volume sum (already
-- had a ratio column, but not the raw sum) and the reference mean volume
-- captured once at pullback start. SQLite's ALTER TABLE ADD COLUMN is fine
-- here (no CHECK/FK change needed, unlike 0007's rebuild).
ALTER TABLE mttp_setups ADD COLUMN pullback_volume_sum REAL;
ALTER TABLE mttp_setups ADD COLUMN pre_pullback_mean_volume REAL;
