# Running Rugo across replicas

![Rugo request path, replica responsibilities and shared services](horizontal-scaling.svg)

The API defaults to one process with local limits. The diagram shows the
multi-replica configuration. Changing `REPLICA_COUNT` tells the API how to
divide fallback budgets. It does not provision machines, create a load
balancer or change Railway settings.

## What happens after a lesson

1. The browser persists a completion ID before sending the clear. A 429
   supplies `Retry-After` in whole seconds. Retrying the same ID on another
   replica preserves the original award.
2. Every process verifies the same signing key. Redis checks the shared
   budgets using its own clock. A Lua operation updates one expiring
   bucket atomically. Each route, account and login budget is independent.
   An earlier bucket can still consume a token when a later one denies.
3. CockroachDB commits progress. The next league request reads the current
   UTC-day totals and ordered scores. PostgreSQL filters public opt-ins.
   The API joins identical pending page requests for 1 ms (up to 32 ms on busy first pages),
   then admits one page per group to the database queue. Callers can still
   join while the group waits for a connection. The group closes before
   the first score query. No completed score page or
   personalized board is retained. Separate pages and stores do not form
   a single point-in-time snapshot during simultaneous edits.
4. Every API caches up to 128 published lesson inputs for an hour and the
   current edition for a minute. Publish changed prompts under a new edition
   ID. Generated rounds use `no-store`. Edition metadata supports ETags.

### Grouping personal totals under contention

With an idle CockroachDB connection, the API reads one learner by primary
key. If the pool is occupied, up to 64 waiting readers on the same UTC day
can share a checkout. The first reader starts acquisition immediately.
The group closes before SQL begins. A new request after a save cannot join
a query that already took its snapshot. Each caller receives only the row
for its verified user ID. Missing scores return zero and SQL failures
propagate to the whole group.

Canceling the first request leaves the others running. Canceling the final
one cancels the lookup. A grouped lookup has a three-second deadline and
reports `league_busy` on timeout. Replicas share no local result cache.

## Simultaneous classroom saves

One shared school address can now submit a burst of 40 authorized completions
and request 40 standings. Only the burst changes on league reads. A separate
80-request address allowance before token verification includes rejected
traffic. Both address buckets are independent of the existing verified
account limit of 10 saves, replenished at one every two seconds. A browser
retrying one ID still consumes tokens.

These values allow a 30-learner class to finish together with room for ten
additional saves. Sustained writes on one address are limited to two per
second. An earlier guard can consume a token even when a later one denies
the request. Login, public profiles and imports keep their existing limits.

During a Redis outage each process keeps stricter local budgets. With a
divisor of seven a cold local bucket admits five verified saves per address
and one per account. The client should honor `Retry-After` and reuse the
same completion ID. Confirm trusted proxy settings before deployment.
An entire installation appearing as a single address can still be throttled.

## Reading a long public leaderboard

A page that needs names or avatars asks for at most 128 scores. A personal
standing starts with up to 768 scores and asks PostgreSQL only for eligible
account IDs. Once there is a cursor, rank-only queries use up to 3,072 IDs
per trip. The cursor remains the final raw score, including a hidden one.
A fully hidden page can therefore advance without adding anyone to the rank.

A daily score is unique per account. If the learner is absent from a
page's eligible set, its size is the exact number of ranks to add. Only
the page containing the viewer needs an ordered walk to find their
position. The IDs come from a fresh visibility query for each page.
The larger window trades more work in a single checkout for fewer trips
at depth. Watch the lease histogram under simultaneous deep requests.

## When most scores are private

If a full first score page yields fewer than 20 eligible accounts,
PostgreSQL checks up to 129 public opt-ins across the whole service.
At most 128 means the list is complete. CockroachDB reads that UTC day's
scores for those accounts in the usual order. PostgreSQL checks consent
again before the service counts ranks or returns names. A withdrawal
between the two identity reads therefore takes effect on the same request.

At 129 the list might be incomplete. The service keeps the original page
and follows the ordered cursor. A large population of inactive public
accounts can still make a private-heavy day expensive. See the
[checkout metrics](observability.md#where-learning-requests-wait).

## Rollout checklist

1. Back up PostgreSQL. Run `/app/migrate up` once for the outbox lease and
   `0011_public_league_members.sql`. This index builds concurrently. If interrupted,
   check for an invalid index before retrying. Confirm the CockroachDB course and
   progress schema are current. Keep `AUTO_MIGRATE=false` and
   `LEARNING_AUTO_MIGRATE=false` on every API.
2. Supply the same database URLs, JWT private key, key ID, issuer, audience,
   outbox encryption key and cookie settings to every process. Use existing
   production keys. Reject ephemeral keys during a multi-replica boot.
3. Allocate a dedicated Redis with `noeviction` on private networking.
   Use TLS and credentials on managed hosts. Set `REDIS_URL`,
   `RATE_LIMIT_ENABLED=true`, `RATE_LIMIT_BACKEND=redis` and
   `REVOCATION_BUS=redis`. Choose a per-environment revocation channel.
   Limit keys use a fixed namespace. Separate Redis databases or deployments
   isolate environments, while changing the channel alone only isolates events.
4. Set `REPLICA_COUNT` to peak simultaneous processes including rollouts.
   For **each** database, subtract capacity reserved for administration,
   migration and other clients from its connection allowance. Divide by
   that peak and round down. With 60 connections and 12 reserved, four
   simultaneous processes can use at most 12 each. Set
   `POSTGRES_MAX_CONNS` and `LEARNING_MAX_CONNS` independently.
   Use a direct or session-pooled PostgreSQL connection for advisory locks.
5. Trust only a controlled proxy that replaces forwarded IPs. Follow the
   [edge IP instructions](user-service.md) for Railway. Check that two
   clients have distinct addresses and cannot choose their own. Users
   behind one NAT still share route limits. No session affinity is required.
6. Start with one new instance and shared limits. Drain legacy workers
   before increasing the count. Allow at least 55 seconds for graceful
   termination. Route traffic only after `/readyz` succeeds. It checks both
   configured databases within two seconds. Use `/healthz` for liveness.
7. Scrape each private metrics listener separately. Connect an Alertmanager
   destination for external notifications and test it in staging. Verify
   login, refresh, replay, rank, privacy changes and ban propagation across
   instances before adding more capacity. Watch [scaling signals](observability.md#horizontal-scaling-dashboard)
   and repeat the [capacity experiment](../tests-docs/horizontal-scaling.md)
   with production-like CPU, network, cardinality and SQL limits.

## When something fails

| Symptom | Behavior and action |
| --- | --- |
| Redis unavailable or out of memory | The limiter logs a warning, uses separate local budgets and lets a single request probe on traffic after 100 ms. The delay doubles on failure up to one second. Check memory and connectivity. Each process divides rate and burst by the peak count with a minimum burst of one. |
| Protection changes during recovery | Local and Redis counters are independent. A transition can allow an extra burst. A Redis restart clears its counters. Confirm that fallback events stop and revocation broadcasts resume. |
| Revocation message missed | PostgreSQL remains authoritative. Each process refreshes on the configured interval, five seconds by default. |
| Slow mail or a failed worker | Workers claim one message for 60 seconds, with a 35-second send deadline. Only the live claim can acknowledge it. A crash after SMTP acceptance can still lead to duplicate mail. Inspect pending and expired rows. |
| Simultaneous retention ticks | One worker holds a PostgreSQL advisory lock on the same connection it uses to delete expired rows. Other workers skip that sweep. |
| SQL pool waits, rising latency or errors | Pause expansion. Check CPU, connection headroom and number of league pages before raising any pool cap. More API processes share the same database capacity. |

To roll back, drain excess replicas first. Return to one healthy API before
enabling local-only limits. Keep the additive claim column during a binary
rollback and allow active leases to drain. Keep the existing keys and
database URLs. No identity-provider migration is required.

## Deployment roles

`APP_ROLE` defaults to `monolith`. It serves all routes and runs the existing
mail and retention workers. Neither Compose nor Railway needs a new variable.

In a split deployment route `/v1/courses/` to `APP_ROLE=courses` and other
public API routes to `APP_ROLE=core`. Core excludes course delivery and keeps
all existing identity, learning, signing and worker requirements. Courses
only mounts the public reader and probes. It checks the published edition
at startup and needs a separate read-only `LEARNING_DATABASE_URL`, with
SELECT on course_editions, chapters, levels and level_examples. Do not pass
it the identity database, signing keys, SMTP or outbox credentials. Both
roles keep the same CORS, rate limits, proxy trust, health and metrics
contract. Change routing and roles together.

## How a save uses one connection

A completion attempt sends two batches over one CockroachDB connection.
The first starts a serializable transaction and checks the edition,
previous clear and completion ID. If validation fails the API rolls back
before releasing the connection. The second batch updates the level, UTC
rollup and activity day and commits. A replay reads the existing level
and commits without any increments.

The level row can arrive before the daily update fails. The API waits
for the final batch result before reporting XP. A serialization conflict
restarts both batches after releasing the connection. If the commit
response is lost, the browser retries the original ID on any API.
