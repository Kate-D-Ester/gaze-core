CREATE TABLE IF NOT EXISTS device_code (
  id text PRIMARY KEY,
  device_code text UNIQUE NOT NULL,
  user_code text UNIQUE NOT NULL,
  user_id text REFERENCES "user"(id) ON DELETE CASCADE,
  expires_at timestamp NOT NULL,
  status text NOT NULL,
  last_polled_at timestamp,
  polling_interval integer,
  client_id text,
  scope text
);
CREATE INDEX IF NOT EXISTS device_code_expiry ON device_code (expires_at);
