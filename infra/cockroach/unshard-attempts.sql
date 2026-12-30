-- Operator-only reverse rewrite of the primary index. Run after the forward
-- job finishes. Do not remove unrelated splits or drop application data.
ALTER TABLE public.attempts ALTER PRIMARY KEY
    USING COLUMNS (user_id, completion_id);
SHOW CREATE TABLE public.attempts;
SHOW INDEXES FROM public.attempts;
