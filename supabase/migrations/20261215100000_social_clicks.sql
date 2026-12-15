-- Clicks on tracked social profile links (mezcalomano.com/go/sig-ig and so on).
-- Written server-side by src/app/go/[slug]/route.ts with the service role only.
-- source = where the link was placed (sig = email signature), target = ig, tt or pin.
-- No IP addresses or cookies are stored. Scanners and crawlers are kept but flagged is_bot.
create table if not exists public.social_clicks (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  source text not null,
  target text not null check (target in ('ig', 'tt', 'pin')),
  is_bot boolean not null default false,
  country text,
  device text,
  referrer_host text,
  user_agent text
);

create index if not exists social_clicks_source_created_idx on public.social_clicks (source, created_at);

alter table public.social_clicks enable row level security;

-- No policies: anon and authenticated cannot read or write.
revoke all on table public.social_clicks from anon, authenticated;
