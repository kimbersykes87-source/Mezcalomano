-- Venues import (3 Dec 2026): how each venue was verified, and its US state.
-- verification_tier: 'licence' when a state licence list confirms the venue; 'website_only' when the venue's own
-- website evidence stands alone (states with no licence list, or no licence found nearby). Decided by Kimber, 3 Dec 2026.
-- region: the two-letter US state (or a province elsewhere), shown on cards and used for filters.

alter table public.venues
  add column if not exists verification_tier text
    check (verification_tier is null or verification_tier in ('licence', 'website_only')),
  add column if not exists region text
    check (region is null or char_length(region) between 1 and 3);

create index if not exists venues_region_status_idx on public.venues (region, status);

comment on column public.venues.verification_tier is 'licence (a state licence list confirms the venue) or website_only (the venue''s own website evidence only). Cards label the website tier.';
