-- Immutable weekly snapshots, keyed by Sunday; a corrected final can replace that week.
create table public.homeatlas_weekly_brief_archive (
  week_start date primary key check (extract(dow from week_start) = 0),
  pdf_base64 text not null check (
    length(pdf_base64) between 16 and 2796204
    and left(pdf_base64, 6) = 'JVBERi'
  ),
  saved_at timestamptz not null default now()
);

alter table public.homeatlas_weekly_brief_archive enable row level security;
alter table public.homeatlas_weekly_brief_archive force row level security;
revoke all on public.homeatlas_weekly_brief_archive from public, anon, authenticated;
grant select, insert, update on public.homeatlas_weekly_brief_archive to service_role;
