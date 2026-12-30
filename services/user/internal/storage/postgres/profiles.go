package postgres

import (
	"context"
	"errors"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"typefast/services/user/internal/apperr"
	"typefast/services/user/internal/profile"
)

const profileColumns = `user_id, handle, display_name, COALESCE(avatar_url, ''), visibility, show_on_leaderboard, created_at, updated_at`

// The unique constraint Postgres creates for profiles.handle.
const profilesHandleKey = "profiles_handle_key"

func scanProfile(row pgx.Row) (profile.Profile, error) {
	var saved profile.Profile
	err := row.Scan(
		&saved.UserID,
		&saved.Handle,
		&saved.DisplayName,
		&saved.AvatarURL,
		&saved.Visibility,
		&saved.ShowOnLeaderboard,
		&saved.CreatedAt,
		&saved.UpdatedAt,
	)
	return saved, err
}

func (s *Store) Profile(ctx context.Context, userID uuid.UUID) (profile.Profile, error) {
	saved, err := scanProfile(s.pool.QueryRow(ctx, `
		SELECT `+profileColumns+`
		FROM profiles
		WHERE user_id = $1
	`, userID))
	if err != nil {
		return profile.Profile{}, mapNotFound(err, "profile_not_found")
	}
	return saved, nil
}

// EnsureProfile creates the account's profile on first use, taking the display
// name the account already has (or a neutral fallback). A concurrent first
// request loses the insert but still reads the row the winner created.
func (s *Store) EnsureProfile(ctx context.Context, userID uuid.UUID, handle string) (profile.Profile, error) {
	saved, err := scanProfile(s.pool.QueryRow(ctx, `
		INSERT INTO profiles (user_id, handle, display_name, visibility, show_on_leaderboard)
		SELECT id, $2, LEFT(COALESCE(NULLIF(display_name, ''), 'Typist'), 40), 'private', false
		FROM users
		WHERE id = $1 AND deleted_at IS NULL
		ON CONFLICT (user_id) DO NOTHING
		RETURNING `+profileColumns,
		userID, handle,
	))
	if err == nil {
		return saved, nil
	}
	if isConstraintViolation(err, profilesHandleKey) {
		return profile.Profile{}, apperr.Conflict("handle_taken")
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return profile.Profile{}, err
	}
	return s.Profile(ctx, userID)
}

func (s *Store) UpdateProfile(ctx context.Context, userID uuid.UUID, changes profile.Changes, at time.Time) (profile.Profile, error) {
	saved, err := scanProfile(s.pool.QueryRow(ctx, `
		UPDATE profiles
		SET handle = COALESCE($2::text, handle),
			display_name = COALESCE($3::text, display_name),
			avatar_url = CASE WHEN $4::text IS NULL THEN avatar_url ELSE NULLIF($4::text, '') END,
			visibility = COALESCE($5::text, visibility),
			show_on_leaderboard = CASE
				WHEN COALESCE($5::text, visibility) = 'private' THEN false
				WHEN visibility = 'private' THEN COALESCE($6::bool, false)
				ELSE COALESCE($6::bool, show_on_leaderboard)
			END,
			updated_at = $7
		WHERE user_id = $1
		RETURNING `+profileColumns,
		userID, changes.Handle, changes.DisplayName, changes.AvatarURL, changes.Visibility, changes.ShowOnLeaderboard, at,
	))
	if err != nil {
		if isConstraintViolation(err, profilesHandleKey) {
			return profile.Profile{}, apperr.Conflict("handle_taken")
		}
		return profile.Profile{}, mapNotFound(err, "profile_not_found")
	}
	return saved, nil
}

func (s *Store) ProfileByHandle(ctx context.Context, handle string) (profile.Profile, error) {
	saved, err := scanProfile(s.pool.QueryRow(ctx, `
		SELECT `+profileColumns+`
		FROM profiles
		WHERE handle = $1
	`, handle))
	if err != nil {
		return profile.Profile{}, mapNotFound(err, "profile_not_found")
	}
	return saved, nil
}

// Both projections must enforce the same visibility rule at read time.
// UUID order comes from the score index, never from the identity store.
const boardFilter = `
    FROM profiles
    WHERE user_id = ANY($1::uuid[])
      AND visibility = 'public' AND show_on_leaderboard`

// Pass pgx native UUIDs in binary instead of round-tripping individual
// google/uuid elements through database/sql string encodings.
func boardIDs(ids []uuid.UUID) []pgtype.UUID {
	keys := make([]pgtype.UUID, len(ids))
	for i, id := range ids {
		keys[i] = pgtype.UUID{Bytes: id, Valid: true}
	}
	return keys
}

// LeaderboardMemberIDs avoids fetching names and avatars for rank-only pages.
func (s *Store) LeaderboardMemberIDs(ctx context.Context, ids []uuid.UUID) (map[uuid.UUID]struct{}, error) {
	rows, err := s.pool.Query(ctx, "SELECT user_id"+boardFilter, boardIDs(ids))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	members := make(map[uuid.UUID]struct{}, len(ids))
	for rows.Next() {
		var id pgtype.UUID
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		members[id.Bytes] = struct{}{}
	}
	return members, rows.Err()
}

// LeaderboardProfiles only projects the fields needed for the public board.
func (s *Store) LeaderboardProfiles(ctx context.Context, userIDs []uuid.UUID) ([]profile.Profile, error) {
	saved := make([]profile.Profile, 0)
	if len(userIDs) == 0 {
		return saved, nil
	}
	rows, err := s.pool.Query(ctx, `
        SELECT user_id, handle, display_name, COALESCE(avatar_url,''), visibility, show_on_leaderboard`+boardFilter, boardIDs(userIDs))
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	for rows.Next() {
		var candidate profile.Profile
		err := rows.Scan(&candidate.UserID, &candidate.Handle, &candidate.DisplayName, &candidate.AvatarURL, &candidate.Visibility, &candidate.ShowOnLeaderboard)
		if err != nil {
			return nil, err
		}
		saved = append(saved, candidate)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return saved, nil
}

// PublicLeagueIDs probes the partial index. A full result can be a prefix.
func (s *Store) PublicLeagueIDs(ctx context.Context, limit int) ([]uuid.UUID, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT user_id FROM profiles
		WHERE visibility = 'public' AND show_on_leaderboard
		LIMIT $1`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var ids []uuid.UUID
	for rows.Next() {
		var id pgtype.UUID
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id.Bytes)
	}
	return ids, rows.Err()
}
