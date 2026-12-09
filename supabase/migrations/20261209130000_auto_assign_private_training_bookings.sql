begin;

create function private.link_private_booking_to_scheduled_training()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  training_id bigint;
  candidate_count integer;
begin
  -- Count every scheduled training at this start, even if it already has a
  -- court. Lock the candidates against concurrent edits and deletions.
  select count(*), min(candidate.id)
  into candidate_count, training_id
  from (
    select training.id
    from public.training_sessions as training
    where training.status = 'scheduled'
      and training.played_on = (new.starts_at at time zone 'Europe/Berlin')::date
      and private.training_session_at(training.played_on, training.display_time) = new.starts_at
    order by training.id
    limit 2
    for no key update
  ) as candidate;

  if candidate_count = 1 and not exists (
    select 1 from private.court_bookings as booking
    where booking.training_session_id = training_id and booking.cancelled_at is null
  ) then
    new.training_session_id := training_id;
    new.assigned_at := now();
    new.assigned_by := null;
  end if;
  return new;
end;
$$;

revoke all on function private.link_private_booking_to_scheduled_training() from public, anon, authenticated;

-- Only the private confirmation importer sets this flag on new bookings.
-- The flag continues to exclude them from automatic league/cup assignment.
create trigger link_private_booking_to_scheduled_training
before update of manual_assignment_only on private.court_bookings
for each row
when (
  not old.manual_assignment_only and new.manual_assignment_only
  and new.cancelled_at is null and new.starts_at > now()
  and new.training_session_id is null and new.match_id is null
)
execute function private.link_private_booking_to_scheduled_training();

commit;
