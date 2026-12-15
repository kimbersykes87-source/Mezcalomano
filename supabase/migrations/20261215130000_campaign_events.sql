-- Visits that arrive on mezcalomano.com through a link carrying utm_campaign
-- (the Christmas 2026 letter first), plus what those visitors then click.
-- Written server-side by /api/track with the service role only; read by the
-- "Campaign links" card on the admin dashboard.
--
-- type = 'landing' (one per visit, the first page with the UTMs) or 'click'
-- (a link to another site, usually the shop, clicked later in that visit).
-- visit_id is a random id kept in the browser tab's sessionStorage for that
-- visit only, so a click can be tied to its landing. No IP addresses or
-- cookies are stored. Bots are dropped before insert.
create table if not exists public.campaign_events (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  type text not null check (type in ('landing', 'click')),
  visit_id text not null,
  campaign text not null,
  source text,
  medium text,
  content text,
  path text,
  target_url text,
  target_host text,
  referrer_host text,
  country text,
  device text
);

create index if not exists campaign_events_created_idx on public.campaign_events (created_at);
create index if not exists campaign_events_campaign_idx on public.campaign_events (campaign, created_at);

alter table public.campaign_events enable row level security;

-- No policies: anon and authenticated cannot read or write.
revoke all on table public.campaign_events from anon, authenticated;
