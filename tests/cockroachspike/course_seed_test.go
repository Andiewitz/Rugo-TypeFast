package main

import (
	"context"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
)

// TestCourseSeedRoundTrip loads the generated seed SQL into a throwaway
// CockroachDB and reads the course back. It checks 13 chapters, 65 levels,
// the pass rules from curriculum.ts, and at least 10 examples per level.
// Skipped unless COCKROACH_URL is set, so the normal suite stays green
// without a CockroachDB instance.
func TestCourseSeedRoundTrip(t *testing.T) {
	url := os.Getenv("COCKROACH_URL")
	if url == "" {
		t.Skip("COCKROACH_URL not set; start a throwaway CockroachDB first")
	}
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, url)
	if err != nil {
		t.Fatalf("connect: %v", err)
	}
	defer pool.Close()

	if _, err := pool.Exec(ctx, `
		DROP TABLE IF EXISTS level_examples;
		DROP TABLE IF EXISTS levels;
		DROP TABLE IF EXISTS chapters;
		DROP TABLE IF EXISTS course_editions;`); err != nil {
		t.Fatalf("drop: %v", err)
	}

	migrationsDir := filepath.Join("..", "..", "services", "user", "internal", "storage", "cockroach", "migrations")
	upSQL, err := os.ReadFile(filepath.Join(migrationsDir, "0001_course.sql"))
	if err != nil {
		t.Fatalf("read migration: %v", err)
	}
	// Strip goose annotations; run the Up statements one by one. (The
	// '-- +goose Up' line must not reach the server: CockroachDB parses
	// the whole batch and chokes on the comment's placement in v26.4.)
	var stmts []string
	var cur strings.Builder
	flush := func() {
		if s := strings.TrimSpace(cur.String()); s != "" {
			stmts = append(stmts, s)
		}
		cur.Reset()
	}
	for _, line := range strings.Split(string(upSQL), "\n") {
		trimmed := strings.TrimSpace(line)
		if strings.HasPrefix(trimmed, "-- +goose") {
			if strings.Contains(trimmed, "Down") {
				flush()
				break
			}
			continue
		}
		if strings.HasSuffix(trimmed, ";") {
			cur.WriteString(line + "\n")
			flush()
			continue
		}
		cur.WriteString(line + "\n")
	}
	flush()
	for i, stmt := range stmts {
		if _, err := pool.Exec(ctx, stmt); err != nil {
			t.Fatalf("run migration statement %d: %v\n%s", i+1, err, stmt)
		}
	}

	seedSQL, err := os.ReadFile(filepath.Join("..", "..", "services", "user", "internal", "storage", "cockroach", "seeds", "seed_typing_v4.sql"))
	if err != nil {
		t.Fatalf("read seed: %v", err)
	}
	runStatements := func(label, text string) {
		// Split on ';' at end of line, outside string literals. Example
		// texts can contain newlines, so a naive line splitter breaks.
		var stmts []string
		var cur strings.Builder
		inStr := false
		for i := 0; i < len(text); i++ {
			ch := text[i]
			if inStr {
				cur.WriteByte(ch)
				if ch == '\'' {
					if i+1 < len(text) && text[i+1] == '\'' {
						cur.WriteByte(text[i+1])
						i++
					} else {
						inStr = false
					}
				}
				continue
			}
			if ch == '\'' {
				inStr = true
				cur.WriteByte(ch)
				continue
			}
			if ch == ';' {
				cur.WriteByte(ch)
				if s := strings.TrimSpace(cur.String()); s != "" {
					stmts = append(stmts, s)
				}
				cur.Reset()
				continue
			}
			cur.WriteByte(ch)
		}
		if s := strings.TrimSpace(cur.String()); s != "" {
			stmts = append(stmts, s)
		}
		for i, stmt := range stmts {
			if _, err := pool.Exec(ctx, stmt); err != nil {
				t.Fatalf("%s statement %d: %v\n%s", label, i+1, err, stmt)
			}
		}
	}
	// Idempotent: a second load must not error or duplicate rows.
	runStatements("seed run 1", string(seedSQL))
	runStatements("seed run 2", string(seedSQL))

	count := func(query string, args ...any) int {
		var v int
		if err := pool.QueryRow(ctx, query, args...).Scan(&v); err != nil {
			t.Fatalf("count %q: %v", query, err)
		}
		return v
	}
	if got := count("SELECT count(*) FROM chapters WHERE edition_id='typing-v4'"); got != 13 {
		t.Errorf("chapters = %d, want 13", got)
	}
	if got := count("SELECT count(*) FROM levels WHERE edition_id='typing-v4'"); got != 65 {
		t.Errorf("levels = %d, want 65", got)
	}
	if got := count("SELECT count(*) FROM level_examples WHERE edition_id='typing-v4'"); got != 650 {
		t.Errorf("examples = %d, want 650", got)
	}
	if got := count("SELECT count(*) FROM course_editions WHERE edition_id='typing-v4' AND status='published' AND course_version=4"); got != 1 {
		t.Errorf("published typing-v4 edition rows = %d, want 1", got)
	}
	if got := count("SELECT count(*) FROM (SELECT level_key FROM levels WHERE edition_id='typing-v4' GROUP BY level_key HAVING count(*) > 1) dups"); got != 0 {
		t.Errorf("duplicate level_keys = %d, want 0", got)
	}

	// Pass rules must equal curriculum.ts for every level:
	// minWpm = min(30, 12 + difficulty*2 + levelIndex),
	// maxMistakes = difficulty<=2 ? 5 : difficulty<=5 ? 4 : 3.
	rows, err := pool.Query(ctx, `
		SELECT l.chapter_position, l.level_position, c.difficulty, l.min_wpm, l.max_mistakes
		FROM levels l JOIN chapters c
		  ON c.edition_id = l.edition_id AND c.position = l.chapter_position
		WHERE l.edition_id = 'typing-v4'
		ORDER BY l.chapter_position, l.level_position`)
	if err != nil {
		t.Fatalf("query levels: %v", err)
	}
	defer rows.Close()
	checked := 0
	for rows.Next() {
		var chapterPos, levelPos, difficulty, minWpm, maxMistakes int
		if err := rows.Scan(&chapterPos, &levelPos, &difficulty, &minWpm, &maxMistakes); err != nil {
			t.Fatalf("scan level: %v", err)
		}
		wantMin := 12 + difficulty*2 + (levelPos - 1)
		if wantMin > 30 {
			wantMin = 30
		}
		wantMax := 4
		switch {
		case difficulty <= 2:
			wantMax = 5
		case difficulty <= 5:
			wantMax = 4
		default:
			wantMax = 3
		}
		if minWpm != wantMin || maxMistakes != wantMax {
			t.Errorf("c%dl%d: min_wpm=%d max_mistakes=%d, want %d/%d", chapterPos, levelPos, minWpm, maxMistakes, wantMin, wantMax)
		}
		checked++
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("iterate levels: %v", err)
	}
	if checked != 65 {
		t.Errorf("checked levels = %d, want 65", checked)
	}

	// Every level has at least 10 distinct examples.
	if got := count(`SELECT count(*) FROM (
		SELECT l.level_key FROM levels l
		LEFT JOIN level_examples e
		  ON e.edition_id = l.edition_id
		 AND e.chapter_position = l.chapter_position
		 AND e.level_position = l.level_position
		WHERE l.edition_id = 'typing-v4'
		GROUP BY l.level_key
		HAVING count(DISTINCT e.text) < 10) sparse`); got != 0 {
		t.Errorf("levels with fewer than 10 distinct examples = %d, want 0", got)
	}

	// Spot-check the first and last level names and texts.
	var firstName string
	if err := pool.QueryRow(ctx, "SELECT name FROM levels WHERE edition_id='typing-v4' AND level_key='c1l1'").Scan(&firstName); err != nil {
		t.Fatalf("c1l1 name: %v", err)
	}
	if firstName != "Home row: A to G" {
		t.Errorf("c1l1 name = %q, want %q", firstName, "Home row: A to G")
	}
	var texts []string
	rows2, err := pool.Query(ctx, "SELECT text FROM level_examples WHERE edition_id='typing-v4' AND chapter_position=1 AND level_position=1 ORDER BY example_position")
	if err != nil {
		t.Fatalf("query c1l1 examples: %v", err)
	}
	defer rows2.Close()
	for rows2.Next() {
		var text string
		if err := rows2.Scan(&text); err != nil {
			t.Fatalf("scan example: %v", err)
		}
		texts = append(texts, text)
	}
	sort.Strings(texts)
	if len(texts) != 10 || texts[0] != "aaa sss ddd fff ggg" {
		t.Errorf("c1l1 examples = %v, want 10 starting with %q", texts, "aaa sss ddd fff ggg")
	}

	// Foreign keys hold: every example's level exists.
	if got := count(`SELECT count(*) FROM level_examples e
		LEFT JOIN levels l ON l.edition_id=e.edition_id AND l.chapter_position=e.chapter_position AND l.level_position=e.level_position
		WHERE l.level_key IS NULL`); got != 0 {
		t.Errorf("orphan examples = %d, want 0", got)
	}
}
