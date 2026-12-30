# Rehearse an eight-bucket completion ledger

This is an **optional operator procedure** for a multi-node CockroachDB
learning cluster. Neither the application, Helm, Terraform nor the normal
migration path invokes it. Run `tests/deploy/sharding.sh` to test both
directions in a disposable, network-isolated CockroachDB container. The
test replays 1,024 IDs and compares all original row contents after each
rewrite. It ignores application database environment variables.

## Decision

CockroachDB already splits and distributes ranges as data grows. Confirm
a sustained hot range on the attempts primary index with DB Console key
visualization, range QPS, leaseholder CPU and write p99 before intervening.
Time-ordered UUIDv7 accounts signing up together can concentrate writes at
the leading edge. A CPU-bound API, a crowded client pool or a slow daily
rank query needs its own treatment.

The ledger is the first candidate because deduplication always supplies
both key columns. Their hash can select a single bucket. A per-user history
scan will visit all buckets. Preserve the leading user key on the other
progress tables for snapshot reads and the score order on the ranking
index. Keep identity constraints, email uniqueness and revocation state
in one PostgreSQL database.

## Rehearsal and cutover

1. Verify the learning cluster, database and schema with `SELECT current_database()`
   and `SHOW CREATE TABLE public.attempts`. Expect the original unsharded
   (user_id, completion_id) primary key and the deployed progress migrations.
   Confirm ALTER, SPLIT and SCATTER support and privileges on the selected
   service tier. Capture the index list, ranges and representative read
   and write latencies. Back up, verify restore and rehearse on a clone.
2. Allow space for a second index, replication and backfill. Keep other
   schema changes out of this window. Run the Cockroach SQL CLI with the
   operator's private connection configuration and `--set=errexit=true`.
   Feed [the forward SQL](../../infra/cockroach/shard-attempts.sql) via
   standard input. Use separate implicit transactions so the index rewrite
   finishes before numeric bucket splits. Watch schema change jobs to
   completion. A disconnected CLI can leave a job running.
3. Confirm USING HASH, eight buckets and independent ranges. The 24-hour
   split hold expires automatically. SCATTER requests redistribution.
   Inspect actual leaseholders across nodes. More buckets on one node
   provide no additional hardware. Check failed writes, replay an existing
   completion ID, verify unchanged XP and compare p99 against the baseline.
4. If a later statement fails, inspect the current schema and jobs before
   resuming. A failed split does not undo the primary key rewrite. If
   latency, retries or resource use regress, allow the forward job to finish,
   check headroom again and run [the reverse SQL](../../infra/cockroach/unshard-attempts.sql)
   through the same CLI. Verify row contents, constraints and replay again.
   This is a second online index rewrite. It takes time and leaves ordinary
   physical range merging to CockroachDB.
