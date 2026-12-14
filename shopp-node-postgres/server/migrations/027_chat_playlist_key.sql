ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS playlist_key text;
CREATE INDEX IF NOT EXISTS chat_active_playlist_key
  ON chat_messages (room, playlist_key, id)
  WHERE playlist_key IS NOT NULL AND status = 'visible';
