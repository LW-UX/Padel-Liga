begin;

create function public.assign_court_booking_to_training(
  p_session_id bigint,
  p_court_booking_id bigint
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  training public.training_sessions%rowtype;
  booking private.court_bookings%rowtype;
begin
  if current_user_id is null then raise exception 'Nicht angemeldet.'; end if;
  if not private.user_email_is_confirmed(current_user_id) then
    raise exception 'Bitte zuerst die E-Mail-Adresse bestätigen.';
  end if;
  -- Keep the same lock order as saving a training with a booking. Check
  -- access to the locked training before returning any booking details.
  select * into booking from private.court_bookings where id = p_court_booking_id for update;
  select session.* into training
  from public.training_sessions as session
  join public.profiles as profile on profile.id = current_user_id
  where session.id = p_session_id and session.status = 'scheduled' and profile.app_role in ('player', 'admin')
    and (profile.app_role = 'admin' or session.created_by = current_user_id
      or profile.player_id = any(session.player_ids))
  for no key update of session;
  if not found then
    raise exception 'Dieses Training ist nicht zur Platzzuordnung verfügbar.';
  end if;
  if booking.id is null or booking.cancelled_at is not null or booking.starts_at <= now() then
    raise exception 'Diese Platzbuchung ist nicht mehr verfügbar.';
  end if;
  if booking.match_id is not null
    or (booking.training_session_id is not null and booking.training_session_id <> p_session_id) then
    raise exception 'Diese Platzbuchung wurde bereits einer anderen Partie oder einem Training zugeordnet.';
  end if;
  if private.training_session_at(training.played_on, training.display_time) is distinct from booking.starts_at then
    raise exception 'Termin und Platzbuchung stimmen nicht überein.';
  end if;
  if booking.training_session_id = p_session_id then return; end if;
  if exists (
    select 1 from private.court_bookings
    where training_session_id = p_session_id and cancelled_at is null
  ) then
    raise exception 'Dieses Training hat bereits eine Platzbuchung.';
  end if;

  update private.court_bookings
  set training_session_id = p_session_id, assigned_at = now(), assigned_by = current_user_id, updated_at = now()
  where id = p_court_booking_id;
end;
$$;

revoke all on function public.assign_court_booking_to_training(bigint, bigint) from public, anon;
grant execute on function public.assign_court_booking_to_training(bigint, bigint) to authenticated;

notify pgrst, 'reload schema';
commit;
