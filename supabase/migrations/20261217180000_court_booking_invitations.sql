begin;

-- A Playtomic "Match-Einladung" proves that the league account was added as a
-- player to someone else's booking. Such bookings count like bookings in the
-- league account's name for automatic league/cup assignment.
alter table private.court_bookings
  add column league_account_invited boolean not null default false;

do $$
declare
  definition text;
  scheduler regprocedure := coalesce(
    to_regprocedure('private.schedule_match_before_overlap_check(text,timestamp without time zone,bigint)'),
    to_regprocedure('private.schedule_match_with_court_booking(text,timestamp without time zone,bigint)'));
  organizer constant text := 'lower(regexp_replace(trim(booking.organizer), ''\s+'', '' '', ''g''))';
  import_filter constant text := 'or ' || organizer || ' <> ''headsquare united'' then';
  schedule_filter constant text := 'and ' || organizer || ' = ''headsquare united''';
begin
  definition := pg_get_functiondef('private.auto_assign_league_court_booking(bigint,text)'::regprocedure);
  if strpos(definition, import_filter) = 0 then
    raise exception 'Unexpected automatic court booking assignment definition';
  end if;
  execute replace(definition, import_filter,
    'or (' || organizer || ' <> ''headsquare united'' and not booking.league_account_invited) then');

  definition := pg_get_functiondef(scheduler);
  if strpos(definition, schedule_filter) = 0 then
    raise exception 'Unexpected match scheduling definition';
  end if;
  execute replace(definition, schedule_filter,
    'and (' || organizer || ' = ''headsquare united'' or booking.league_account_invited)');
end;
$$;

-- Invitations from an authorized import path. A training at exactly the same
-- start takes precedence over the automatic league/cup assignment.
create function public.record_court_booking_invitation(
  p_court_name text,
  p_organizer text,
  p_starts_at timestamptz,
  p_ends_at timestamptz,
  p_source_occurred_at timestamptz,
  p_source_precision_seconds integer,
  p_forwarder_email text,
  p_match_number integer,
  p_season_hint text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  recorded jsonb;
  booking private.court_bookings%rowtype;
  training_ids bigint[];
  free_training_ids bigint[];
begin
  if coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' then
    raise exception 'Nicht erlaubt.';
  end if;
  perform pg_advisory_xact_lock(20261113, 1400);

  if p_match_number is not null then
    -- An explicit instruction keeps its own rules and never falls back.
    recorded := public.record_court_booking_with_match(
      null, null, p_court_name, p_organizer, p_starts_at, p_ends_at, false,
      p_source_occurred_at, p_source_precision_seconds, p_forwarder_email, p_match_number, p_season_hint
    );
    if recorded ->> 'status' = 'active' then
      update private.court_bookings set league_account_invited = true, updated_at = now()
      where id = (recorded ->> 'bookingId')::bigint and not league_account_invited;
    end if;
    return recorded;
  end if;

  recorded := public.record_court_booking(
    null, null, p_court_name, p_organizer, p_starts_at, p_ends_at, false,
    p_source_occurred_at, p_source_precision_seconds
  );
  if recorded ->> 'status' <> 'active' then
    return recorded || jsonb_build_object('assignment', 'not_requested');
  end if;

  update private.court_bookings set league_account_invited = true, updated_at = now()
  where id = (recorded ->> 'bookingId')::bigint and not league_account_invited;
  select * into booking from private.court_bookings
  where id = (recorded ->> 'bookingId')::bigint for update;

  if booking.match_id is null and booking.training_session_id is null
    and not booking.manual_assignment_only and booking.starts_at > now() then
    -- Same rule as for private forwards: every scheduled training at this
    -- start counts, including one that already has a court.
    perform 1 from public.training_sessions as training
    where training.status = 'scheduled'
      and training.played_on = (booking.starts_at at time zone 'Europe/Berlin')::date
      and private.training_session_at(training.played_on, training.display_time) = booking.starts_at
    for no key update;
    select coalesce(array_agg(training.id order by training.id), '{}'),
      coalesce(array_agg(training.id order by training.id) filter (where not exists (
        select 1 from private.court_bookings as assigned
        where assigned.training_session_id = training.id and assigned.cancelled_at is null
      )), '{}')
    into training_ids, free_training_ids
    from public.training_sessions as training
    where training.status = 'scheduled'
      and training.played_on = (booking.starts_at at time zone 'Europe/Berlin')::date
      and private.training_session_at(training.played_on, training.display_time) = booking.starts_at;

    if cardinality(training_ids) = 1 and cardinality(free_training_ids) = 1 then
      update private.court_bookings
      set training_session_id = free_training_ids[1], assigned_at = now(), assigned_by = null, updated_at = now()
      where id = booking.id;
      return recorded || jsonb_build_object('assignment', 'training_assigned');
    elsif cardinality(free_training_ids) > 0 then
      return recorded || jsonb_build_object('assignment', 'ambiguous_training');
    end if;
  end if;

  return recorded || private.auto_assign_league_court_booking(booking.id);
end;
$$;

revoke all on function public.record_court_booking_invitation(
  text, text, timestamptz, timestamptz, timestamptz, integer, text, integer, text
) from public, anon, authenticated;
grant execute on function public.record_court_booking_invitation(
  text, text, timestamptz, timestamptz, timestamptz, integer, text, integer, text
) to service_role;

notify pgrst, 'reload schema';
commit;
