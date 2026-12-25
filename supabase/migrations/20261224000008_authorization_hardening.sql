drop policy if exists "staff reads profiles" on public.profiles;
drop policy if exists "user updates own profile" on public.profiles;
drop policy if exists "staff reads active profiles" on public.profiles;
drop policy if exists "staff reads operational settings" on public.application_settings;

create policy "staff reads active profiles" on public.profiles
  for select using (
    public.current_user_is_staff()
    and active
  );

create policy "staff reads operational settings" on public.application_settings
  for select using (public.current_user_is_staff());

grant usage on schema public to authenticated;
grant select on all tables in schema public to authenticated;
grant usage on all sequences in schema public to authenticated;
