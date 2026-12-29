package httpapi

import (
	"crypto/rand"
	"encoding/binary"
	"fmt"
	randv2 "math/rand/v2"
	"net/http"
	"strings"

	"typefast/services/user/internal/apperr"
	"typefast/services/user/internal/course"
)

type courseLevelResponse struct {
	Key         string `json:"key"`
	Name        string `json:"name"`
	MinWPM      int    `json:"min_wpm"`
	MaxMistakes int    `json:"max_mistakes"`
}

type courseChapterResponse struct {
	Position      int                   `json:"position"`
	Title         string                `json:"title"`
	Difficulty    int                   `json:"difficulty"`
	CaseSensitive bool                  `json:"case_sensitive"`
	Focus         string                `json:"focus"`
	Tips          []string              `json:"tips"`
	Levels        []courseLevelResponse `json:"levels"`
}

// handleCurrentCourse returns the store's published edition. The course
// content is public (the client bundle shipped it before Stage 3), so this
// needs no sign-in. A published edition never changes, so the response is
// cacheable for a minute and revalidates by immutable edition ID.
func (s *Server) handleCurrentCourse(w http.ResponseWriter, r *http.Request) {
	if s.courses == nil {
		writeError(w, r, apperr.NotFound("course_unavailable"), s.logger)
		return
	}
	edition, err := s.courses.CurrentEdition(r.Context())
	if err != nil {
		writeError(w, r, err, s.logger)
		return
	}

	chapters := make([]courseChapterResponse, 0, len(edition.Chapters))
	for _, chapter := range edition.Chapters {
		levels := make([]courseLevelResponse, 0, len(chapter.Levels))
		for _, level := range chapter.Levels {
			levels = append(levels, courseLevelResponse{
				Key: level.Key, Name: level.Name,
				MinWPM: level.MinWPM, MaxMistakes: level.MaxMistakes,
			})
		}
		tips := chapter.Tips
		if tips == nil {
			tips = []string{}
		}
		chapters = append(chapters, courseChapterResponse{
			Position: chapter.Position, Title: chapter.Title,
			Difficulty: chapter.Difficulty, CaseSensitive: chapter.CaseSensitive,
			Focus: chapter.Focus, Tips: tips, Levels: levels,
		})
	}
	etag := fmt.Sprintf(`"course-%s-v%d"`, edition.ID, edition.CourseVersion)
	w.Header().Set("Cache-Control", "public, max-age=60")
	w.Header().Set("ETag", etag)
	for _, candidate := range strings.Split(r.Header.Get("If-None-Match"), ",") {
		tag := strings.TrimPrefix(strings.TrimSpace(candidate), "W/")
		if tag == etag || tag == "*" {
			w.WriteHeader(http.StatusNotModified)
			return
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"edition_id":     edition.ID,
		"course_version": edition.CourseVersion,
		"title":          edition.Title,
		"chapters":       chapters,
	})
}

// handleLesson returns one level's assembled rounds. Assembly ports the
// client's selection and pairing rules; the client still adds its
// hand-practice strings for the first two chapters.
func (s *Server) handleLesson(w http.ResponseWriter, r *http.Request) {
	if s.courses == nil {
		writeError(w, r, apperr.NotFound("course_unavailable"), s.logger)
		return
	}
	detail, err := s.courses.Lesson(r.Context(), r.PathValue("edition_id"), r.PathValue("level_key"))
	if err != nil {
		writeError(w, r, err, s.logger)
		return
	}
	var seed [16]byte
	if _, err := rand.Read(seed[:]); err != nil {
		writeError(w, r, err, s.logger)
		return
	}
	rounds, err := course.AssembleRounds(detail.Examples, randv2.New(randv2.NewPCG(
		binary.LittleEndian.Uint64(seed[:8]), binary.LittleEndian.Uint64(seed[8:]),
	)))
	if err != nil {
		writeError(w, r, err, s.logger)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, map[string]any{
		"edition_id":     detail.EditionID,
		"level_key":      detail.LevelKey,
		"name":           detail.Name,
		"chapter_index":  detail.ChapterIndex,
		"level_index":    detail.LevelIndex,
		"min_wpm":        detail.MinWPM,
		"max_mistakes":   detail.MaxMistakes,
		"case_sensitive": detail.CaseSensitive,
		"rounds":         rounds,
	})
}
