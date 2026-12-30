# What happens after a lesson

A learner finishes a typing lesson, closes the tab and comes back on
another device. Three things should be true. The clear survives. Replaying
the same request earns no extra XP. The learner's name appears in the
daily competition only with permission.

Those guarantees explain why Rugo treats saving a result and displaying
a rank as separate operations. They also explain why adding more web
servers did little to solve our first capacity problem.

## One clear, two responses

```mermaid
flowchart TD
    B["Browser stores a completion ID"] --> A["Any API replica"]
    A --> R{"Address and account limits"}
    R -->|Allowed| T["One serializable transaction in CockroachDB"]
    R -->|Busy| W["Keep the ID and retry after the cooldown"]
    W --> A
    T -->|Commit acknowledged| C["Show the lesson as saved"]
    T -->|Response lost| W2["Retry the same ID on any replica"]
    W2 --> A
    C --> P["Read personal totals and current profile"]
    P -->|Private or no score| S["Show only personal progress"]
    P -->|Competing| Q["Read ordered scores and check current consent"]
    Q -->|Success| L["Show today's rank"]
    Q -->|Busy| F["Keep the save visible and check standings later"]
```

The ID identifies an attempt. A learner can deliberately replay a level
with a new ID. That adds a lesson and time spent. Only the first clear of
the level earns the 20 XP award. Reusing the original ID after a network
failure adds neither.

The first SQL batch begins the transaction, validates the published level,
checks for a previous clear and claims the attempt ID. The second updates
the level, daily totals and activity day, then commits. Two batches still
form one transaction. A late error on the daily update must undo the
earlier claim. A serialization conflict retries the transaction. A lost
response retries the HTTP request with the same ID.

[The rollback test](../../services/user/internal/storage/cockroach/completion_batch_test.go)
forces a failure after the level update. [The failover test](../../tests/int/user/replicas_test.go)
drops the response after the first API finishes, then retries on a second
API. The database records one attempt, one lesson, 20 XP and 26 seconds.

## Why a score index cannot answer the whole question

Imagine four scores in the order returned by CockroachDB. Ties resolve
by best speed, XP and finally account ID. PostgreSQL owns visibility.

| Learner | Lessons | Best WPM | Public and opted in | Visible place |
| --- | ---: | ---: | --- | ---: |
| Lee | 9 | 62 | No | — |
| Kim | 7 | 51 | Yes | 1 |
| Ari | 7 | 48 | No | — |
| Sam | 6 | 59 | Yes | 2 |

Sam has three scores ahead and only one eligible competitor ahead.
Counting rows in the score index would put Sam fourth. Counting eligible
rows puts Sam second. A profile withdrawal can change Sam's rank without
a single lesson being saved.

The lesson result needs Sam's place. The Leagues page also needs names
and pictures for the top 20. Rugo reads membership IDs for a personal
standing and fetches display fields only when it needs to show people.
A private learner can skip the ranking query on the result screen.

When the first page contains very few visible scores, the API can ask
PostgreSQL for up to 129 eligible IDs. If it returns 128, the service has
the complete set. If it returns 129, more may exist. In that case the
service continues the ordered scan. Using a truncated set could assign a
plausible but wrong rank.

## Why an extra queue made things worse

Each API in the two-replica test had two connections to the learning
database. Hundreds of requests could be alive while only two operations
per process used SQL. A request waiting for a connection already costs
the learner time. A second queue can add even more delay.

Our first guard refused 2,577 league reads over the API processes'
lifetimes. We had limited even the cheap lookup of a single score.
Removing that lookup from the guard helped, but identical page requests
were still waiting separately for the same database work.

The useful boundary was the instant the score query started. Until then,
a second learner can join a pending read for the same day, cursor and
projection. After that instant a learner may have committed a new score
which the query cannot see. That learner gets a new read. A completed
page never becomes a cache entry. Separate queries across the two
databases can still observe concurrent changes at different times.

## Reading the capacity result

In a 90-second result-screen test, 1,250 simulated learners completed
15,976 HTTP requests. That is about 178 requests per second. Each lesson
cycle includes several requests and time spent typing. The generator
waits for responses before continuing, so slow replies reduce new work.

At exactly one cycle per 30 seconds, 1,250 learners would offer about
41.7 saves per second. Four learning connections supply four connection
seconds per second. At that rate a cycle has **96 ms of combined database
hold time** before all four connections are occupied on average. A single
surviving replica would have just 48 ms. These budgets include every
learning query, with the cost of shared queries divided across callers.

The measured p95 of 459 ms includes time in queues, network calls and
other processing. It cannot be substituted for connection hold time.
The test passed, with little latency margin. It did not establish the
maximum number of users the service can support during a failure.

[Experiment history and measurements →](07-protecting-saves.md) · [Scaling Rugo](README.md)
