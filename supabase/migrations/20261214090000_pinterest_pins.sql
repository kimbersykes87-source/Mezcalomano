-- Pinterest Pin details for the admin Social page (figures live in metrics_daily, sources 'pinterest' and 'pinterest_daily').
create table if not exists public.pinterest_pins (
  id text primary key,
  title text,
  posted_on date,
  link text,
  media_type text,
  thumb text,
  updated_at timestamptz not null default now()
);
alter table public.pinterest_pins enable row level security;
-- No policies: service role only.
