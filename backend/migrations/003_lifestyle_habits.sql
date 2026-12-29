-- ARISE Module 03: Lifestyle (Daily/Weekly/Monthly Habits, Streaks & 28-Day Heatmap Logs)

ALTER TABLE overview_habits
  ADD COLUMN IF NOT EXISTS cadence TEXT NOT NULL DEFAULT 'daily',
  ADD COLUMN IF NOT EXISTS difficulty TEXT NOT NULL DEFAULT 'Medium',
  ADD COLUMN IF NOT EXISTS frequency TEXT NOT NULL DEFAULT 'Daily',
  ADD COLUMN IF NOT EXISTS target_value INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS unit TEXT NOT NULL DEFAULT 'session',
  ADD COLUMN IF NOT EXISTS time_of_day TEXT NOT NULL DEFAULT 'Morning',
  ADD COLUMN IF NOT EXISTS skipped_on DATE;

CREATE TABLE IF NOT EXISTS habit_daily_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  habit_id UUID NOT NULL REFERENCES overview_habits(id) ON DELETE CASCADE,
  log_date DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'done' CHECK (status IN ('done', 'skipped')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (habit_id, log_date)
);

CREATE INDEX IF NOT EXISTS idx_habit_daily_logs_user_date
  ON habit_daily_logs(user_id, log_date);
