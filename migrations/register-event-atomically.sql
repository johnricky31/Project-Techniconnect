-- Atomic event registration; run after events.sql in the Supabase SQL editor.

create or replace function public.register_for_event(p_event_id bigint, p_user_id bigint)
returns text
language plpgsql
set search_path = public
as $$
declare
  target_event public.events%rowtype;
  registrations bigint;
begin
  select *
    into target_event
    from public.events
    where id = p_event_id
    for update;

  if not found then
    return 'not_found';
  end if;

  if target_event.event_date < now() then
    return 'event_passed';
  end if;

  if target_event.registration_deadline is not null
     and target_event.registration_deadline < now() then
    return 'deadline_passed';
  end if;

  if exists (
    select 1
      from public.event_registrations
      where event_id = p_event_id
        and user_id = p_user_id
  ) then
    return 'already_registered';
  end if;

  if target_event.capacity is not null and target_event.capacity > 0 then
    select count(*)
      into registrations
      from public.event_registrations
      where event_id = p_event_id;

    if registrations >= target_event.capacity then
      return 'full';
    end if;
  end if;

  insert into public.event_registrations (event_id, user_id)
    values (p_event_id, p_user_id);

  return 'registered';
exception
  when unique_violation then
    return 'already_registered';
end;
$$;

revoke all on function public.register_for_event(bigint, bigint) from public, anon, authenticated;
grant execute on function public.register_for_event(bigint, bigint) to service_role;
