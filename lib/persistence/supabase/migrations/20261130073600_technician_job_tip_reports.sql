-- An optional technician tip report never edits the owner-confirmed report.
begin;

create table public.homeatlas_technician_job_tip_reports (
  closeout_id uuid primary key references public.homeatlas_technician_job_closeouts(id) on delete restrict,
  amount_cents integer not null check (amount_cents between 0 and 1000000),
  reported_by_access_grant_id uuid not null references public.technician_access_grants(id) on delete restrict,
  reported_at timestamptz not null default now()
);
create index homeatlas_technician_job_tip_reports_access_grant_idx
  on public.homeatlas_technician_job_tip_reports(reported_by_access_grant_id);
alter table public.homeatlas_technician_job_tip_reports enable row level security;
revoke all on table public.homeatlas_technician_job_tip_reports from public, anon, authenticated, service_role;
grant select, insert, update on public.homeatlas_technician_job_tip_reports to service_role;

-- Recheck and lock the assignment and pass at the write boundary; a stale
-- browser form cannot report against a reassigned job or a revoked pass.
create function public.record_homeatlas_technician_job_tip(
  p_assignment_id uuid,
  p_technician_id uuid,
  p_access_grant_id uuid,
  p_amount_cents integer
) returns table(amount_cents integer, reported_at timestamptz)
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
declare
  v_closeout_id uuid;
begin
  select c.id into v_closeout_id
  from public.homeatlas_technician_job_closeouts c
  join public.homeatlas_technician_visit_assignments a
    on a.id = c.assignment_id and a.external_visit_id = c.external_visit_id
  join public.technician_access_grants g
    on g.id = p_access_grant_id and g.jobber_user_id = 'homeatlas:' || a.technician_id::text
  where a.id = p_assignment_id
    and a.technician_id = p_technician_id
    and c.technician_id = p_technician_id
    and g.access_role = 'technician'
    and g.status = 'active'
    and g.revoked_at is null
    and g.session_expires_at > now()
  for no key update of a, g;

  if v_closeout_id is null then
    return;
  end if;

  return query
  insert into public.homeatlas_technician_job_tip_reports as t (closeout_id, amount_cents, reported_by_access_grant_id)
  values (v_closeout_id, p_amount_cents, p_access_grant_id)
  on conflict (closeout_id) do update
  set amount_cents = excluded.amount_cents,
      reported_by_access_grant_id = excluded.reported_by_access_grant_id,
      reported_at = now()
  returning t.amount_cents, t.reported_at;
end;
$$;

revoke all on function public.record_homeatlas_technician_job_tip(uuid, uuid, uuid, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.record_homeatlas_technician_job_tip(uuid, uuid, uuid, integer) to service_role;
commit;
