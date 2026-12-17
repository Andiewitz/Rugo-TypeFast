-- +goose Up
-- The daily league reads one UTC day's rollup in ranking order. day leads
-- the index because the query always names one day; the score columns follow
-- in the exact order the board sorts so the scan stops at the limit.
CREATE INDEX progress_daily_day_board_idx
    ON progress_daily (day, lessons DESC, best_wpm DESC, xp DESC, user_id);

-- +goose Down
DROP INDEX progress_daily_day_board_idx;
