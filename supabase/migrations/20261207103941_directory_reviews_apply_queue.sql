-- Directory page in admin (7 Dec 2026): Apply needs no GitHub token in Vercel.
-- The admin page only records Keep/Drop; the Directory apply workflow (GitHub Actions, every 15 minutes) picks up
-- suggestion rows with applied_at null, writes the kept links into the species CSV on main, seeds Supabase,
-- closes the suggestions pull request and sets applied_at.

alter table public.directory_reviews
  add column if not exists from_url text,
  add column if not exists applied_at timestamptz;
create index if not exists directory_reviews_pending_idx on public.directory_reviews (created_at) where kind = 'suggestion' and applied_at is null;
comment on column public.directory_reviews.from_url is 'For a kept suggestion that replaces a failing link: the link it replaces.';
comment on column public.directory_reviews.applied_at is 'For suggestions: when the Directory apply workflow put the decision into the species CSV on main. Null = waiting.';
