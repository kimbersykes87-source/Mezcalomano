-- Directory page in admin (7 Dec 2026): what Kimber decided by hand about directory links.
--
-- Two kinds of row, one table:
--   kind 'suggestion': a link the weekly scan suggested. result 'kept' (went live through the admin Apply button)
--                      or 'dropped' (the weekly scan never suggests that URL for that species again).
--   kind 'link':       a listed link the checker cannot open (shop blocks bots), opened by hand.
--                      result 'ok' (left alone for 30 days), 'sold_out' or 'gone' (the next weekly run treats
--                      it as confirmed failing: swapped for a US shop with the bottle, or removed, never a
--                      species' last link).
-- The latest row per (kind, species_slug, url) wins. Rows are never updated, so the history stays.

create table if not exists public.directory_reviews (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  kind text not null check (kind in ('suggestion', 'link')),
  species_slug text not null,
  species text not null,
  producer text not null,
  url text not null,
  result text not null check (
    (kind = 'suggestion' and result in ('kept', 'dropped')) or
    (kind = 'link' and result in ('ok', 'sold_out', 'gone'))
  ),
  note text,
  reviewed_by text not null default 'kimber'
);

create index if not exists directory_reviews_lookup_idx on public.directory_reviews (kind, species_slug, url, created_at desc);

comment on table public.directory_reviews is 'Hand decisions on directory links from the admin Directory page. Read by scripts/directory-weekly.mjs. Service role only.';

alter table public.directory_reviews enable row level security;
revoke all on table public.directory_reviews from anon, authenticated;
