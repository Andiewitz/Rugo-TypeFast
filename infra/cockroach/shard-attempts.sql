-- Operator-only, outside goose. Run with the Cockroach SQL CLI, one
-- statement per transaction. Requires a tested backup and rewrite headroom.
-- Preserve the replay key. Every insert supplies both hash inputs.
ALTER TABLE public.attempts ALTER PRIMARY KEY
    USING COLUMNS (user_id, completion_id) USING HASH WITH BUCKET_COUNT = 8;

-- Keep splits long enough to observe a full traffic cycle. CockroachDB
-- can merge cold ranges after the hold expires. The hash key persists.
ALTER TABLE public.attempts SPLIT AT
    SELECT i FROM generate_series(1, 7) AS buckets(i)
    WITH EXPIRATION '24h';
ALTER TABLE public.attempts SCATTER;
SHOW CREATE TABLE public.attempts;
SHOW RANGES FROM TABLE public.attempts;
