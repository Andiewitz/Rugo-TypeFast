-- +goose Up
-- Per-account totals the per-level rows cannot express. A device that cleared
-- levels before signing in knows how many lessons it played and how long it
-- spent, but not always how that split across levels, so the difference is
-- carried here rather than invented on a level row.
--
-- Like progress_levels, this table has no foreign key to users so both tables
-- can move to a separate database together.
CREATE TABLE progress_totals (
    user_id uuid PRIMARY KEY,
    extra_lessons integer NOT NULL DEFAULT 0 CHECK (extra_lessons >= 0),
    extra_seconds integer NOT NULL DEFAULT 0 CHECK (extra_seconds >= 0),
    best_wpm integer NOT NULL DEFAULT 0 CHECK (best_wpm BETWEEN 0 AND 400),
    updated_at timestamptz NOT NULL
);

COMMENT ON TABLE progress_totals IS 'Device totals carried over on sign-in; intentionally has no foreign keys so it can move with progress_levels';

-- +goose Down
DROP TABLE IF EXISTS progress_totals;
