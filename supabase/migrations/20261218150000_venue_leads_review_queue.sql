-- Qualifying Google leads go to the admin review queue (Kimber 2026-12-18): a lead that lists 2+ non-espadín agaves
-- on its own website becomes a venue_submissions row of kind 'lead'; one tap approves it as a website_only place.
-- venue_leads.overture keeps the matched Overture place (name, address, pin; CDLA Permissive 2.0), never Google data.
alter table public.venue_leads add column if not exists overture jsonb;
alter table public.venue_submissions drop constraint if exists venue_submissions_kind_check;
alter table public.venue_submissions add constraint venue_submissions_kind_check check (kind = any (array['drinker','venue','lead']));
comment on column public.venue_submissions.kind is 'drinker: a visitor spotted the agaves; venue: someone from the place sent it; lead: our own lead check found 2+ agaves on its website';
-- Why a lead's site could not be read (robots, noindex, blocked 403, timeout, parse_error 404 ...), to see what is fixable.
alter table public.venue_leads add column if not exists note text;
