begin;

alter table private.court_bookings
  add column manual_assignment_only boolean not null default false;

-- Confirmations forwarded by an address outside the existing authorization
-- can add a booking to the inbox. They never update a known booking.
create function public.record_manual_court_booking_confirmation(
  p_provider_booking_id text,
  p_court_resource_id text,
  p_court_name text,
  p_organizer text,
  p_starts_at timestamptz,
  p_ends_at timestamptz,
  p_source_occurred_at timestamptz,
  p_source_precision_seconds integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  recorded jsonb;
begin
  if coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' then
    raise exception 'Nicht erlaubt.';
  end if;
  if p_starts_at <= now() then
    return jsonb_build_object('status', 'past_booking');
  end if;

  -- Match the regular import on databases that already normalize court names.
  if to_regprocedure('private.lucky_star_court_name(text)') is not null then
    p_court_name := private.lucky_star_court_name(p_court_name);
  end if;

  -- Use the same lock order and keys as the regular import before checking
  -- for a known booking. The regular importer holds these locks until commit.
  perform pg_advisory_xact_lock(20261113, 1400);
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    lower(trim(p_court_name)) || '|' || p_starts_at::text || '|' || p_ends_at::text, 0));
  if nullif(trim(p_provider_booking_id), '') is not null then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(trim(p_provider_booking_id), 1));
  end if;

  if exists (
    select 1 from private.court_bookings as booking
    where booking.provider_booking_id = nullif(trim(p_provider_booking_id), '')
      or (booking.cancelled_at is null and lower(trim(booking.court_name)) = lower(trim(p_court_name))
        and booking.starts_at = p_starts_at and booking.ends_at = p_ends_at)
  ) then
    return jsonb_build_object('status', 'already_known');
  end if;

  if exists (
    select 1 from private.court_bookings as booking
    where booking.cancelled_at is not null and lower(trim(booking.court_name)) = lower(trim(p_court_name))
      and booking.starts_at = p_starts_at and booking.ends_at = p_ends_at
      and booking.source_occurred_at + booking.source_precision_seconds * interval '1 second' > p_source_occurred_at
  ) then
    return jsonb_build_object('status', 'cancelled');
  end if;

  recorded := public.record_court_booking(
    p_provider_booking_id, p_court_resource_id, p_court_name, p_organizer,
    p_starts_at, p_ends_at, false, p_source_occurred_at, p_source_precision_seconds
  );
  if recorded ->> 'status' = 'active' then
    update private.court_bookings set manual_assignment_only = true
    where id = (recorded ->> 'bookingId')::bigint;
  end if;
  return recorded;
end;
$$;

revoke all on function public.record_manual_court_booking_confirmation(
  text, text, text, text, timestamptz, timestamptz, timestamptz, integer
) from public, anon, authenticated;
grant execute on function public.record_manual_court_booking_confirmation(
  text, text, text, text, timestamptz, timestamptz, timestamptz, integer
) to service_role;

create or replace function private.auto_assign_league_court_booking(p_booking_id bigint, p_match_id text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  booking private.court_bookings%rowtype;
  selected_match public.matches%rowtype;
  sync_user_id uuid;
  already_linked boolean := false;
  candidate_ids text[];
  candidate_time timestamptz;
begin
  perform pg_advisory_xact_lock(20261113, 1400);
  select * into booking from private.court_bookings where id = p_booking_id for update;
  if not found or booking.cancelled_at is not null or booking.starts_at <= now()
    or booking.manual_assignment_only or booking.training_session_id is not null
    or extract(minute from booking.starts_at at time zone 'Europe/Berlin') not in (0, 30)
    or extract(second from booking.starts_at) <> 0
    or lower(regexp_replace(trim(booking.organizer), '\s+', ' ', 'g')) <> 'headsquare united' then
    return jsonb_build_object('assignment', 'not_requested');
  end if;

  if booking.match_id is not null then
    select match.* into selected_match from public.matches as match
    where match.id = booking.match_id and match.match_at = booking.starts_at
      and match.cancelled_at is null and match.actual_sets is null and match.result_details is null
      and not exists (select 1 from public.result_proposals as proposal
        where proposal.match_id = match.id and proposal.status = 'pending');
    if not found then return jsonb_build_object('assignment', 'not_requested'); end if;
    already_linked := true;
  else
  select array_agg(match.id) into candidate_ids
  from public.matches as match
  join public.seasons as season on season.id = match.season_id
  where season.results_entry_enabled
    and season.is_active
    and (match.competition_stage = 'league' or (season.tournament_mode = 'knockout_redraw'
      and match.competition_stage in ('quarterfinal', 'semifinal', 'final')))
    and (p_match_id is null or match.id = p_match_id)
    and match.cancelled_at is null and match.actual_sets is null and match.result_details is null
    and match.match_at > now()
    and (match.match_at at time zone 'Europe/Berlin')::date = (booking.starts_at at time zone 'Europe/Berlin')::date
    and match.match_at between booking.starts_at - interval '15 minutes' and booking.starts_at + interval '15 minutes'
    and (select count(distinct lineup.player_id) from public.match_players as lineup where lineup.match_id = match.id) = 4
    and not exists (select 1 from public.result_proposals as proposal where proposal.match_id = match.id and proposal.status = 'pending')
    and not exists (select 1 from private.court_bookings as assigned where assigned.match_id = match.id and assigned.cancelled_at is null);
  if coalesce(cardinality(candidate_ids), 0) = 0 then
    return jsonb_build_object('assignment', 'not_requested');
  end if;
  -- Der zeitlich nächste Termin entscheidet; bei gleichem Abstand zuerst
  -- der frühere Termin. Nur identische passende Termine bleiben mehrdeutig.
  select match.match_at into candidate_time
  from public.matches as match where match.id = any(candidate_ids)
  order by abs(extract(epoch from match.match_at - booking.starts_at)), match.match_at
  limit 1;
  if (select count(*) from public.matches as match
      where match.id = any(candidate_ids) and match.match_at = candidate_time) > 1 then
    return jsonb_build_object('assignment', 'ambiguous_match');
  end if;
  select match.* into selected_match
  from public.matches as match
  where match.id = any(candidate_ids) and match.match_at = candidate_time
  for update of match;
  if not found then return jsonb_build_object('assignment', 'not_requested'); end if;

  update private.court_bookings
  set match_id = selected_match.id, assigned_at = now(), assigned_by = null, updated_at = now()
  where id = booking.id;
  update private.court_bookings
  set cancellation_resolved_at = now(), cancellation_resolved_by = null,
      cancellation_resolution = 'replaced', updated_at = now()
  where match_id = selected_match.id and cancelled_at is not null and cancellation_resolved_at is null;
  update public.matches set match_at = booking.starts_at where id = selected_match.id;
  end if;

  -- Nur für den bestehenden internen Schlägerabgleich: Die Automatik ist
  -- unabhängig vom Mailweiterleiter, erhält aber keine zusätzlichen Kontorechte.
  select profile.id into sync_user_id
  from public.profiles as profile join auth.users as account on account.id = profile.id
  where account.email_confirmed_at is not null and (
    profile.app_role = 'admin' or exists (select 1 from public.match_players as member
      where member.match_id = selected_match.id and member.player_id = profile.player_id))
  order by case when profile.app_role = 'admin' then 1 else 0 end, profile.id limit 1;
  return jsonb_build_object('assignment', case when already_linked then 'already_assigned' else 'assigned' end,
    'matchId', selected_match.id, 'actorUserId', sync_user_id);
end;
$$;

create or replace function private.schedule_match_with_court_booking(
  p_match_id text,
  p_match_at timestamp without time zone,
  p_court_booking_id bigint
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  current_profile record;
  selected_match record;
  selected_booking private.court_bookings%rowtype;
  user_team smallint;
  scheduled_at timestamptz;
begin
  if current_user_id is null then raise exception 'Nicht angemeldet.'; end if;
  if not private.user_email_is_confirmed(current_user_id) then
    raise exception 'Bitte zuerst die E-Mail-Adresse bestätigen.';
  end if;
  if p_match_at is null then raise exception 'Bitte Datum und Uhrzeit angeben.'; end if;
  if extract(minute from p_match_at) not in (0, 30) or extract(second from p_match_at) <> 0 then
    raise exception 'Bitte eine volle oder halbe Stunde auswählen.';
  end if;
  perform pg_advisory_xact_lock(20261113, 1400);

  select profile.* into current_profile
  from public.profiles as profile
  where profile.id = current_user_id;
  if not found then raise exception 'Kein Profil für dieses Konto gefunden.'; end if;

  select match.* into selected_match
  from public.matches as match
  join public.seasons as season on season.id = match.season_id
  where match.id = p_match_id and season.results_entry_enabled
  for update of match;
  if not found then raise exception 'Partie nicht gefunden.'; end if;
  if selected_match.cancelled_at is not null then raise exception 'Diese Partie wird nicht gewertet.'; end if;
  if selected_match.actual_sets is not null or selected_match.result_details is not null then
    raise exception 'Die Partie besitzt bereits ein offizielles Ergebnis.';
  end if;
  if exists (
    select 1 from public.result_proposals as proposal
    where proposal.match_id = p_match_id and proposal.status = 'pending'
  ) then
    raise exception 'Für diese Partie wartet bereits ein Ergebnis auf Bestätigung.';
  end if;

  select member.team into user_team
  from public.match_players as member
  where member.match_id = p_match_id and member.player_id = current_profile.player_id;
  if current_profile.app_role is distinct from 'admin' and user_team is null then
    raise exception 'Nur beteiligte Spieler dürfen die Partie terminieren.';
  end if;

  scheduled_at := p_match_at at time zone 'Europe/Berlin';

  if p_court_booking_id is not null then
    select booking.* into selected_booking
    from private.court_bookings as booking
    where booking.id = p_court_booking_id
    for update;
    if not found or selected_booking.cancelled_at is not null or selected_booking.starts_at <= now()
      or selected_booking.training_session_id is not null then
      raise exception 'Diese Platzbuchung ist nicht mehr verfügbar.';
    end if;
    if selected_booking.starts_at <> scheduled_at then
      raise exception 'Termin und Platzbuchung stimmen nicht überein.';
    end if;
    if selected_booking.match_id is not null and selected_booking.match_id <> p_match_id then
      raise exception 'Diese Platzbuchung wurde bereits einer anderen Partie zugeordnet.';
    end if;
  elsif exists (
    select 1 from private.court_bookings as booking
    where booking.match_id = p_match_id
      and booking.cancelled_at is not null
      and booking.cancellation_resolved_at is null
      and selected_match.match_at = booking.starts_at
  ) then
    raise exception 'Bitte zuerst eine neue Platzbuchung zuordnen oder den Termin aufheben.';
  end if;

  -- Eine weiterhin aktive alte Buchung bleibt nur verknüpft, wenn derselbe
  -- Zeitpunkt gespeichert wird. Andernfalls wird sie wieder frei zuordenbar.
  update private.court_bookings as booking
  set match_id = null, assigned_at = null, assigned_by = null, updated_at = now()
  where booking.match_id = p_match_id
    and booking.cancelled_at is null
    and (
      p_court_booking_id is not null and booking.id <> p_court_booking_id
      or p_court_booking_id is null and booking.starts_at <> scheduled_at
    );

  if p_court_booking_id is not null then
    update private.court_bookings as booking
    set match_id = p_match_id,
        assigned_at = now(),
        assigned_by = current_user_id,
        updated_at = now()
    where booking.id = p_court_booking_id;

    update private.court_bookings as booking
    set cancellation_resolved_at = now(),
        cancellation_resolved_by = current_user_id,
        cancellation_resolution = 'replaced',
        updated_at = now()
    where booking.match_id = p_match_id
      and booking.cancelled_at is not null
      and booking.cancellation_resolved_at is null;
  end if;

  update public.matches set match_at = scheduled_at where id = p_match_id;

  if p_court_booking_id is null then
    -- Bereits importierte Buchungen werden beim Terminieren mit berücksichtigt.
    select booking.* into selected_booking from private.court_bookings as booking
    where booking.match_id is null and booking.training_session_id is null
      and not booking.manual_assignment_only
      and booking.cancelled_at is null and booking.starts_at > now()
      and lower(regexp_replace(trim(booking.organizer), '\s+', ' ', 'g')) = 'headsquare united'
      and (booking.starts_at at time zone 'Europe/Berlin')::date = p_match_at::date
      and booking.starts_at between scheduled_at - interval '15 minutes' and scheduled_at + interval '15 minutes'
    order by booking.received_at, booking.id limit 1 for update;
    if found then
      perform private.auto_assign_league_court_booking(selected_booking.id, p_match_id);
    end if;
  end if;
end;
$$;

notify pgrst, 'reload schema';
commit;
