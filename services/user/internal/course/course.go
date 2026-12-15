// Package course serves the published typing course from the learning
// database: edition structure for the path page and one assembled lesson
// per level. Only the CockroachDB store implements it; the PostgreSQL
// store has no course tables, and the client falls back to its bundled
// copy until the Stage 4 cutover.
package course

import (
	"context"
	"math/rand/v2"

	"typefast/services/user/internal/apperr"
)

// RoundsPerLevel matches the client's ROUNDS_PER_LEVEL.
const RoundsPerLevel = 10

// Level is one drill inside a chapter, with its pass rules.
type Level struct {
	Key             string
	Name            string
	ChapterPosition int
	LevelPosition   int
	MinWPM          int
	MaxMistakes     int
}

// Chapter is one course segment in published order.
type Chapter struct {
	Position      int
	Title         string
	Difficulty    int
	CaseSensitive bool
	Focus         string
	Tips          []string
	Levels        []Level
}

// Edition is one published version of the whole course.
type Edition struct {
	ID            string
	CourseVersion int
	Title         string
	Chapters      []Chapter
}

// LessonDetail is one level with its example bank, before assembly.
type LessonDetail struct {
	EditionID     string
	LevelKey      string
	Name          string
	ChapterIndex  int // 0-based, like the client course
	LevelIndex    int // 0-based within the chapter
	MinWPM        int
	MaxMistakes   int
	CaseSensitive bool
	Examples      []string
}

// AssembledLesson is the lesson endpoint payload: rules plus round texts.
type AssembledLesson struct {
	LessonDetail
	Rounds []string
}

// Reader serves course content. The store's current published edition is
// the default; a named edition must exist and be published.
type Reader interface {
	CurrentEdition(ctx context.Context) (Edition, error)
	Lesson(ctx context.Context, editionID, levelKey string) (LessonDetail, error)
}

// AssembleRounds ports the selection and pairing rules of the client's
// rounds.ts createRounds, without the hand-practice strings (those stay
// client-side for chapters 1-2 in v1). Bank texts are printable ASCII, so
// byte length matches the client's string length.
func AssembleRounds(bank []string, rand *rand.Rand) ([]string, error) {
	seen := make(map[string]bool, len(bank))
	unique := make([]string, 0, len(bank))
	for _, text := range bank {
		if !seen[text] {
			seen[text] = true
			unique = append(unique, text)
		}
	}
	if len(unique) < RoundsPerLevel {
		return nil, apperr.New(apperr.KindInternal, "course_content_missing", "Lesson content is incomplete.")
	}

	selected := shuffled(unique, rand)[:RoundsPerLevel]
	rounds := make([]string, len(selected))
	for index, base := range selected {
		parts := []string{base}
		text := base
		for offset := 1; len(text) < 28 && offset < len(selected); offset++ {
			parts = append(parts, selected[(index+offset)%len(selected)])
			sep := " "
			for _, part := range parts {
				if containsNewline(part) {
					sep = "\n"
					break
				}
			}
			text = join(parts, sep)
		}
		if len(text) < 55 && rand.Float64() < 0.5 {
			extra := selected[(index+5)%len(selected)]
			sep := " "
			if containsNewline(text) || containsNewline(extra) {
				sep = "\n"
			}
			if combined := text + sep + extra; len(combined) <= 85 {
				text = combined
			}
		}
		rounds[index] = text
	}
	return rounds, nil
}

func shuffled(values []string, rand *rand.Rand) []string {
	result := append([]string(nil), values...)
	rand.Shuffle(len(result), func(i, j int) {
		result[i], result[j] = result[j], result[i]
	})
	return result
}

func containsNewline(text string) bool {
	for i := 0; i < len(text); i++ {
		if text[i] == '\n' {
			return true
		}
	}
	return false
}

func join(parts []string, sep string) string {
	out := ""
	for i, part := range parts {
		if i > 0 {
			out += sep
		}
		out += part
	}
	return out
}
