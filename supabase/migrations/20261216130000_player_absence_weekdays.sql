begin;

alter table private.player_absences drop constraint player_absence_interval;
alter table private.player_absences alter column weekday type integer[]
  using case when weekday is not null then array[weekday] end;
alter table private.player_absences rename column weekday to weekdays;
alter table private.player_absences add constraint player_absence_interval check (
  (weekdays is null and starts_at is not null and ends_at is not null
    and isfinite(starts_at) and isfinite(ends_at) and starts_at < ends_at
    and starts_at_time is null and ends_at_time is null)
  or (weekdays is not null and array_ndims(weekdays) = 1 and cardinality(weekdays) > 0
    and weekdays <@ array[1, 2, 3, 4, 5, 6, 7] and starts_at is null and ends_at is null
    and starts_at_time is not null and ends_at_time is not null and starts_at_time < ends_at_time)
);

create function public.get_my_player_absences_v2()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(
    to_jsonb(absence) - 'player_id' order by weekdays[1] nulls last, starts_at_time, starts_at, id
  ), '[]'::jsonb)
  from private.player_absences absence
  where player_id = (select private.current_absence_player());
$$;

create function public.save_my_player_absence_v2(p_id uuid, p_starts_at timestamp without time zone,
  p_ends_at timestamp without time zone, p_weekdays integer[], p_starts_at_time time, p_ends_at_time time)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  player text := private.current_absence_player();
  selected_days integer[];
begin
  if player is null then
    raise exception 'Diese Einstellung ist nur für bestätigte Spielerkonten verfügbar.';
  end if;
  if p_weekdays is not null then
    if cardinality(p_weekdays) = 0 or array_ndims(p_weekdays) <> 1
      or not (p_weekdays <@ array[1, 2, 3, 4, 5]) then
      raise exception 'Wähle mindestens einen Wochentag von Montag bis Freitag aus.';
    end if;
    select array_agg(distinct day order by day) into selected_days from unnest(p_weekdays) as days(day);
  end if;
  perform pg_advisory_xact_lock(20261127, 1600);
  if p_id is null then
    insert into private.player_absences (player_id, starts_at, ends_at, weekdays, starts_at_time, ends_at_time)
    values (player, p_starts_at, p_ends_at, selected_days, p_starts_at_time, p_ends_at_time);
  else
    update private.player_absences set starts_at = p_starts_at, ends_at = p_ends_at, weekdays = selected_days,
      starts_at_time = p_starts_at_time, ends_at_time = p_ends_at_time
    where id = p_id and player_id = player;
    if not found then
      raise exception 'Die Abwesenheit wurde nicht gefunden.';
    end if;
  end if;
  return public.get_my_player_absences_v2();
end;
$$;

create function public.delete_my_player_absence_v2(p_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  player text := private.current_absence_player();
begin
  if player is null then
    raise exception 'Diese Einstellung ist nur für bestätigte Spielerkonten verfügbar.';
  end if;
  perform pg_advisory_xact_lock(20261127, 1600);
  delete from private.player_absences where id = p_id and player_id = player;
  return public.get_my_player_absences_v2();
end;
$$;

revoke all on function public.get_my_player_absences_v2(),
  public.save_my_player_absence_v2(uuid, timestamp without time zone, timestamp without time zone, integer[], time, time),
  public.delete_my_player_absence_v2(uuid) from public, anon, authenticated;
grant execute on function public.get_my_player_absences_v2(),
  public.save_my_player_absence_v2(uuid, timestamp without time zone, timestamp without time zone, integer[], time, time),
  public.delete_my_player_absence_v2(uuid) to authenticated;

-- Bereits geöffnete Seiten können weiterhin ihre Einträge mit einzelnen Tagen bearbeiten.
create or replace function public.get_my_player_absences()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(
    ((to_jsonb(absence) - 'player_id' - 'weekdays') || jsonb_build_object('weekday', weekdays[1]))
    order by weekdays[1] nulls last, starts_at_time, starts_at, id
  ), '[]'::jsonb)
  from private.player_absences absence
  where player_id = (select private.current_absence_player())
    and coalesce(cardinality(weekdays), 0) <= 1;
$$;

create or replace function public.save_my_player_absence(p_id uuid, p_starts_at timestamp without time zone,
  p_ends_at timestamp without time zone, p_weekday integer, p_starts_at_time time, p_ends_at_time time)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(20261127, 1600);
  if exists (select 1 from private.player_absences
    where id = p_id and player_id = private.current_absence_player() and cardinality(weekdays) > 1) then
    raise exception 'Lade die Seite neu, um diese Abwesenheit zu bearbeiten.';
  end if;
  perform public.save_my_player_absence_v2(p_id, p_starts_at, p_ends_at,
    case when p_weekday is not null then array[p_weekday] end, p_starts_at_time, p_ends_at_time);
  return public.get_my_player_absences();
end;
$$;

create or replace function public.delete_my_player_absence(p_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(20261127, 1600);
  if exists (select 1 from private.player_absences
    where id = p_id and player_id = private.current_absence_player() and cardinality(weekdays) > 1) then
    raise exception 'Lade die Seite neu, um diese Abwesenheit zu löschen.';
  end if;
  perform public.delete_my_player_absence_v2(p_id);
  return public.get_my_player_absences();
end;
$$;

create or replace function private.player_absence_blocks(p_players text[], p_from timestamptz, p_until timestamptz)
returns table (starts_at timestamptz, ends_at timestamptz)
language sql stable set search_path = '' as $$
  with absences as (
    select * from private.player_absences where player_id = any(p_players)
  ), windows as (
    select starts_at at time zone 'Europe/Berlin' as starts_at, ends_at at time zone 'Europe/Berlin' as ends_at
    from absences where weekdays is null
    union all
    select (local_day::date + starts_at_time) at time zone 'Europe/Berlin',
      (local_day::date + ends_at_time) at time zone 'Europe/Berlin'
    from absences
    cross join generate_series(
      date_trunc('day', p_from at time zone 'Europe/Berlin'),
      date_trunc('day', p_until at time zone 'Europe/Berlin'), interval '1 day'
    ) as days(local_day)
    where extract(isodow from local_day)::integer = any(weekdays)
  )
  select starts_at, ends_at from windows
  where starts_at < ends_at and starts_at < p_until and ends_at > p_from;
$$;

commit;
