revoke all on function public.claim_initial_admin() from public;
revoke all on function public.claim_initial_admin() from anon;
revoke all on function public.claim_initial_admin() from authenticated;

create or replace function public.provision_initial_admin(p_user_id uuid)
returns public.profiles
language plpgsql
security definer
set search_path = public
as $$
declare
  result public.profiles;
  admin_role_id smallint;
begin
  perform pg_advisory_xact_lock(6102026);

  if exists (
    select 1
    from public.user_roles ur
    join public.roles r on r.id = ur.role_id
    where r.code = 'ADMIN'
  ) then
    raise exception 'Initial administrator already configured';
  end if;

  if not exists (select 1 from auth.users where id = p_user_id) then
    raise exception 'Administrator user was not found';
  end if;

  select id into strict admin_role_id
  from public.roles
  where code = 'ADMIN';

  insert into public.user_roles(user_id, role_id)
  values (p_user_id, admin_role_id);

  select * into strict result
  from public.profiles
  where id = p_user_id;
  return result;
end;
$$;

revoke all on function public.provision_initial_admin(uuid) from public;
revoke all on function public.provision_initial_admin(uuid) from anon;
revoke all on function public.provision_initial_admin(uuid) from authenticated;
grant execute on function public.provision_initial_admin(uuid) to service_role;
