-- +goose NO TRANSACTION
-- +goose Up
CREATE INDEX CONCURRENTLY profiles_public_league_members ON profiles (user_id)
WHERE visibility = 'public' AND show_on_leaderboard;

-- +goose Down
DROP INDEX CONCURRENTLY IF EXISTS profiles_public_league_members;
