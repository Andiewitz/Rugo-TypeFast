package cockroach

import (
	"context"
	"database/sql"
	"embed"
	"fmt"
	"strings"

	_ "github.com/jackc/pgx/v5/stdlib"
)

//go:embed seeds/*.sql
var seedFiles embed.FS

// SeedTypingV4 loads the checked-in typing-v4 course seed into the
// learning database. The seed uses ON CONFLICT DO NOTHING, so a second
// load is safe: it changes nothing and returns the same counts.
func SeedTypingV4(ctx context.Context, databaseURL string) error {
	text, err := seedFiles.ReadFile("seeds/seed_typing_v4.sql")
	if err != nil {
		return fmt.Errorf("read typing-v4 seed: %w", err)
	}
	db, err := sql.Open("pgx", databaseURL)
	if err != nil {
		return fmt.Errorf("open database: %w", err)
	}
	defer db.Close()
	if err := db.PingContext(ctx); err != nil {
		return fmt.Errorf("ping database: %w", err)
	}
	for i, stmt := range splitStatements(string(text)) {
		if _, err := db.ExecContext(ctx, stmt); err != nil {
			return fmt.Errorf("run seed statement %d: %w", i+1, err)
		}
	}
	return nil
}

// CourseCounts reports the chapter, level, and example counts for one
// edition. It is the verify step for a seed load and for cutover checks.
func CourseCounts(ctx context.Context, databaseURL, editionID string) (chapters, levels, examples int, err error) {
	db, err := sql.Open("pgx", databaseURL)
	if err != nil {
		return 0, 0, 0, fmt.Errorf("open database: %w", err)
	}
	defer db.Close()
	if err := db.QueryRowContext(ctx,
		"SELECT count(*) FROM chapters WHERE edition_id = $1", editionID).Scan(&chapters); err != nil {
		return 0, 0, 0, fmt.Errorf("count chapters: %w", err)
	}
	if err := db.QueryRowContext(ctx,
		"SELECT count(*) FROM levels WHERE edition_id = $1", editionID).Scan(&levels); err != nil {
		return 0, 0, 0, fmt.Errorf("count levels: %w", err)
	}
	if err := db.QueryRowContext(ctx,
		"SELECT count(*) FROM level_examples WHERE edition_id = $1", editionID).Scan(&examples); err != nil {
		return 0, 0, 0, fmt.Errorf("count level examples: %w", err)
	}
	return chapters, levels, examples, nil
}

// splitStatements splits SQL text on semicolons outside string literals.
// Example texts can contain newlines and semicolons, so a naive splitter
// breaks. This is the splitter proven by the Stage 1 seed round-trip test.
func splitStatements(text string) []string {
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
	return stmts
}
