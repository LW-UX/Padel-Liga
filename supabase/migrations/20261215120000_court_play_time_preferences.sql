begin;

alter table private.preferred_play_times drop constraint preferred_play_times_preference_check;
alter table private.preferred_play_times rename column preference to preferences;
alter table private.preferred_play_times
  alter column preferences type text[] using array[preferences],
  add constraint preferred_play_times_preferences_check check (
    cardinality(preferences) between 1 and 3
    and preferences <@ array['morning', 'midday', 'evening']
    and array_position(preferences, null) is null
  );

create function public.get_my_preferred_play_times()
returns text[] language sql stable security definer set search_path = '' as $$
  select coalesce((
    select preference.preferences
    from public.profiles profile
    join private.preferred_play_times preference on preference.player_id = profile.player_id
    where profile.id = (select auth.uid()) and profile.app_role in ('player', 'admin')
  ), array[]::text[]);
$$;

create function public.set_my_preferred_play_times(p_preferences text[])
returns text[] language plpgsql security definer set search_path = '' as $$
declare
  allowed constant text[] := array['morning', 'midday', 'evening'];
  player text;
  selected text[];
begin
  select profile.player_id into player from public.profiles profile
  where profile.id = (select auth.uid()) and profile.app_role in ('player', 'admin');
  if player is null or not private.user_email_is_confirmed((select auth.uid())) then
    raise exception 'Diese Einstellung ist nur für bestätigte Spielerkonten verfügbar.';
  end if;
  if exists (
    select 1 from unnest(p_preferences) as submitted(period)
    where period is null or period <> all(allowed)
  ) then
    raise exception 'Ungültige Spielzeitpräferenz.' using errcode = '22023';
  end if;
  selected := array(
    select period from unnest(allowed) with ordinality as possible(period, position)
    where period = any(p_preferences)
    order by position
  );
  if cardinality(selected) = 0 then
    delete from private.preferred_play_times where player_id = player;
  else
    insert into private.preferred_play_times (player_id, preferences) values (player, selected)
    on conflict (player_id) do update set preferences = excluded.preferences;
  end if;
  return selected;
end;
$$;

revoke all on function public.get_my_preferred_play_times(), public.set_my_preferred_play_times(text[])
  from public, anon, authenticated;
grant execute on function public.get_my_preferred_play_times(), public.set_my_preferred_play_times(text[]) to authenticated;

create or replace function public.get_my_preferred_play_time()
returns text language sql stable security definer set search_path = '' as $$
  select (public.get_my_preferred_play_times())[1];
$$;

create or replace function public.set_my_preferred_play_time(p_preference text)
returns text language sql security definer set search_path = '' as $$
  select (public.set_my_preferred_play_times(
    case when p_preference is null then array[]::text[] else array[p_preference] end
  ))[1];
$$;

create or replace function public.get_court_planning_subject(p_user_id uuid, p_match_id text,
  p_from timestamptz, p_until timestamptz)
returns jsonb language sql stable security definer set search_path = '' as $$
  with members as (
    select member.player_id, member.team,
      lower(trim(account.email)) as email, coalesce(preference.preferences, array[]::text[]) as preferences
    from public.match_players member
    left join public.profiles profile on profile.player_id = member.player_id
    left join auth.users account on account.id = profile.id and account.email_confirmed_at is not null
    left join private.preferred_play_times preference on preference.player_id = member.player_id
    where member.match_id = p_match_id
  ), permitted as (
    select match.id, array_agg(members.player_id order by members.player_id) as players
    from public.matches match
    join public.seasons season on season.id = match.season_id and season.results_entry_enabled
    cross join members
    where match.id = p_match_id and match.cancelled_at is null and match.actual_sets is null
      and match.result_details is null and p_until > p_from and p_until <= p_from + interval '17 days'
      and not exists (
        select 1 from public.result_proposals proposal
        where proposal.match_id = match.id and proposal.status = 'pending'
      )
      and exists (
        select 1 from public.profiles caller
        join members mine on mine.player_id = caller.player_id
        where caller.id = p_user_id and caller.app_role in ('player', 'admin')
          and private.user_email_is_confirmed(caller.id)
      )
    group by match.id
    having count(*) = 4 and count(*) filter (where members.team = 1) = 2
      and count(*) filter (where members.team = 2) = 2
  )
  select jsonb_build_object(
    'members', (select jsonb_agg(jsonb_build_object(
      'email', email, 'preference', preferences[1], 'preferences', preferences
    )) from members),
    'games', coalesce((
      select jsonb_agg(to_jsonb(game))
      from private.padel_schedule_blocks(permitted.players, p_match_id, null, p_from, p_until) game
    ), '[]'::jsonb),
    'bookings', coalesce((
      select jsonb_agg(jsonb_build_object('court_resource_id', booking.court_resource_id, 'court_name', booking.court_name,
        'starts_at', booking.starts_at, 'ends_at', booking.ends_at))
      from private.court_bookings booking
      where booking.cancelled_at is null and booking.starts_at < p_until and booking.ends_at > p_from
    ), '[]'::jsonb)
  ) from permitted;
$$;

commit;
