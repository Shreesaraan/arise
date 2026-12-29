-- ARISE Module 04: Fitness (Workouts, Runs, Swims, Cycles, Routines, PBs, Gears, Races, Goals)

CREATE TABLE IF NOT EXISTS fitness_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (category IN ('workout', 'run', 'swim', 'cycle')),
  title TEXT NOT NULL,
  session_date DATE NOT NULL,
  duration_text TEXT NOT NULL DEFAULT '00:45:00',
  duration_min INTEGER NOT NULL DEFAULT 45,
  subtype TEXT,
  environment TEXT,
  swim_style TEXT,
  distance_label TEXT,
  distance_km NUMERIC(8,2) DEFAULT 0,
  pace TEXT,
  avg_speed_kmh NUMERIC(6,2),
  max_speed_kmh NUMERIC(6,2),
  split TEXT,
  routine_name TEXT,
  gear_name TEXT,
  exercises_json TEXT NOT NULL DEFAULT '[]',
  total_volume_kg INTEGER NOT NULL DEFAULT 0,
  xp_earned INTEGER NOT NULL DEFAULT 30,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS fitness_routines (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  split TEXT NOT NULL,
  target_minutes INTEGER NOT NULL DEFAULT 45,
  exercises_json TEXT NOT NULL DEFAULT '[]',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS fitness_pbs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (category IN ('workout', 'run', 'swim', 'cycle')),
  metric_label TEXT NOT NULL,
  value TEXT NOT NULL,
  auto_calculated BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS fitness_goals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (category IN ('workout', 'run', 'swim', 'cycle')),
  metric_label TEXT NOT NULL,
  target_value TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS fitness_gears (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (category IN ('workout', 'run', 'swim', 'cycle')),
  name TEXT NOT NULL,
  usage NUMERIC(8,2) NOT NULL DEFAULT 0,
  max_usage NUMERIC(8,2) NOT NULL DEFAULT 600,
  unit TEXT NOT NULL DEFAULT 'km',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS fitness_races (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (category IN ('run', 'swim', 'cycle')),
  status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('completed', 'upcoming')),
  race_date DATE NOT NULL,
  race_name TEXT NOT NULL,
  location TEXT NOT NULL,
  distance TEXT NOT NULL,
  pace TEXT NOT NULL DEFAULT '',
  timing TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS fitness_distance_options (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (category IN ('run', 'swim')),
  label TEXT NOT NULL,
  UNIQUE (user_id, category, label)
);
