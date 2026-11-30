ALTER TABLE app_users
  DROP CONSTRAINT IF EXISTS app_users_role_check,
  ADD CONSTRAINT app_users_role_check CHECK (role IN ('user', 'tester', 'admin'));
