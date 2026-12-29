-- +goose Up
-- A NULL claim marks a queued or finished row. available_at doubles as
-- the lease deadline for running work, preserving the existing ready index.
ALTER TABLE outbox_events ADD COLUMN claim_id uuid;

-- +goose Down
ALTER TABLE outbox_events DROP COLUMN claim_id;
