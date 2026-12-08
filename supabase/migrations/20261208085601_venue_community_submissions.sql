-- Community adds for Find it near you (Kimber, 2026-12-08).
-- Drinkers ("Add a place") and venues ("Get your place on the map") send a place with the agaves they saw, and an
-- optional menu or shelf photo. Nothing publishes on its own: each one waits on /admin/venues/review, where one tap
-- approves it (DECISIONS 2026-12-08). An approved add shows "Submitted on [date]" and does not expire.

alter table public.venue_submissions
  alter column email drop not null,
  add column if not exists kind text not null default 'venue' check (kind in ('drinker', 'venue')),
  add column if not exists venue_type text check (venue_type is null or venue_type in ('bar', 'restaurant', 'store')),
  add column if not exists agaves text[] not null default '{}',
  add column if not exists menu_url text,
  add column if not exists photo_path text,
  add column if not exists city text,
  add column if not exists region text check (region is null or char_length(region) between 1 and 3),
  add column if not exists role text check (role is null or char_length(role) <= 100),
  add column if not exists review_state text not null default 'open' check (review_state in ('open', 'approved', 'rejected')),
  add column if not exists reviewed_by text,
  add column if not exists reviewed_at timestamptz,
  add column if not exists reject_reason text;

create index if not exists venue_submissions_review_idx on public.venue_submissions (review_state, created_at desc);

comment on column public.venue_submissions.kind is 'drinker: a visitor spotted the agaves; venue: someone from the place sent it';
comment on column public.venue_submissions.venue_id is 'The existing place it updates (owner update or a drinker adding agaves), or the place made when it was approved';
comment on column public.venue_submissions.photo_path is 'Object in the private venue-submissions storage bucket. Shown to the admin only, through a signed link';

-- Places that come from an approved add. The nightly check skips this tier (it has no website evidence to re-read).
alter table public.venues drop constraint if exists venues_verification_tier_check;
alter table public.venues add constraint venues_verification_tier_check
  check (verification_tier is null or verification_tier in ('licence', 'website_only', 'submitted'));
comment on column public.venues.verification_tier is 'licence (a state licence list confirms the venue), website_only (the venue''s own website evidence only) or submitted (an approved community or venue add: "Submitted on [date]", no expiry).';

-- Private bucket for menu and shelf photos. No public access; the service key uploads and signs links.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('venue-submissions', 'venue-submissions', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;
