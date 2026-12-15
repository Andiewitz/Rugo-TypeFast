-- +goose Up
CREATE TABLE course_editions (
    edition_id     TEXT PRIMARY KEY,
    course_version INT  NOT NULL,
    title          TEXT NOT NULL,
    status         TEXT NOT NULL CHECK (status IN ('draft','published')),
    published_at   TIMESTAMPTZ,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE chapters (
    edition_id     TEXT NOT NULL,
    position       INT  NOT NULL,
    title          TEXT NOT NULL,
    difficulty     INT  NOT NULL CHECK (difficulty BETWEEN 1 AND 9),
    case_sensitive BOOL NOT NULL,
    focus          TEXT NOT NULL,
    tips           JSONB NOT NULL,
    PRIMARY KEY (edition_id, position),
    UNIQUE (edition_id, title),
    FOREIGN KEY (edition_id) REFERENCES course_editions (edition_id)
);

CREATE TABLE levels (
    edition_id       TEXT NOT NULL,
    chapter_position INT  NOT NULL,
    level_position   INT  NOT NULL,
    level_key        TEXT NOT NULL,
    name             TEXT NOT NULL,
    min_wpm          INT  NOT NULL CHECK (min_wpm BETWEEN 0 AND 400),
    max_mistakes     INT  NOT NULL CHECK (max_mistakes >= 0),
    PRIMARY KEY (edition_id, chapter_position, level_position),
    UNIQUE (edition_id, level_key),
    FOREIGN KEY (edition_id, chapter_position)
        REFERENCES chapters (edition_id, position)
);

CREATE TABLE level_examples (
    edition_id       TEXT NOT NULL,
    chapter_position INT  NOT NULL,
    level_position   INT  NOT NULL,
    example_position INT  NOT NULL,
    text             TEXT NOT NULL,
    PRIMARY KEY (edition_id, chapter_position, level_position, example_position),
    FOREIGN KEY (edition_id, chapter_position, level_position)
        REFERENCES levels (edition_id, chapter_position, level_position)
);

-- +goose Down
DROP TABLE level_examples;
DROP TABLE levels;
DROP TABLE chapters;
DROP TABLE course_editions;
