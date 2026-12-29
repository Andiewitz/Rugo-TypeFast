package httpapi

import (
	"context"
	"net/http/httptest"
	"testing"
	"typefast/services/user/internal/course"
)

type published struct{}

func (published) CurrentEdition(context.Context) (course.Edition, error) {
	return course.Edition{ID: "sample", CourseVersion: 3}, nil
}
func (published) Lesson(context.Context, string, string) (course.LessonDetail, error) {
	return course.LessonDetail{EditionID: "sample", Examples: []string{"a", "b", "c", "d", "e", "f", "g", "h", "i", "j"}}, nil
}
func TestOnlyMetadataIsReusable(t *testing.T) {
	s := &Server{courses: published{}, logger: discardLogger()}
	r := httptest.NewRequest("GET", "/v1/courses/current", nil)
	w := httptest.NewRecorder()
	s.handleCurrentCourse(w, r)
	if w.Header().Get("Cache-Control") != "public, max-age=60" || w.Header().Get("ETag") == "" {
		t.Fatal(w.Header())
	}
	r.Header.Set("If-None-Match", `"old", W/`+w.Header().Get("ETag"))
	w = httptest.NewRecorder()
	s.handleCurrentCourse(w, r)
	if w.Code != 304 || w.Body.Len() != 0 {
		t.Fatalf("conditional metadata %d", w.Code)
	}
	w = httptest.NewRecorder()
	s.handleLesson(w, r)
	if w.Code != 200 || w.Header().Get("Cache-Control") != "no-store" || w.Header().Get("ETag") != "" {
		t.Fatalf("assembled %d %v", w.Code, w.Header())
	}
}
