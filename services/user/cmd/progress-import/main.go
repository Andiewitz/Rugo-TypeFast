// Command progress-import copies every account's progress from PostgreSQL
// into the learning database (CockroachDB), then verifies each account.
//
// It is a one-off cutover tool, safe to run twice: the copy writes exact
// values (never adds), so a second run lands the same rows and the verify
// still passes. Run it before LEARNING_DATABASE_URL is set in production,
// and again after any rollback window to carry back the completions made
// on the learning database (see docs/plans/2026-12-15-cockroachdb-course-progress.md,
// Rollout and rollback). The PostgreSQL tables are never written here.
//
//	SOURCE_DATABASE_URL=postgres://... TARGET_DATABASE_URL=postgres://... \
//	  go run ./cmd/progress-import [-user <uuid>] [-dry-run]
package main

import (
	"context"
	"flag"
	"fmt"
	"os"
	"time"

	"github.com/google/uuid"

	"typefast/services/user/internal/progress"
	"typefast/services/user/internal/storage/cockroach"
	"typefast/services/user/internal/storage/postgres"
)

func main() {
	if err := run(os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, "progress-import:", err)
		os.Exit(1)
	}
}

func run(args []string) error {
	flags := flag.NewFlagSet("progress-import", flag.ContinueOnError)
	onlyUser := flags.String("user", "", "copy and verify only this account id")
	dryRun := flags.Bool("dry-run", false, "read and compare counts without writing")
	edition := flags.String("edition", "typing-v4", "target course edition")
	if err := flags.Parse(args); err != nil {
		return err
	}

	sourceURL := os.Getenv("SOURCE_DATABASE_URL")
	if sourceURL == "" {
		sourceURL = os.Getenv("DATABASE_URL")
	}
	targetURL := os.Getenv("TARGET_DATABASE_URL")
	if targetURL == "" {
		targetURL = os.Getenv("LEARNING_DATABASE_URL")
	}
	if sourceURL == "" {
		return fmt.Errorf("SOURCE_DATABASE_URL is required (the PostgreSQL progress database)")
	}
	if targetURL == "" {
		return fmt.Errorf("TARGET_DATABASE_URL is required (the CockroachDB learning database)")
	}
	if sourceURL == targetURL {
		return fmt.Errorf("source and target URLs are the same; refusing to copy a database onto itself")
	}

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Minute)
	defer cancel()

	source, err := postgres.New(ctx, sourceURL)
	if err != nil {
		return fmt.Errorf("open source: %w", err)
	}
	defer source.Close()
	if err := source.Ping(ctx); err != nil {
		return fmt.Errorf("ping source: %w", err)
	}

	target, err := cockroach.NewWithEdition(ctx, targetURL, *edition)
	if err != nil {
		return fmt.Errorf("open target: %w", err)
	}
	defer target.Close()
	if err := target.Ping(ctx); err != nil {
		return fmt.Errorf("ping target: %w", err)
	}

	var ids []uuid.UUID
	if *onlyUser != "" {
		id, err := uuid.Parse(*onlyUser)
		if err != nil {
			return fmt.Errorf("invalid -user id: %w", err)
		}
		ids = []uuid.UUID{id}
	} else {
		ids, err = source.ProgressAccountIDs(ctx)
		if err != nil {
			return fmt.Errorf("list accounts: %w", err)
		}
	}
	if len(ids) == 0 {
		fmt.Println("no accounts with progress rows; nothing to copy")
		return nil
	}

	at := time.Now().UTC()
	for _, id := range ids {
		account, err := source.StoredAccount(ctx, id)
		if err != nil {
			return fmt.Errorf("read account %s: %w", id, err)
		}
		sourceSummary := progress.Summarize(account.Levels, account.Totals)

		if *dryRun {
			fmt.Printf("dry-run %s: %d levels, %d days, summary %+v\n", id, len(account.Levels), len(account.Daily), sourceSummary)
			continue
		}

		if err := target.StoreAccountCopy(ctx, id, account, at); err != nil {
			return fmt.Errorf("copy account %s: %w", id, err)
		}

		copied, err := target.StoredAccount(ctx, id)
		if err != nil {
			return fmt.Errorf("read back account %s: %w", id, err)
		}
		targetSummary := progress.Summarize(copied.Levels, copied.Totals)
		if !progress.SummariesEqual(sourceSummary, targetSummary) {
			return fmt.Errorf("verify failed for account %s: source %+v, target %+v", id, sourceSummary, targetSummary)
		}
		if len(copied.Daily) != len(account.Daily) {
			return fmt.Errorf("verify failed for account %s: source has %d daily rows, target has %d", id, len(account.Daily), len(copied.Daily))
		}
		fmt.Printf("copied %s: %d levels, %d days, summary %+v\n", id, len(account.Levels), len(account.Daily), targetSummary)
	}
	fmt.Printf("done: %d account(s) copied and verified\n", len(ids))
	return nil
}
