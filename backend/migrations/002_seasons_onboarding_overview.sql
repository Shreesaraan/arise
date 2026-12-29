-- ARISE Module 02: Onboarding, 3-Month Season Engine, 6-Rank x 5-Level Progression,
-- Seasonal Tasks, 30-Day Free Trial + 3-Season Loyalty Reward, Overview & Profile

ALTER TABLE user_profiles
  ADD COLUMN IF NOT EXISTS user_id_tag TEXT UNIQUE,
  ADD COLUMN IF NOT EXISTS dob DATE,
  ADD COLUMN IF NOT EXISTS onboarding_completed BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS trial_started_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS membership_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS bonus_months_earned INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS consecutive_80pct_seasons INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS active_season_code TEXT NOT NULL DEFAULT '2026-S4',
  ADD COLUMN IF NOT EXISTS season_xp INTEGER NOT NULL DEFAULT 0 CHECK (season_xp >= 0),
  ADD COLUMN IF NOT EXISTS attr_strength INTEGER NOT NULL DEFAULT 10,
  ADD COLUMN IF NOT EXISTS attr_focus INTEGER NOT NULL DEFAULT 10,
  ADD COLUMN IF NOT EXISTS attr_discipline INTEGER NOT NULL DEFAULT 10,
  ADD COLUMN IF NOT EXISTS attr_wisdom INTEGER NOT NULL DEFAULT 10,
  ADD COLUMN IF NOT EXISTS attr_confidence INTEGER NOT NULL DEFAULT 10;

CREATE INDEX IF NOT EXISTS idx_user_profiles_user_id_tag ON user_profiles(user_id_tag);

CREATE TABLE IF NOT EXISTS seasonal_tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  season_code TEXT NOT NULL,
  title TEXT NOT NULL,
  category TEXT NOT NULL,
  target_value INTEGER NOT NULL DEFAULT 1,
  current_value INTEGER NOT NULL DEFAULT 0,
  unit TEXT NOT NULL DEFAULT 'tasks',
  xp_reward INTEGER NOT NULL DEFAULT 120 CHECK (xp_reward >= 0),
  attribute_key TEXT NOT NULL DEFAULT 'discipline',
  completed BOOLEAN NOT NULL DEFAULT FALSE,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_seasonal_tasks_user_season ON seasonal_tasks(user_id, season_code);

CREATE TABLE IF NOT EXISTS overview_habits (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  category TEXT NOT NULL,
  xp_reward INTEGER NOT NULL DEFAULT 25 CHECK (xp_reward > 0 AND xp_reward <= 50),
  attribute_key TEXT NOT NULL DEFAULT 'discipline',
  completed_on DATE,
  streak_days INTEGER NOT NULL DEFAULT 0 CHECK (streak_days >= 0 AND streak_days <= 365),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_overview_habits_user ON overview_habits(user_id);

CREATE TABLE IF NOT EXISTS xp_ledger_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source_type TEXT NOT NULL,
  source_ref_id TEXT NOT NULL,
  event_date DATE NOT NULL,
  xp_delta INTEGER NOT NULL,
  attribute_key TEXT NOT NULL,
  attribute_delta INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_xp_ledger_user_date_source
  ON xp_ledger_events(user_id, event_date, source_type);
