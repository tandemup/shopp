CREATE TABLE playlist_downloads (
  share_id BIGINT NOT NULL REFERENCES chat_messages(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  device_id UUID NOT NULL,
  downloaded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (share_id, user_id, device_id)
);
CREATE INDEX playlist_downloads_by_user ON playlist_downloads(user_id);
