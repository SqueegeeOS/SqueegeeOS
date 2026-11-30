-- Preserve native clock evidence when the owner corrects a verified short closed punch.
begin;
create or replace function public.record_homeatlas_owner_time_adjustment(
  p_technician_id uuid, p_work_date date, p_duration_minutes integer,
  p_resolved_clock_id uuid, p_reason text, p_note text,
  p_entered_by text, p_idempotency_key text
) returns public.homeatlas_technician_owner_time_adjustments
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  existing public.homeatlas_technician_owner_time_adjustments%rowtype;
  clock_row public.homeatlas_technician_job_clocks%rowtype;
  today date := (now() at time zone 'America/Los_Angeles')::date;
begin
  if p_technician_id is null or p_work_date is null or p_duration_minutes is null
    or p_duration_minutes not between 1 and 1080
    or p_reason is null or p_reason not in ('owner_estimate','owner_added_time')
    or nullif(trim(p_note),'') is null or char_length(p_note) > 1000
    or nullif(trim(p_entered_by),'') is null or char_length(p_entered_by) > 100
    or nullif(trim(p_idempotency_key),'') is null or char_length(p_idempotency_key) > 200 then
    raise exception 'Provide valid owner time adjustment details';
  end if;
  -- Lock the request key as well as technician, so a cross-technician key reuse is safe.
  perform pg_advisory_xact_lock(hashtextextended('owner-time-key:' || p_idempotency_key, 0));
  perform pg_advisory_xact_lock(hashtextextended('owner-time-tech:' || p_technician_id::text, 0));
  select * into existing from public.homeatlas_technician_owner_time_adjustments where idempotency_key = p_idempotency_key;
  if found then
    if existing.technician_id is distinct from p_technician_id
      or existing.work_date is distinct from p_work_date
      or existing.duration_minutes is distinct from p_duration_minutes
      or existing.resolved_clock_id is distinct from p_resolved_clock_id
      or existing.reason is distinct from p_reason
      or existing.note is distinct from trim(p_note)
      or existing.entered_by is distinct from trim(p_entered_by) then
      raise exception 'This request key already belongs to different adjustment details';
    end if;
    if exists (select 1 from public.homeatlas_technician_owner_time_adjustment_voids where adjustment_id=existing.id) then
      raise exception 'This adjustment was voided; use a new request key for a replacement';
    end if;
    return existing;
  end if;
  if p_work_date > today or p_work_date < today - 366 then
    raise exception 'Owner time must be dated within the last year and not in the future';
  end if;
  if not exists (select 1 from public.homeatlas_technicians where id=p_technician_id) then
    raise exception 'Technician not found';
  end if;
  if p_resolved_clock_id is not null then
    select * into clock_row from public.homeatlas_technician_job_clocks where id=p_resolved_clock_id for update;
    if not found then
      raise exception 'Choose an existing technician clock';
    end if;
    if not exists (select 1 from public.homeatlas_technician_visit_assignments where id=clock_row.assignment_id and technician_id=p_technician_id) then
      raise exception 'Clock belongs to a different technician';
    end if;
    if (clock_row.started_at at time zone 'America/Los_Angeles')::date <> p_work_date then
      raise exception 'Adjustment date must match the clock Pacific work date';
    end if;
    -- Only an explicitly reviewed sub-two-minute closed punch with a saved
    -- same-day closeout can be replaced; valid closed punches stay immutable.
    if clock_row.ended_at is not null and (
      clock_row.ended_at <= clock_row.started_at
      or clock_row.ended_at - clock_row.started_at >= interval '2 minutes'
      or p_reason <> 'owner_estimate'
      or not exists (
        select 1 from public.homeatlas_technician_job_closeouts c
        where c.assignment_id = clock_row.assignment_id
          and c.technician_id = p_technician_id and c.visit_date = p_work_date
      )
    ) then
      raise exception 'Only an unfinished clock or a reviewed short punch with a same-day closeout can be corrected';
    end if;
    if exists (select 1 from public.homeatlas_technician_owner_time_adjustments a where a.resolved_clock_id=p_resolved_clock_id
      and not exists (select 1 from public.homeatlas_technician_owner_time_adjustment_voids v where v.adjustment_id=a.id)) then
      raise exception 'This clock already has an active owner resolution';
    end if;
  end if;
  insert into public.homeatlas_technician_owner_time_adjustments
    (technician_id,work_date,duration_minutes,resolved_clock_id,reason,note,entered_by,idempotency_key)
  values (p_technician_id,p_work_date,p_duration_minutes,p_resolved_clock_id,p_reason,trim(p_note),trim(p_entered_by),p_idempotency_key)
  returning * into existing;
  return existing;
end;
$$;
revoke all on function public.record_homeatlas_owner_time_adjustment(uuid,date,integer,uuid,text,text,text,text) from public, anon, authenticated;
grant execute on function public.record_homeatlas_owner_time_adjustment(uuid,date,integer,uuid,text,text,text,text) to service_role;
commit;
