CREATE TABLE IF NOT EXISTS scene_rig (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  name text NOT NULL,
  active boolean NOT NULL DEFAULT false,
  revision integer NOT NULL DEFAULT 1,
  hardware jsonb NOT NULL,
  wearer jsonb
);
CREATE INDEX IF NOT EXISTS scene_rig_user ON scene_rig (user_id);
CREATE UNIQUE INDEX IF NOT EXISTS scene_rig_active ON scene_rig (user_id) WHERE active;
