-- Venues automation, Phase 2 step 6 (4 Dec 2026): the weekly audit. Each week the nightly run picks 10 live places that a
-- machine published and no person approved. Kimber marks each one on the review sheet: approve = the machine was right,
-- reject = it was wrong (the place is hidden). The weekly digest reports the share it got right.

create table if not exists public.venue_audits (
  id uuid primary key default gen_random_uuid(),
  venue_id uuid not null references public.venues (id) on delete cascade,
  run_id uuid references public.pipeline_runs (id) on delete set null,
  picked_at timestamptz not null default now(),
  outcome text check (outcome is null or outcome in ('correct', 'wrong')),
  reviewed_by text,
  reviewed_at timestamptz,
  note text
);

-- One unanswered audit per place at a time.
create unique index if not exists venue_audits_one_open_idx on public.venue_audits (venue_id) where outcome is null;
create index if not exists venue_audits_picked_idx on public.venue_audits (picked_at desc);

comment on table public.venue_audits is 'Weekly audit of machine-published venues: picked by the nightly run, answered on the review sheet. Service role only.';
comment on column public.venue_audits.outcome is 'null until reviewed; correct (the place deserves to be live) or wrong (it was hidden).';
comment on column public.venue_audits.note is 'Why it was wrong, from the reject reason. Business facts only.';

alter table public.venue_audits enable row level security;
revoke all on table public.venue_audits from anon, authenticated;
