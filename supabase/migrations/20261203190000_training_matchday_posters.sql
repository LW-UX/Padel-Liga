begin;

create function public.get_public_training_feed(p_test_mode boolean, p_until date, p_include_matchday boolean)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  with eligible as (
    select session.id, session.status, session.played_on, session.display_time,
      session.player_ids, session.guest_names, start_time.training_at,
      coalesce(p_include_matchday, false)
        and session.played_on = (now() at time zone 'Europe/Berlin')::date as on_matchday
    from public.training_sessions as session
    cross join lateral (select private.training_session_at(session.played_on, session.display_time) as training_at) as start_time
    where (
        coalesce(p_test_mode, false)
        or not (session.player_ids && array['ludi_gmail', 'ludi_gmx', 'ludi_ionos', 'test_net']::text[])
      )
      and (p_until is null or session.played_on <= p_until)
      and session.status in ('scheduled', 'confirmed')
  ), selected as (
    select 'matchday' as bucket, item.* from eligible as item
    where item.on_matchday and item.status = 'scheduled'
      and item.training_at > now() - interval '75 minutes'
    union all
    select 'upcoming', item.* from (
      select * from eligible where status = 'scheduled' and not on_matchday and training_at > now()
      order by training_at, id limit 3
    ) as item
    union all
    select 'recent', item.* from (
      select * from eligible where status = 'confirmed'
      order by training_at desc, id desc limit 3
    ) as item
  ), entries as (
    select item.bucket, item.id, item.training_at, jsonb_build_object(
      'sessionId', item.id,
      'playedOn', item.played_on,
      'displayTime', to_char(item.display_time, 'HH24.MI'),
      'participants', (
        select jsonb_agg(jsonb_build_object(
          'id', case when item.guest_names ? member.player_id then null else member.player_id end,
          'displayName', private.training_participant_display_name(member.player_id, item.guest_names),
          'isGuest', item.guest_names ? member.player_id
        ) order by member.ordinality)
        from unnest(item.player_ids) with ordinality as member(player_id, ordinality)
      ),
      'roundCount', (select count(*)::integer from public.training_rounds as round where round.session_id = item.id),
      'completedSetCount', (
        select coalesce(sum((private.profile_training_metrics(round.result_details))[1]), 0)::integer
        from public.training_rounds as round where round.session_id = item.id
      )
    ) || case when item.bucket = 'matchday' then jsonb_build_object(
      'trainingAt', item.training_at,
      'courtCode', (
        select substring(upper(trim(booking.court_name)) from '(?:^|[[:space:]])(H[1-4]|C10|C[1-9])$')
        from private.court_bookings as booking
        where booking.training_session_id = item.id and booking.cancelled_at is null
          and booking.starts_at = item.training_at
      )
    ) else '{}'::jsonb end as payload
    from selected as item
  )
  select jsonb_build_object(
    'upcoming', coalesce(jsonb_agg(payload order by training_at, id) filter (where bucket = 'upcoming'), '[]'::jsonb),
    'recent', coalesce(jsonb_agg(payload order by training_at desc, id desc) filter (where bucket = 'recent'), '[]'::jsonb)
  ) || case when p_include_matchday then jsonb_build_object(
    'matchday', coalesce(jsonb_agg(payload order by training_at, id) filter (where bucket = 'matchday'), '[]'::jsonb)
  ) else '{}'::jsonb end
  from entries;
$$;

create or replace function public.get_public_training_feed(p_test_mode boolean, p_until date)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select public.get_public_training_feed(p_test_mode, p_until, false);
$$;

revoke all on function public.get_public_training_feed(boolean, date, boolean) from public;
grant execute on function public.get_public_training_feed(boolean, date, boolean) to anon, authenticated;
notify pgrst, 'reload schema';

commit;
