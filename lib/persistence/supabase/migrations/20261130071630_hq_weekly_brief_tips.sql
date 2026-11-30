-- Owner-confirmed tips are report annotations, not pay, sales, or invoice records.
begin;
create table public.homeatlas_weekly_brief_tips (
  closeout_id uuid primary key references public.homeatlas_technician_job_closeouts(id) on delete restrict,
  amount_cents integer not null check (amount_cents between 0 and 1000000),
  source text not null check (source in ('owner_chat', 'owner_hq')),
  source_reference text check (char_length(source_reference) between 1 and 140),
  updated_at timestamptz not null default now()
);
alter table public.homeatlas_weekly_brief_tips enable row level security;
revoke all on table public.homeatlas_weekly_brief_tips from public, anon, authenticated, service_role;
grant select, insert, update on table public.homeatlas_weekly_brief_tips to service_role;
commit;
