-- Google discovery leads (Kimber 2026-12-08). Free tier only: place IDs from Text Search IDs Only.
-- Google allows storing place IDs indefinitely; no other Google content is kept here. website_domain is the
-- place's own site, used to read its agaves; species are what that site lists.
create table public.venue_leads (
  place_id text primary key,
  source text not null default 'google',
  query text,
  city text,
  region text,
  found_at timestamptz not null default now(),
  checked_at timestamptz,
  outcome text check (outcome is null or outcome = any (array['no_site','closed','already_listed','unreadable','qualifies','one_agave','no_agaves','imported','rejected'])),
  lead_type text check (lead_type is null or lead_type = any (array['store','bar','restaurant'])),
  website_domain text,
  species text[] not null default '{}',
  venue_id uuid references public.venues(id) on delete set null
);
create index venue_leads_unchecked on public.venue_leads (found_at) where checked_at is null;
create index venue_leads_outcome on public.venue_leads (outcome);
alter table public.venue_leads enable row level security;

create table public.venue_lead_searches (
  query text primary key,
  searched_at timestamptz not null default now(),
  results int not null default 0
);
alter table public.venue_lead_searches enable row level security;
