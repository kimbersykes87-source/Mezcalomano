-- Link in bio page (mezcalomano.com/bio?s=ig, ?s=tt, ?s=pin).
-- One 'view' row each time the page is opened and one 'tap' row for each button
-- tapped (shop, find, directory). Written server-side by src/app/bio/page.tsx and
-- src/app/bio/go/[target]/route.ts with the service role only; read by the
-- "Link in bio" card on the admin dashboard.
--
-- visit_id is a random id made when the page is served and carried in the button
-- links, so a tap can be tied to its view. No IP addresses or cookies are stored.
-- Crawlers and link previews are kept but flagged is_bot; own browsers (mm_ignore=1)
-- are not logged at all.
create table if not exists public.bio_events (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  type text not null check (type in ('view', 'tap')),
  visit_id text,
  platform text not null default 'other',
  target text check (target in ('shop', 'find', 'directory')),
  is_bot boolean not null default false,
  country text,
  device text,
  referrer_host text,
  user_agent text
);

create index if not exists bio_events_created_idx on public.bio_events (created_at);

alter table public.bio_events enable row level security;

-- No policies: anon and authenticated cannot read or write.
revoke all on table public.bio_events from anon, authenticated;
