begin;

create table private.player_absences (
  id uuid primary key default gen_random_uuid(),
  player_id text not null references public.players(id) on delete cascade,
  starts_at timestamp without time zone,
  ends_at timestamp without time zone,
  weekday integer,
  starts_at_time time,
  ends_at_time time,
  constraint player_absence_interval check (
    (weekday is null and starts_at is not null and ends_at is not null
      and isfinite(starts_at) and isfinite(ends_at) and starts_at < ends_at
      and starts_at_time is null and ends_at_time is null)
    or (weekday is not null and weekday between 1 and 7 and starts_at is null and ends_at is null
      and starts_at_time is not null and ends_at_time is not null and starts_at_time < ends_at_time)
  )
);
create index player_absences_player_id on private.player_absences (player_id);
alter table private.player_absences enable row level security;
revoke all on private.player_absences from public, anon, authenticated;

create function private.current_absence_player()
returns text language sql stable set search_path = '' as $$
  select profile.player_id
  from public.profiles profile
  where profile.id = (select auth.uid()) and profile.app_role in ('player', 'admin')
    and private.user_email_is_confirmed(profile.id);
$$;

create function public.get_my_player_absences()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(
    to_jsonb(absence) - 'player_id' order by weekday nulls last, starts_at_time, starts_at, id
  ), '[]'::jsonb)
  from private.player_absences absence
  where player_id = (select private.current_absence_player());
$$;

create function public.save_my_player_absence(p_id uuid, p_starts_at timestamp without time zone,
  p_ends_at timestamp without time zone, p_weekday integer, p_starts_at_time time, p_ends_at_time time)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  player text := private.current_absence_player();
begin
  if player is null then
    raise exception 'Diese Einstellung ist nur für bestätigte Spielerkonten verfügbar.';
  end if;
  perform pg_advisory_xact_lock(20261127, 1600);
  if p_id is null then
    insert into private.player_absences (player_id, starts_at, ends_at, weekday, starts_at_time, ends_at_time)
    values (player, p_starts_at, p_ends_at, p_weekday, p_starts_at_time, p_ends_at_time);
  else
    update private.player_absences set starts_at = p_starts_at, ends_at = p_ends_at, weekday = p_weekday,
      starts_at_time = p_starts_at_time, ends_at_time = p_ends_at_time
    where id = p_id and player_id = player;
    if not found then
      raise exception 'Die Abwesenheit wurde nicht gefunden.';
    end if;
  end if;
  return public.get_my_player_absences();
end;
$$;

create function public.delete_my_player_absence(p_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  player text := private.current_absence_player();
begin
  if player is null then
    raise exception 'Diese Einstellung ist nur für bestätigte Spielerkonten verfügbar.';
  end if;
  perform pg_advisory_xact_lock(20261127, 1600);
  delete from private.player_absences where id = p_id and player_id = player;
  return public.get_my_player_absences();
end;
$$;

create function private.player_absence_blocks(p_players text[], p_from timestamptz, p_until timestamptz)
returns table (starts_at timestamptz, ends_at timestamptz)
language sql stable set search_path = '' as $$
  with absences as (
    select * from private.player_absences where player_id = any(p_players)
  ), windows as (
    select starts_at at time zone 'Europe/Berlin' as starts_at, ends_at at time zone 'Europe/Berlin' as ends_at
    from absences where weekday is null
    union all
    select (local_day::date + starts_at_time) at time zone 'Europe/Berlin',
      (local_day::date + ends_at_time) at time zone 'Europe/Berlin'
    from absences
    cross join generate_series(
      date_trunc('day', p_from at time zone 'Europe/Berlin'),
      date_trunc('day', p_until at time zone 'Europe/Berlin'), interval '1 day'
    ) as days(local_day)
    where weekday = extract(isodow from local_day)
  )
  select starts_at, ends_at from windows
  where starts_at < ends_at and starts_at < p_until and ends_at > p_from;
$$;

revoke all on function private.current_absence_player(), private.player_absence_blocks(text[], timestamptz, timestamptz)
  from public, anon, authenticated;
revoke all on function public.get_my_player_absences(),
  public.save_my_player_absence(uuid, timestamp without time zone, timestamp without time zone, integer, time, time),
  public.delete_my_player_absence(uuid) from public, anon, authenticated;
grant execute on function public.get_my_player_absences(),
  public.save_my_player_absence(uuid, timestamp without time zone, timestamp without time zone, integer, time, time),
  public.delete_my_player_absence(uuid) to authenticated;

alter function public.get_court_planning_subject(uuid, text, timestamptz, timestamptz) set schema private;
revoke all on function private.get_court_planning_subject(uuid, text, timestamptz, timestamptz) from service_role;

create function public.get_court_planning_subject(p_user_id uuid, p_match_id text,
  p_from timestamptz, p_until timestamptz)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  subject jsonb := private.get_court_planning_subject(p_user_id, p_match_id, p_from, p_until);
  players text[];
begin
  if subject is null then return null; end if;
  select array_agg(player_id) into players from public.match_players where match_id = p_match_id;
  return subject || jsonb_build_object('absences', coalesce((
    select jsonb_agg(to_jsonb(absence)) from private.player_absence_blocks(players, p_from, p_until) absence
  ), '[]'::jsonb));
end;
$$;

revoke all on function public.get_court_planning_subject(uuid, text, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.get_court_planning_subject(uuid, text, timestamptz, timestamptz) to service_role;

create or replace function private.schedule_match_with_court_booking(p_match_id text,
  p_match_at timestamp without time zone, p_court_booking_id bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare
  starts timestamptz;
  ends timestamptz;
  players text[];
begin
  perform pg_advisory_xact_lock(20261127, 1600);
  perform private.schedule_match_before_overlap_check(p_match_id, p_match_at, p_court_booking_id);
  perform private.assert_manual_padel_schedule(p_match_id, null);
  select match.match_at, coalesce(booking.ends_at, match.match_at + interval '1 hour'),
    array(select player_id from public.match_players where match_id = p_match_id)
  into starts, ends, players
  from public.matches match
  left join private.court_bookings booking on booking.match_id = match.id
    and booking.cancelled_at is null and booking.starts_at = match.match_at
  where match.id = p_match_id;
  if ends > now() and exists (select 1 from private.player_absence_blocks(players, starts, ends)) then
    raise exception 'Diese Spielzeit überschneidet sich mit einer Abwesenheit.';
  end if;
end;
$$;

commit;
