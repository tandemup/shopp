CREATE TABLE chat_room_reads (
  user_id TEXT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  room VARCHAR(50) NOT NULL REFERENCES chat_rooms(id) ON DELETE CASCADE,
  last_id BIGINT NOT NULL,
  PRIMARY KEY (user_id, room)
);
CREATE INDEX IF NOT EXISTS chat_unread_by_room ON chat_messages(room, id) WHERE status = 'visible';
