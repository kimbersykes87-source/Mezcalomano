-- State sales data as evidence (DECISIONS 2026-12-07): a store that bought two or more non-espadin agaves from
-- the state (Iowa wholesale sales, data.iowa.gov) is listed with "Bought by this store in [month], Iowa state
-- sales data". Each claim expires 6 months after that purchase. The nightly website check skips this tier.
alter table public.venues drop constraint venues_verification_tier_check;
alter table public.venues add constraint venues_verification_tier_check
  check (verification_tier is null or verification_tier = any (array['licence','website_only','submitted','sales_data']));
alter table public.venue_claims drop constraint venue_claims_source_kind_check;
alter table public.venue_claims add constraint venue_claims_source_kind_check
  check (source_kind = any (array['menu_line','catalog_product','owner','community','sales_data']));
