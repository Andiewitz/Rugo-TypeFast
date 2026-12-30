package cockroach

import (
	"context"
	"encoding/json"
	"errors"

	"github.com/jackc/pgx/v5"

	"typefast/services/user/internal/apperr"
	"typefast/services/user/internal/course"
)

// CurrentEdition reads the store's published edition with its chapters and
// levels, in course order. One edition is 65 levels, so one range scan per
// table serves it. This is a follower read (Stage 5): a published edition
// never changes, but it may have been published after the follower
// timestamp. Confirm misses and rejected timestamps with a strong read.
func (s *Store) CurrentEdition(ctx context.Context) (course.Edition, error) {
	edition, err := s.currentEditionAsOf(ctx, true)
	if err == nil {
		s.recordRead("follower")
		return edition, nil
	}
	if !isFollowerTimestampError(err) && !apperr.IsKind(err, apperr.KindNotFound) {
		return course.Edition{}, err
	}
	edition, err = s.currentEditionAsOf(ctx, false)
	if err != nil {
		return course.Edition{}, err
	}
	s.recordRead("strong")
	return edition, nil
}

// currentEditionAsOf reads the edition. With follower set, the queries run
// in one read-only transaction as of (now - followerStaleness); without
// it, they run strong on the pool.
func (s *Store) currentEditionAsOf(ctx context.Context, follower bool) (course.Edition, error) {
	if follower {
		var edition course.Edition
		err := s.followerTx(ctx, func(tx pgx.Tx) error {
			var err error
			edition, err = s.currentEditionWith(ctx, tx)
			return err
		})
		return edition, err
	}
	return s.currentEditionWith(ctx, s.pool)
}

func (s *Store) currentEditionWith(ctx context.Context, q querier) (course.Edition, error) {
	var edition course.Edition
	edition.ID = s.edition
	err := q.QueryRow(ctx, `
		SELECT course_version, title
		FROM course_editions
		WHERE edition_id = $1 AND status = 'published'
	`, s.edition).Scan(&edition.CourseVersion, &edition.Title)
	if errors.Is(err, pgx.ErrNoRows) {
		return course.Edition{}, apperr.NotFound("course_edition_not_found")
	}
	if err != nil {
		return course.Edition{}, err
	}

	rows, err := q.Query(ctx, `
		SELECT position, title, difficulty, case_sensitive, focus, tips
		FROM chapters
		WHERE edition_id = $1
		ORDER BY position
	`, s.edition)
	if err != nil {
		return course.Edition{}, err
	}
	defer rows.Close()

	chapters := make([]course.Chapter, 0)
	for rows.Next() {
		var chapter course.Chapter
		var tips []byte
		if err := rows.Scan(&chapter.Position, &chapter.Title, &chapter.Difficulty,
			&chapter.CaseSensitive, &chapter.Focus, &tips); err != nil {
			return course.Edition{}, err
		}
		if len(tips) > 0 {
			if err := json.Unmarshal(tips, &chapter.Tips); err != nil {
				return course.Edition{}, err
			}
		}
		chapters = append(chapters, chapter)
	}
	if err := rows.Err(); err != nil {
		return course.Edition{}, err
	}
	edition.Chapters = chapters

	levelRows, err := q.Query(ctx, `
		SELECT chapter_position, level_position, level_key, name, min_wpm, max_mistakes
		FROM levels
		WHERE edition_id = $1
		ORDER BY chapter_position, level_position
	`, s.edition)
	if err != nil {
		return course.Edition{}, err
	}
	defer levelRows.Close()

	byPosition := make(map[int]int, len(chapters))
	for i, chapter := range chapters {
		byPosition[chapter.Position] = i
	}
	for levelRows.Next() {
		var level course.Level
		if err := levelRows.Scan(&level.ChapterPosition, &level.LevelPosition,
			&level.Key, &level.Name, &level.MinWPM, &level.MaxMistakes); err != nil {
			return course.Edition{}, err
		}
		at, ok := byPosition[level.ChapterPosition]
		if !ok {
			return course.Edition{}, apperr.New(apperr.KindInternal, "course_content_missing", "Course content is inconsistent.")
		}
		edition.Chapters[at].Levels = append(edition.Chapters[at].Levels, level)
	}
	if err := levelRows.Err(); err != nil {
		return course.Edition{}, err
	}
	return edition, nil
}

// Lesson reads one level and its example bank from a published edition. An
// empty editionID means the store's current edition. Like the edition
// read, this is a follower read with a strong retry (Stage 5).
func (s *Store) Lesson(ctx context.Context, editionID, levelKey string) (course.LessonDetail, error) {
	detail, err := s.lessonAsOf(ctx, editionID, levelKey, true)
	if err == nil {
		s.recordRead("follower")
		return detail, nil
	}
	if !isFollowerTimestampError(err) && !apperr.IsKind(err, apperr.KindNotFound) {
		return course.LessonDetail{}, err
	}
	detail, err = s.lessonAsOf(ctx, editionID, levelKey, false)
	if err != nil {
		return course.LessonDetail{}, err
	}
	s.recordRead("strong")
	return detail, nil
}

func (s *Store) lessonAsOf(ctx context.Context, editionID, levelKey string, follower bool) (course.LessonDetail, error) {
	if follower {
		var detail course.LessonDetail
		err := s.followerTx(ctx, func(tx pgx.Tx) error {
			var err error
			detail, err = s.lessonWith(ctx, tx, editionID, levelKey)
			return err
		})
		return detail, err
	}
	return s.lessonWith(ctx, s.pool, editionID, levelKey)
}

func (s *Store) lessonWith(ctx context.Context, q querier, editionID, levelKey string) (course.LessonDetail, error) {
	if editionID == "" {
		editionID = s.edition
	}
	var detail course.LessonDetail
	detail.EditionID = editionID
	detail.LevelKey = levelKey
	err := q.QueryRow(ctx, `
		SELECT l.chapter_position, l.level_position, l.name, l.min_wpm, l.max_mistakes, c.case_sensitive
		FROM levels l
		JOIN chapters c
		  ON c.edition_id = l.edition_id AND c.position = l.chapter_position
		JOIN course_editions e
		  ON e.edition_id = l.edition_id AND e.status = 'published'
		WHERE l.edition_id = $1 AND l.level_key = $2
	`, editionID, levelKey).Scan(
		&detail.ChapterIndex, &detail.LevelIndex, &detail.Name,
		&detail.MinWPM, &detail.MaxMistakes, &detail.CaseSensitive)
	if errors.Is(err, pgx.ErrNoRows) {
		return course.LessonDetail{}, apperr.NotFound("lesson_not_found")
	}
	if err != nil {
		return course.LessonDetail{}, err
	}
	detail.ChapterIndex--
	detail.LevelIndex--

	rows, err := q.Query(ctx, `
		SELECT text
		FROM level_examples
		WHERE edition_id = $1 AND chapter_position = $2 AND level_position = $3
		ORDER BY example_position
	`, editionID, detail.ChapterIndex+1, detail.LevelIndex+1)
	if err != nil {
		return course.LessonDetail{}, err
	}
	defer rows.Close()

	examples := make([]string, 0)
	for rows.Next() {
		var text string
		if err := rows.Scan(&text); err != nil {
			return course.LessonDetail{}, err
		}
		examples = append(examples, text)
	}
	if err := rows.Err(); err != nil {
		return course.LessonDetail{}, err
	}
	detail.Examples = examples
	return detail, nil
}
