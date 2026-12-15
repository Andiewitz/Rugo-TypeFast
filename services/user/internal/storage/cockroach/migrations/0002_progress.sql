-- +goose Up
-- Learning progress in CockroachDB. user_id leads every hot primary key:
-- one account's rows sit together, and account UUIDs spread writes across
-- ranges. day is always second, never first (a date-first key would send
-- every new day's writes to one range). No foreign keys to users: identity
-- lives in PostgreSQL, in a different database.

CREATE TABLE level_progress (
    user_id          UUID NOT NULL,
    edition_id       TEXT NOT NULL,
    level_key        TEXT NOT NULL,
    best_stars       SMALLINT NOT NULL DEFAULT 0 CHECK (best_stars BETWEEN 0 AND 3),
    best_wpm         INT NOT NULL DEFAULT 0 CHECK (best_wpm BETWEEN 0 AND 400),
    clears           INT NOT NULL DEFAULT 0 CHECK (clears >= 0),
    seconds          INT NOT NULL DEFAULT 0 CHECK (seconds >= 0),
    first_cleared_at TIMESTAMPTZ,
    updated_at       TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (user_id, edition_id, level_key)
);

CREATE TABLE progress_daily (
    user_id UUID NOT NULL,
    day     DATE NOT NULL,                     -- UTC day of the completion
    lessons INT NOT NULL DEFAULT 0 CHECK (lessons >= 0),
    seconds INT NOT NULL DEFAULT 0 CHECK (seconds >= 0),
    xp      INT NOT NULL DEFAULT 0 CHECK (xp >= 0),
    best_wpm INT NOT NULL DEFAULT 0 CHECK (best_wpm BETWEEN 0 AND 400),
    PRIMARY KEY (user_id, day)
);

CREATE TABLE carried_totals (
    user_id        UUID PRIMARY KEY,
    extra_lessons  INT NOT NULL DEFAULT 0 CHECK (extra_lessons >= 0),
    extra_seconds  INT NOT NULL DEFAULT 0 CHECK (extra_seconds >= 0),
    best_wpm       INT NOT NULL DEFAULT 0 CHECK (best_wpm BETWEEN 0 AND 400),
    updated_at     TIMESTAMPTZ NOT NULL
);

-- One row per completion the server has counted. The primary key is the
-- deduplication record: a retry with the same completion_id inserts
-- nothing. Rows can be swept after a retention window (retry horizons are
-- same-session); no sweep exists yet.
CREATE TABLE attempts (
    user_id       UUID NOT NULL,
    completion_id UUID NOT NULL,
    edition_id    TEXT NOT NULL,
    level_key     TEXT NOT NULL,
    stars         SMALLINT NOT NULL CHECK (stars BETWEEN 0 AND 3),
    wpm           INT NOT NULL CHECK (wpm BETWEEN 0 AND 400),
    seconds       INT NOT NULL CHECK (seconds >= 0),
    accepted_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, completion_id)
);

CREATE TABLE activity_days (
    user_id UUID NOT NULL,
    day     DATE NOT NULL,
    PRIMARY KEY (user_id, day)
);

-- +goose Down
DROP TABLE activity_days;
DROP TABLE attempts;
DROP TABLE carried_totals;
DROP TABLE progress_daily;
DROP TABLE level_progress;
