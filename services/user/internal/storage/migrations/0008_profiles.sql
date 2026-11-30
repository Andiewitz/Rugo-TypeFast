-- +goose Up
-- A profile is the public face of an account. It stays next to identity
-- because it is deleted with the account and is never written on the learning
-- hot path. The email and password never appear here.
CREATE TABLE profiles (
    user_id uuid PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
    handle text NOT NULL UNIQUE CHECK (handle ~ '^[a-z0-9_]{3,20}$'),
    display_name text NOT NULL CHECK (char_length(display_name) BETWEEN 1 AND 40),
    avatar_url text CHECK (avatar_url IS NULL OR char_length(avatar_url) <= 500),
    visibility text NOT NULL DEFAULT 'public' CHECK (visibility IN ('public', 'private')),
    show_on_leaderboard boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE profiles IS 'Public profile identity: handle, display name, avatar, and visibility. Deleted with the account.';

INSERT INTO permissions (key, description) VALUES
    ('profile.read', 'Read the authenticated account''s profile'),
    ('profile.write', 'Create and update the authenticated account''s profile')
ON CONFLICT (key) DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
CROSS JOIN permissions p
WHERE r.name IN ('user', 'admin')
  AND p.key IN ('profile.read', 'profile.write')
ON CONFLICT DO NOTHING;

-- +goose Down
DELETE FROM permissions WHERE key IN ('profile.read', 'profile.write');
DROP TABLE IF EXISTS profiles;
