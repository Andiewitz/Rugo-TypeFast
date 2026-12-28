-- +goose Up
-- Preserve existing profile choices when changing defaults for first use.
ALTER TABLE profiles ALTER COLUMN visibility SET DEFAULT 'private';
ALTER TABLE profiles ALTER COLUMN show_on_leaderboard SET DEFAULT false;

-- +goose Down
ALTER TABLE profiles ALTER COLUMN visibility SET DEFAULT 'public';
ALTER TABLE profiles ALTER COLUMN show_on_leaderboard SET DEFAULT true;
