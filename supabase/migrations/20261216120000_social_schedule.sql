-- Our own social scheduler (admin.mezcalomano.com/schedule).
-- One row per post per platform. Kimber plans, Siona signs off the copy, Kimber confirms;
-- /api/cron/publish posts confirmed rows when they are due (pg_cron calls it every 5 minutes).
-- route 'api' = the site posts it; 'browser' = Claude schedules it in the platform's own scheduler
-- (TikTok until the Business app may publish, Pinterest until Standard access).

create table if not exists public.social_posts (
  id uuid primary key default gen_random_uuid(),
  scheduled_at timestamptz not null,
  platform text not null check (platform in ('instagram', 'tiktok', 'pinterest')),
  format text not null check (format in ('reel', 'carousel', 'image', 'video', 'pin_image', 'pin_video')),
  campaign text,
  title text not null,
  caption text not null default '',
  media jsonb not null default '[]'::jsonb,      -- public URLs, in order (carousel slides)
  cover_url text,
  link text,                                      -- Pinterest destination link
  board text,                                     -- Pinterest board name
  alt_text text,
  route text not null default 'api' check (route in ('api', 'browser')),
  status text not null default 'waiting'
    check (status in ('waiting', 'preparing', 'publishing', 'published', 'scheduled_in_app', 'failed', 'cancelled')),
  siona_ok_at timestamptz,
  confirmed_at timestamptz,
  container_id text,                              -- IG container / TikTok publish id / Pinterest media id
  external_id text,
  permalink text,
  published_at timestamptz,
  error text,
  attempts int not null default 0,
  notes text,
  source_ref text,                                -- e.g. schedule sheet row
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists social_posts_due on public.social_posts (status, scheduled_at);

create table if not exists public.social_post_log (
  id bigserial primary key,
  post_id uuid references public.social_posts (id) on delete cascade,
  at timestamptz not null default now(),
  who text not null,
  action text not null,
  detail text
);
create index if not exists social_post_log_post on public.social_post_log (post_id, at desc);

-- Service role only (the admin site and the cron use the service key).
alter table public.social_posts enable row level security;
alter table public.social_post_log enable row level security;

-- Public bucket for the files the platforms fetch (Meta and TikTok need a public URL).
insert into storage.buckets (id, name, public)
values ('social-media', 'social-media', true)
on conflict (id) do nothing;

-- Short-lived upload codes so Claude can upload finished files with the publishable key:
-- anyone may write ONLY under a folder named after a live code. Codes are made in SQL and expire.
create table if not exists public.social_upload_codes (
  code text primary key,
  expires_at timestamptz not null
);
alter table public.social_upload_codes enable row level security;

create or replace function public.social_upload_code_ok(folder text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.social_upload_codes where code = folder and expires_at > now());
$$;

drop policy if exists "social-media upload with live code" on storage.objects;
create policy "social-media upload with live code" on storage.objects
  for insert to anon, authenticated
  with check (bucket_id = 'social-media' and public.social_upload_code_ok((storage.foldername(name))[1]));

-- Every 5 minutes: post whatever is due.
select cron.unschedule(jobid) from cron.job where jobname = 'mm-social-publish';
select cron.schedule(
  'mm-social-publish',
  '*/5 * * * *',
  $$
  select net.http_get(
    url := 'https://mezcalomano.com/api/cron/publish',
    headers := jsonb_build_object(
      'Authorization',
      'Bearer ' || (select token from public.admin_tokens where provider = 'weekly_trigger')
    ),
    timeout_milliseconds := 60000
  );
  $$
);
