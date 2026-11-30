-- +goose Up
-- Learning progress lives in a table of its own so it can move to a separate
-- database or service without touching identity.
--
-- Deliberately no foreign key to users: this table is written on every cleared
-- level, which is the app's hottest write, and it should not drag the identity
-- tables into its lifecycle. user_id is a plain uuid that the owning service
-- resolves from the access token; a split deployment copies the rows and points
-- the same code at a second database.
--
-- One row per user and level keeps writes to a single upsert with no outbox or
-- audit traffic. clears and seconds accumulate so the client totals survive
-- replays; last_completion_id makes a retried request idempotent and stays
-- null for rows backfilled from a device that only kept totals.
CREATE TABLE progress_levels (
    user_id uuid NOT NULL,
    level_key text NOT NULL,
    best_stars smallint NOT NULL DEFAULT 0 CHECK (best_stars BETWEEN 0 AND 3),
    best_wpm integer NOT NULL DEFAULT 0 CHECK (best_wpm BETWEEN 0 AND 400),
    clears integer NOT NULL DEFAULT 1 CHECK (clears > 0),
    seconds integer NOT NULL DEFAULT 0 CHECK (seconds >= 0),
    last_completion_id uuid,
    first_cleared_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL,
    PRIMARY KEY (user_id, level_key),
    CONSTRAINT progress_levels_level_key_check CHECK (level_key ~ '^c[0-9]{1,2}l[0-9]{1,2}$')
);

COMMENT ON TABLE progress_levels IS 'Per-level learning progress; intentionally has no foreign keys so it can be split into its own database';

INSERT INTO permissions (key, description) VALUES
    ('progress.read', 'Read the authenticated account''s learning progress'),
    ('progress.write', 'Record learning progress')
ON CONFLICT (key) DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
CROSS JOIN permissions p
WHERE r.name IN ('user', 'admin')
  AND p.key IN ('progress.read', 'progress.write')
ON CONFLICT DO NOTHING;

-- +goose Down
DELETE FROM permissions WHERE key IN ('progress.read', 'progress.write');
DROP TABLE IF EXISTS progress_levels;
