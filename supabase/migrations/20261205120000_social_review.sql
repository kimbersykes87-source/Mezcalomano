-- Social Content review (admin.mezcalomano.com/social-review), 5 Dec 2026.
-- Kimber and Siona review each round of social videos: comments at a timecode, approve or needs changes per person.
-- When every video in a round is decided, the site emails the feedback once (email_sent_at).
-- Rows are written by scripts/social-review/upload-round.mjs (rounds, videos) and the admin page (decisions, comments).
-- Service role only, like every admin table.

create table if not exists public.social_review_rounds (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  title text not null,
  version text not null,
  folder text,
  drive_url text,
  opened_at timestamptz not null default now(),
  closed_at timestamptz,
  email_sent_at timestamptz,
  email_to text
);

create table if not exists public.social_review_videos (
  id uuid primary key default gen_random_uuid(),
  round_id uuid not null references public.social_review_rounds (id) on delete cascade,
  position smallint not null default 0,
  code text not null,
  slug text not null,
  title text not null,
  file_name text not null,
  clean_file_name text,
  duration_s numeric(6, 2) not null,
  video_url text not null,
  clean_url text,
  poster_url text,
  beats jsonb not null default '[]'::jsonb,
  caption text,
  hashtags text,
  decision_kimber text check (decision_kimber in ('approved', 'feedback')),
  decision_siona text check (decision_siona in ('approved', 'feedback')),
  updated_at timestamptz not null default now(),
  unique (round_id, code)
);

create table if not exists public.social_review_comments (
  id uuid primary key default gen_random_uuid(),
  video_id uuid not null references public.social_review_videos (id) on delete cascade,
  timecode text not null,
  author text not null check (author in ('kimber', 'siona')),
  body text not null check (char_length(body) between 1 and 2000),
  done boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists social_review_videos_round_idx on public.social_review_videos (round_id, position);
create index if not exists social_review_comments_video_idx on public.social_review_comments (video_id, created_at);

comment on table public.social_review_rounds is 'One review round (a batch at one version, e.g. TikTok 2026-12-03 v02). email_sent_at: the feedback email went out.';
comment on column public.social_review_videos.beats is 'Per-beat review stills: [{label, still_url}].';
comment on column public.social_review_comments.timecode is 'mm:ss, "Beat N", "Whole video", "Caption", "Hashtags" or "Voiceover".';

alter table public.social_review_rounds enable row level security;
alter table public.social_review_videos enable row level security;
alter table public.social_review_comments enable row level security;
revoke all on table public.social_review_rounds from anon, authenticated;
revoke all on table public.social_review_videos from anon, authenticated;
revoke all on table public.social_review_comments from anon, authenticated;
