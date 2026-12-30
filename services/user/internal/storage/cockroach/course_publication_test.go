package cockroach_test

import (
	"os"
	"testing"

	"github.com/google/uuid"

	"typefast/services/user/internal/apperr"
	"typefast/services/user/internal/storage/cockroach"
)

func TestCourseAvailableImmediatelyAfterPublication(t *testing.T) {
	_, _, pool := setup(t)
	ctx := t.Context()
	id := "fresh-" + uuid.NewString()
	store, err := cockroach.NewWithEdition(ctx, os.Getenv("COCKROACH_URL"), id)
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()

	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)
	for _, stmt := range []string{
		`INSERT INTO course_editions (edition_id,course_version,title,status)
		 VALUES ($1,4,'Fresh','published')`,
		`INSERT INTO chapters (edition_id,position,title,difficulty,case_sensitive,focus,tips)
		 VALUES ($1,1,'Home',1,false,'home','[]'::jsonb)`,
		`INSERT INTO levels (edition_id,chapter_position,level_position,level_key,name,min_wpm,max_mistakes)
		 VALUES ($1,1,1,'c1l1','Keys',14,5)`,
	} {
		if _, err := tx.Exec(ctx, stmt, id); err != nil {
			t.Fatal(err)
		}
	}
	if err := tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	edition, err := store.CurrentEdition(ctx)
	if err != nil || edition.ID != id || len(edition.Chapters) != 1 {
		t.Fatalf("edition: %+v %v", edition, err)
	}
	lesson, err := store.Lesson(ctx, id, "c1l1")
	if err != nil || lesson.Name != "Keys" {
		t.Fatalf("lesson: %+v %v", lesson, err)
	}
	_, err = store.Lesson(ctx, id, "c1l2")
	if !apperr.IsKind(err, apperr.KindNotFound) {
		t.Fatalf("missing lesson: %v", err)
	}
}
