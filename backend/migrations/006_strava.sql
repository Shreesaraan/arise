ALTER TABLE fitness_sessions
  ADD COLUMN IF NOT EXISTS external_ref VARCHAR(80);

CREATE INDEX IF NOT EXISTS idx_fitness_sessions_external_ref
  ON fitness_sessions(external_ref);

CREATE TABLE IF NOT EXISTS strava_connections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  athlete_id TEXT NOT NULL,
  athlete_name TEXT NOT NULL DEFAULT 'Strava Athlete',
  access_token TEXT NOT NULL,
  refresh_token TEXT NOT NULL DEFAULT '',
  expires_at INTEGER NOT NULL DEFAULT 0,
  scope TEXT NOT NULL DEFAULT 'read,activity:read_all',
  connected BOOLEAN NOT NULL DEFAULT TRUE,
  last_synced_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
