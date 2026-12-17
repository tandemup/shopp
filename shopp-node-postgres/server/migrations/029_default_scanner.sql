-- New accounts receive Chat and Scanner; existing accounts are untouched.
ALTER TABLE app_users
  ALTER COLUMN permissions SET DEFAULT '{"chat":true,"scanner":true}'::jsonb;
