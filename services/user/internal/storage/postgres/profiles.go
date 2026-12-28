package postgres

import (
	"context"
	"errors"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"typefast/services/user/internal/apperr"
	"typefast/services/user/internal/profile"
	"typefast/services/user/internal/progress"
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

// LeaderboardProfiles returns the requested profiles that are public and
// opted in to the leaderboard. The privacy rule lives in this query, so a
// private profile's handle never leaves the identity database for the board.
func (s *Store) LeaderboardProfiles(ctx context.Context, userIDs []uuid.UUID) ([]profile.Profile, error) {
	saved := make([]profile.Profile, 0)
	if len(userIDs) == 0 {
		return saved, nil
	}
	rows, err := s.pool.Query(ctx, `
		SELECT `+profileColumns+`
		FROM profiles
		WHERE user_id = ANY($1::uuid[])
		  AND visibility = 'public'
		  AND show_on_leaderboard = true
		ORDER BY user_id
	`, userIDs)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	for rows.Next() {
		candidate, err := scanProfile(rows)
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

// ProgressDailySince sums the rollup from a UTC date onward. Days before the
// rollup existed are absent, so an old account's first week starts at zero.
func (s *Store) ProgressDailySince(ctx context.Context, userID uuid.UUID, since time.Time) (progress.DailyTotals, error) {
	var totals progress.DailyTotals
	err := s.pool.QueryRow(ctx, `
		SELECT COALESCE(SUM(lessons), 0),
			COALESCE(SUM(seconds), 0),
			COALESCE(SUM(xp), 0),
			COALESCE(MAX(best_wpm), 0)
		FROM progress_daily
		WHERE user_id = $1 AND day >= ($2 AT TIME ZONE 'UTC')::date
	`, userID, since).Scan(&totals.Lessons, &totals.Seconds, &totals.XP, &totals.BestWPM)
	return totals, err
}
