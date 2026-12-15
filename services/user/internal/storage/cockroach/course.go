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
// table serves it; Stage 5 may move this to a follower read.
func (s *Store) CurrentEdition(ctx context.Context) (course.Edition, error) {
	var edition course.Edition
	edition.ID = s.edition
	err := s.pool.QueryRow(ctx, `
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

	rows, err := s.pool.Query(ctx, `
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

	levelRows, err := s.pool.Query(ctx, `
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
// empty editionID means the store's current edition.
func (s *Store) Lesson(ctx context.Context, editionID, levelKey string) (course.LessonDetail, error) {
	if editionID == "" {
		editionID = s.edition
	}
	var detail course.LessonDetail
	detail.EditionID = editionID
	detail.LevelKey = levelKey
	err := s.pool.QueryRow(ctx, `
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

	rows, err := s.pool.Query(ctx, `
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
