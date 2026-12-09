-- TikTok video details for the admin Social page (figures live in metrics_daily, source 'tiktok').
create table if not exists public.tiktok_videos (
  id text primary key,
  title text,
  posted_on date,
  share_url text,
  thumb text,
  updated_at timestamptz not null default now()
);
alter table public.tiktok_videos enable row level security;
-- No policies: service role only.

-- TikTok cover links expire after about 6 hours, so the nightly job keeps a copy of each cover.
insert into storage.buckets (id, name, public)
values ('tiktok-covers', 'tiktok-covers', true)
on conflict (id) do nothing;
