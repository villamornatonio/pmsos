create table if not exists public.qc_record_corrections (
  id uuid primary key default gen_random_uuid(),
  correction_type text not null check (
    correction_type in ('SHIFT_HANDOVER', 'FINAL_SIGNOFF', 'VARIANCE')
  ),
  production_session_id uuid references public.production_sessions(id) on delete restrict,
  job_order_id uuid references public.job_orders(id) on delete restrict,
  variance_id uuid references public.production_variances(id) on delete restrict,
  correction_notes text not null check (length(trim(correction_notes)) > 0),
  requested_by uuid not null references public.profiles(id) on delete restrict,
  created_at timestamptz not null default now(),
  constraint qc_correction_target check (
    production_session_id is not null
    or job_order_id is not null
    or variance_id is not null
  )
);

alter table public.qc_record_corrections enable row level security;

drop policy if exists "staff reads qc corrections" on public.qc_record_corrections;
create policy "staff reads qc corrections" on public.qc_record_corrections
  for select using (public.current_user_is_staff());

create or replace function public.record_qc_correction(
  p_reference text,
  p_correction_type text,
  p_notes text,
  p_operation_key text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_session_id uuid;
  v_job_id uuid;
  v_variance_id uuid;
begin
  if not public.current_user_has_role('QC') and not public.current_user_has_role('ADMIN') then
    raise exception 'QC or administrator role required';
  end if;
  if nullif(trim(p_notes), '') is null then
    raise exception 'Correction reason is required';
  end if;
  if p_correction_type = 'SHIFT_HANDOVER' then
    select ps.id into v_session_id
    from public.production_sessions ps
    join public.qc_shift_signoffs q on q.production_session_id = ps.id
    where ps.session_number = p_reference;
    if v_session_id is null then
      raise exception 'Signed shift handover was not found';
    end if;
  elsif p_correction_type = 'FINAL_SIGNOFF' then
    select jo.id into v_job_id
    from public.job_orders jo
    join public.qc_final_signoffs q on q.job_order_id = jo.id
    where jo.order_number = p_reference;
    if v_job_id is null then
      raise exception 'Final QC sign-off was not found';
    end if;
  elsif p_correction_type = 'VARIANCE' then
    v_variance_id := p_reference::uuid;
    if not exists (select 1 from public.production_variances where id = v_variance_id) then
      raise exception 'Variance record was not found';
    end if;
  else
    raise exception 'Invalid correction type';
  end if;

  insert into public.qc_record_corrections(
    correction_type, production_session_id, job_order_id, variance_id,
    correction_notes, requested_by
  ) values (
    p_correction_type, v_session_id, v_job_id, v_variance_id,
    trim(p_notes), auth.uid()
  ) returning id into v_id;

  insert into public.audit_logs(
    entity_type, entity_id, action, user_id, after_data, operation_key
  ) values (
    'qc_correction', v_id, 'CREATE', auth.uid(),
    jsonb_build_object(
      'correction_type', p_correction_type,
      'reference', p_reference,
      'notes', trim(p_notes)
    ),
    p_operation_key
  );
  return v_id;
end;
$$;

grant execute on function public.record_qc_correction(text, text, text, text) to authenticated;
