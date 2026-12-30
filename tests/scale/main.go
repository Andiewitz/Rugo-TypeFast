// Command scale is an ephemeral loopback load balancer and fixture creator.
// The only upstreams are the API processes started by lab.sh.
package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"log"
	"log/slog"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"strconv"
	"sync/atomic"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"typefast/services/user/internal/config"
	"typefast/services/user/internal/session"
	"typefast/services/user/internal/storage/postgres"
)

func check(err error) {
	if err != nil {
		log.Fatal(err)
	}
}

func main() {
	replicas := flag.Int("replicas", 1, "API process count")
	learners := flag.Int("learners", 25, "Number of unique accounts")
	expected := 0
	flag.Func("verify", "Reconcile fixed-rate attempts instead of seeding or serving", func(value string) error {
		n, err := strconv.Atoi(value)
		if err != nil || n <= 0 || n > 1800000 {
			return fmt.Errorf("invalid expected attempt count")
		}
		expected = n
		return nil
	})
	flag.Parse()
	if flag.NArg() != 0 {
		log.Fatal("unexpected arguments")
	}
	cfg, err := config.Load()
	check(err)
	if cfg.Env != "test" || cfg.DatabaseURL != "postgres://postgres@127.0.0.1:15532/scale_test?sslmode=disable" ||
		cfg.LearningDatabaseURL != "postgres://root@127.0.0.1:26557/defaultdb?sslmode=disable" ||
		cfg.RedisURL != "redis://127.0.0.1:16389/0" || cfg.JWTKeyIsRandom ||
		*learners < 1 || *learners > 65535 || (*replicas != 1 && *replicas != 2 && *replicas != 4) {
		log.Fatal("requires the isolated capacity lab")
	}
	prepare(cfg, *learners, expected)
	if expected > 0 {
		return
	}
	var round atomic.Uint64
	proxies := make([]*httputil.ReverseProxy, *replicas)
	for i := range proxies {
		target, err := url.Parse(fmt.Sprintf("http://127.0.0.1:%d", 15801+i))
		check(err)
		proxies[i] = httputil.NewSingleHostReverseProxy(target)
	}
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.MaxIdleConns = 512
	transport.MaxIdleConnsPerHost = 128
	for _, proxy := range proxies {
		proxy.Transport = transport
	}
	// Assign each synthetic learner a distinct test network address. Only the
	// dedicated proxy is trusted by these test API processes.
	mux := http.NewServeMux()
	mux.HandleFunc("/v1/", func(w http.ResponseWriter, r *http.Request) {
		id, err := strconv.Atoi(r.Header.Get("X-Lab-User"))
		if err != nil || id < 1 || id > *learners {
			http.Error(w, "unknown fixture", 400)
			return
		}
		r.Header.Del("X-Forwarded-For")
		r.Header.Del("X-Real-IP")
		r.Header.Del("X-Lab-User")
		r.RemoteAddr = fmt.Sprintf("10.%d.%d.%d:1234", (id>>16)&255, (id>>8)&255, id&255)
		proxies[(round.Add(1)-1)%uint64(*replicas)].ServeHTTP(w, r)
	})
	mux.HandleFunc("GET /readyz", func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(http.StatusOK) })
	srv := http.Server{Addr: "127.0.0.1:15800", Handler: mux, ReadHeaderTimeout: 5 * time.Second}
	check(srv.ListenAndServe())
}

func prepare(cfg config.Config, count, expected int) {
	ctx := context.Background()
	pg, err := pgxpool.New(ctx, cfg.DatabaseURL)
	check(err)
	defer pg.Close()
	cr, err := pgxpool.New(ctx, cfg.LearningDatabaseURL)
	check(err)
	defer cr.Close()
	// Verify BOTH stores before modifying either. A port collision or local
	// tunnel must never turn a development database into a load fixture.
	for _, db := range []*pgxpool.Pool{pg, cr} {
		var ready bool
		check(db.QueryRow(ctx, "SELECT count(*) = 0 FROM rugo_disposable_capacity_lab").Scan(&ready))
		if !ready {
			log.Fatal("missing isolated capacity lab marker")
		}
	}
	if expected > 0 {
		report, err := reconcile(ctx, pg, cr, count, expected)
		check(err)
		check(json.NewEncoder(os.Stdout).Encode(report))
		if !report.passed() {
			os.Exit(99)
		}
		return
	}
	// Every comparison starts with the same empty score tables.
	_, err = cr.Exec(ctx, "TRUNCATE TABLE level_progress,progress_daily,attempts,carried_totals,activity_days")
	check(err)
	_, err = pg.Exec(ctx, "TRUNCATE TABLE users CASCADE")
	check(err)
	store, err := postgres.New(ctx, cfg.DatabaseURL)
	check(err)
	defer store.Close()
	mgr, err := session.NewTokenManager(cfg.JWTPrivateKey, cfg.JWTKeyID, cfg.JWTIssuer, cfg.JWTAudience, cfg.AccessTTL)
	check(err)
	service := session.NewService(store, mgr, cfg.RefreshTTL, store, slog.Default())
	_, err = pg.Exec(ctx, `INSERT INTO users (id,email,password_hash,status,display_name,email_verified_at)
 SELECT gen_random_uuid(), 'lab'||n||'@example.invalid','disabled','active','lab'||n,now()
 FROM generate_series(1,$1::int) n`, count)
	check(err)
	_, err = pg.Exec(ctx, `INSERT INTO user_roles (user_id,role_id) SELECT u.id,r.id FROM users u,roles r WHERE r.name='user'`)
	check(err)
	_, err = pg.Exec(ctx, `INSERT INTO profiles (user_id,handle,display_name,visibility,show_on_leaderboard)
 SELECT id,display_name,display_name,'public',true FROM users`)
	check(err)
	rows, err := pg.Query(ctx, "SELECT id FROM users ORDER BY substring(display_name from 4)::int")
	check(err)
	defer rows.Close()
	type fixture struct{ Access, Refresh string }
	fixtures := make([]fixture, 0, count)
	for rows.Next() {
		var id uuid.UUID
		check(rows.Scan(&id))
		tokens, err := service.Create(ctx, id, []string{"user"}, []string{"progress.read", "progress.write", "profile.read"}, "lab", "127.0.0.1")
		check(err)
		fixtures = append(fixtures, fixture{tokens.AccessToken, tokens.RefreshToken})
	}
	check(rows.Err())
	check(json.NewEncoder(os.Stdout).Encode(fixtures))
}
