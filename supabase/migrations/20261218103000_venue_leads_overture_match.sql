-- Venue leads: match to Overture (Kimber 2026-12-18, "Fix order + faster free lookup").
-- google_leads.mjs --match reads a lead's name and pin from Text Search Pro (inside Google's free 5,000 a month),
-- only in memory, to find the same place in Overture. Only Overture data is stored here (CDLA Permissive 2.0):
-- its id for attribution and its website, which the check step then reads without a paid Place Details call.
alter table public.venue_leads
  add column if not exists overture_id text,
  add column if not exists website text,
  add column if not exists matched_at timestamptz,
  add column if not exists match text check (match is null or match = any (array['overture','no_match']));
create index if not exists venue_leads_unmatched on public.venue_leads (found_at) where checked_at is null and matched_at is null;
