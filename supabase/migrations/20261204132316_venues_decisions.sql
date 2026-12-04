-- Venues automation, Phase 1 (4 Dec 2026): record what the auto-approve rule would do, without doing it.
-- Nothing here changes venues.status. With AUTO_PUBLISH=0 and VENUES_PUBLISH_WRITES=0 every publish, hide or
-- review decision is only written to venue_decisions. Plan: DOCS/VENUES_DATABASE_AUTOMATION_HANDOFF_2026-12-04.md.

-- 1. One row per venue per run: the rule's decision, and later Kimber's review of it.
create table if not exists public.venue_decisions (
  id uuid primary key default gen_random_uuid(),
  run_id uuid references public.pipeline_runs (id) on delete set null,
  venue_id uuid not null references public.venues (id) on delete cascade,
  decided_at timestamptz not null default now(),
  decision text not null check (decision in ('publish', 'hold', 'hide', 'queue')),
  reasons text[] not null default '{}',
  score smallint check (score is null or score between 0 and 100),
  agaves text[] not null default '{}',
  evidence jsonb not null default '[]'::jsonb,
  evidence_url text,
  dry_run boolean not null default true,
  applied_at timestamptz,
  review_state text not null default 'open' check (review_state in ('open', 'approved', 'rejected', 'superseded')),
  reviewed_by text,
  reviewed_at timestamptz,
  reject_reason text
);

create index if not exists venue_decisions_venue_idx on public.venue_decisions (venue_id, decided_at desc);
create index if not exists venue_decisions_queue_idx on public.venue_decisions (review_state, decision) where review_state = 'open';
create index if not exists venue_decisions_run_idx on public.venue_decisions (run_id);

comment on table public.venue_decisions is 'What the venues auto-approve rule decided for each venue on each run, and Kimber''s review. dry_run rows never changed venues.status. Service role only.';
comment on column public.venue_decisions.decision is 'publish (passes the rule), hold (not enough evidence yet), hide (take down), queue (needs a human: one agave, weak lines, OCR, name mismatch, shared website, grey zone score).';
comment on column public.venue_decisions.evidence is 'Matched lines, capped, each {line, heading, url, species}. Business facts only, no personal data.';

alter table public.venue_decisions enable row level security;
revoke all on table public.venue_decisions from anon, authenticated;

-- 2. The latest score and queue reason on the venue itself (internal, never shown publicly).
alter table public.venues
  add column if not exists confidence_score smallint
    check (confidence_score is null or confidence_score between 0 and 100),
  add column if not exists queue_reason text;

comment on column public.venues.confidence_score is 'Internal 0 to 100 score from agave count, line quality, tier, freshness and open reports. Decides auto versus review. Never public.';
comment on column public.venues.queue_reason is 'Why the latest run sent this venue to the review sheet, or null.';

-- 3. Let the nightly runner log itself in pipeline_runs.
alter table public.pipeline_runs drop constraint if exists pipeline_runs_stage_check;
alter table public.pipeline_runs add constraint pipeline_runs_stage_check
  check (stage in ('discover', 'resolve', 'geocode_check', 'fetch_menu', 'extract', 'export', 'score', 'nightly', 'import'));
