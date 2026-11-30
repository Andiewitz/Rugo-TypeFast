-- +goose Up
-- Per-day slice of real completions for weekly boards, profile activity, and
-- a future server-side streak. Imports deliberately never write here: a
-- device's backfill happened before it signed in, so attributing those levels
-- and carried totals to today would inflate the current week.
--
-- Like progress_levels and progress_totals, this table has no foreign key to
-- users so the progress tables can move to a separate database together.
CREATE TABLE progress_daily (
    user_id uuid NOT NULL,
    day date NOT NULL,
    lessons integer NOT NULL DEFAULT 0 CHECK (lessons >= 0),
    seconds integer NOT NULL DEFAULT 0 CHECK (seconds >= 0),
    xp integer NOT NULL DEFAULT 0 CHECK (xp >= 0),
    best_wpm integer NOT NULL DEFAULT 0 CHECK (best_wpm BETWEEN 0 AND 400),
    PRIMARY KEY (user_id, day)
);

COMMENT ON TABLE progress_daily IS 'Per-day completion rollup for weekly boards; intentionally has no foreign keys so it can move with progress_levels';

-- +goose Down
DROP TABLE IF EXISTS progress_daily;
