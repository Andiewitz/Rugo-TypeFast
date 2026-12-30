package httpapi

import (
	"context"
	"net/http/httptest"
	"testing"

	"typefast/services/user/internal/config"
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

func TestHTTPRoles(t *testing.T) {
	ok := probe(func(context.Context) error { return nil })
	for _, role := range []string{"", config.RoleMonolith, config.RoleCore, config.RoleCourses} {
		t.Run(role, func(t *testing.T) {
			cfg := config.Config{Role: role, AppOrigin: "https://rugo.example", CookieSecure: true}
			s := &Server{config: cfg, courses: published{}, pinger: ok, limiter: newLimiter(false), logger: discardLogger()}
			courseCode, privateCode := 200, 401
			switch role {
			case config.RoleCourses:
				s = NewCourses(cfg, discardLogger(), ok, nil, published{})
				privateCode = 404
			case config.RoleCore:
				courseCode = 404
			}
			handler := s.Routes()
			for path, want := range map[string]int{"/healthz": 200, "/readyz": 200, "/metrics": 404,
				"/v1/courses/current": courseCode, "/v1/courses/sample/lessons/one": courseCode,
				"/v1/account": privateCode, "/v1/progress": privateCode, "/v1/leagues/daily": privateCode,
			} {
				r := httptest.NewRequest("GET", path, nil)
				r.Header.Set("Origin", cfg.AppOrigin)
				w := httptest.NewRecorder()
				handler.ServeHTTP(w, r)
				if w.Code != want || w.Header().Get("Access-Control-Allow-Origin") != cfg.AppOrigin || w.Header().Get("Strict-Transport-Security") == "" {
					t.Fatalf("%s got %d want %d headers %v", path, w.Code, want, w.Header())
				}
			}
		})
	}
}
