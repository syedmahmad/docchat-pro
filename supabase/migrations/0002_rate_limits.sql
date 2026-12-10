-- Backs lib/rate-limit.ts — a fixed-window rate limiter that reuses this
-- project's own Supabase instead of standing up Upstash/Redis.
-- Safe to re-run: every statement is idempotent.

create table if not exists public.rate_limits (
  key          text        not null,
  window_start timestamptz not null,
  count        int         not null default 1,
  primary key (key, window_start)
);

create index if not exists rate_limits_window_start_idx
  on public.rate_limits (window_start);

-- Buckets requests into fixed windows of p_window_seconds, keyed by p_key
-- (e.g. "upload:<ip>"). Returns true while under p_max_requests for the
-- current window, false once the caller should be rejected with a 429.
-- Opportunistically clears buckets older than an hour so the table doesn't
-- grow unbounded.
create or replace function public.check_rate_limit(
  p_key text,
  p_window_seconds int,
  p_max_requests int
)
returns boolean
language plpgsql
as $$
declare
  v_window_start timestamptz;
  v_count int;
begin
  v_window_start := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);

  insert into public.rate_limits (key, window_start, count)
  values (p_key, v_window_start, 1)
  on conflict (key, window_start)
  do update set count = rate_limits.count + 1
  returning count into v_count;

  delete from public.rate_limits
  where window_start < now() - interval '1 hour';

  return v_count <= p_max_requests;
end;
$$;
