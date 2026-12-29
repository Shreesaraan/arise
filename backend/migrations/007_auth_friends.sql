ALTER TABLE users
  ADD COLUMN IF NOT EXISTS password_hash TEXT,
  ADD COLUMN IF NOT EXISTS reset_code VARCHAR(32),
  ADD COLUMN IF NOT EXISTS reset_code_expires_at TIMESTAMPTZ;

ALTER TABLE user_profiles
  DROP CONSTRAINT IF EXISTS user_profiles_level_check;

ALTER TABLE finance_investments
  DROP CONSTRAINT IF EXISTS finance_investments_asset_class_check;

ALTER TABLE finance_investments
  ADD CONSTRAINT finance_investments_asset_class_check
  CHECK (asset_class IN ('equity', 'etf', 'debt', 'mutual_fund', 'commodity', 'bond'));

CREATE TABLE IF NOT EXISTS friend_connections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  requester_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  addressee_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status VARCHAR(16) NOT NULL DEFAULT 'pending',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_friend_pair UNIQUE (requester_id, addressee_id)
);
