do $$
begin
  alter table public.inventory_reservations
    drop constraint inventory_reservations_job_order_id_container_id_key;
exception
  when undefined_object then null;
end
$$;

create unique index if not exists inventory_reservations_one_open_idx
  on public.inventory_reservations(job_order_id, container_id)
  where released_at is null and consumed_at is null;

create index if not exists inventory_reservations_job_open_idx
  on public.inventory_reservations(job_order_id)
  where released_at is null and consumed_at is null;
