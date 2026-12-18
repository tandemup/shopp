-- Keep receipts beyond message deletion so a lost response cannot republish it.
CREATE TABLE chat_share_requests (
  user_id TEXT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  request_id UUID NOT NULL,
  message_id BIGINT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, request_id)
);
CREATE INDEX chat_share_requests_age ON chat_share_requests(created_at);
