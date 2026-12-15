// Command learning-setup prepares the CockroachDB learning database for
// cutover: it applies migrations, loads the typing-v4 course seed, and
// verifies the counts. It is safe to run twice.
//
//	LEARNING_DATABASE_URL=postgres://... go run ./cmd/learning-setup up
//	LEARNING_DATABASE_URL=postgres://... go run ./cmd/learning-setup status
//
// The URL is never printed. For CockroachDB Cloud, copy the connection
// string from the Cloud console (it ends with sslmode=require).
package main

import (
	"context"
	"fmt"
	"os"
	"time"

	"typefast/services/user/internal/storage/cockroach"
)

func main() {
	if err := run(os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, "learning-setup:", err)
		os.Exit(1)
	}
}

func run(args []string) error {
	action := "status"
	if len(args) > 0 {
		action = args[0]
	}
	if action != "up" && action != "status" {
		return fmt.Errorf("usage: learning-setup [up|status]")
	}

	databaseURL := os.Getenv("LEARNING_DATABASE_URL")
	if databaseURL == "" {
		databaseURL = os.Getenv("TARGET_DATABASE_URL")
	}
	if databaseURL == "" {
		return fmt.Errorf("LEARNING_DATABASE_URL is required (the CockroachDB learning database)")
	}

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
	defer cancel()

	switch action {
	case "up":
		if err := cockroach.Up(ctx, databaseURL); err != nil {
			return fmt.Errorf("apply learning migrations: %w", err)
		}
		fmt.Println("learning migrations applied")
		if err := cockroach.SeedTypingV4(ctx, databaseURL); err != nil {
			return fmt.Errorf("load typing-v4 seed: %w", err)
		}
		fmt.Println("typing-v4 seed loaded")
	}

	chapters, levels, examples, err := cockroach.CourseCounts(ctx, databaseURL, cockroach.DefaultEdition)
	if err != nil {
		return err
	}
	fmt.Printf("edition %s: %d chapters, %d levels, %d examples\n", cockroach.DefaultEdition, chapters, levels, examples)
	if action == "up" && (chapters != 13 || levels != 65 || examples != 650) {
		return fmt.Errorf("verify failed: want 13 chapters, 65 levels, 650 examples, got %d/%d/%d", chapters, levels, examples)
	}
	return nil
}
