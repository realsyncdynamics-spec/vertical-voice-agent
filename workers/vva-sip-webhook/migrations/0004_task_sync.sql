-- Voice-Schicht: Anrufergebnisse ins Dashboard (SUPABASE_SYNC_RESULTS=true).
-- Additiv. D1 bleibt die Erstablage; diese Spalten merken, ob eine Aufgabe
-- (Rückrufbitte, Terminwunsch, Rückruf nach gescheiterter Übergabe) nach Supabase
-- gespiegelt wurde. NULL = noch nicht gespiegelt oder D1-Modus.
ALTER TABLE tasks ADD COLUMN synced_at TEXT;
ALTER TABLE tasks ADD COLUMN sync_attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tasks ADD COLUMN sync_error TEXT;
CREATE INDEX IF NOT EXISTS idx_tasks_unsynced ON tasks(synced_at, created_at);
