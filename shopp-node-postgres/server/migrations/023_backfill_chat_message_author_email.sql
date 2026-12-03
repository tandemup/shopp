UPDATE chat_messages AS message
SET author_email = author.email
FROM app_users AS author
WHERE message.user_id = author.id
  AND message.author_email IS NULL;

ALTER TABLE chat_messages ALTER COLUMN author_email SET NOT NULL;
