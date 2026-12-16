begin;

-- Spieltipps der Partievorschau: rohe Zähler je Spieler, keine Texte.
-- Grundlage sind ausschließlich bestätigte Pflichtspiele (Liga, Cup, Final Four)
-- vor der betrachteten Partie über Saisongrenzen hinweg, keine Trainings; in der
-- verborgenen Test-Saison nur deren eigene Partien.
-- Satzwerte stammen aus dem Ergebnis, Spielwerte aus dem nachgetragenen
-- Spielverlauf (jeweils letzte Version) und dem Final-Four-Liveticker.
-- Satz- und Match-Tiebreaks zählen nicht als Aufschlagspiele. Fehlende
-- Aufschläger regulärer Spiele werden aus der festen Viererrotation desselben
-- Satzes abgeleitet, wenn die eingetragenen Aufschläger dort eindeutig sind.
-- "league" enthält dieselben Zähler über alle Spieler als Ligaschnitt.
create function private.match_detail_player_hints(p_match_id text)
returns jsonb language sql stable set search_path = '' as $$
  with target as (
    select m.id, m.match_at,
      (m.winner is not null and m.actual_sets is not null) as completed,
      (not s.counts_for_profile and s.id in ('test-2026', '2026-test')) as test_mode
    from public.matches m join public.seasons s on s.id = m.season_id
    where m.id = p_match_id
  ), cut as (
    select target.*,
      case when completed then match_at else now() end as cutoff,
      case when completed or test_mode then id else chr(65535) end as cutoff_id
    from target
  ), participants as (
    select mp.player_id from public.match_players mp where mp.match_id = p_match_id
  ), events as materialized (
    select h.player_id, h.event_id as match_id, h.team, h.outcome, h.result_details
    from cut
    cross join lateral private.match_detail_history(
      array(select p.id from public.players p), cut.cutoff, cut.cutoff_id, false) h
    where h.kind <> 'training' and h.outcome in ('win', 'loss')
  ), match_ids as (
    select distinct match_id from events
  ), sets as (
    select e.player_id, e.match_id, x.ordinal,
      case when e.team = 1 then x.one else x.two end as own,
      case when e.team = 1 then x.two else x.one end as opp
    from events e
    cross join lateral (
      select (r.capture)[1]::integer as one, (r.capture)[2]::integer as two, r.ordinal
      from regexp_matches(regexp_replace(coalesce(e.result_details, ''), '\([^)]*\)', '', 'g'),
        '([0-9]+)\s*:\s*([0-9]+)', 'g') with ordinality as r(capture, ordinal)
    ) x
  ), per_match as (
    select e.player_id, e.match_id, e.outcome,
      bool_or(s.ordinal = 1 and s.own > s.opp) as set1_won,
      bool_or(s.ordinal = 2 and s.own <= 7 and s.opp <= 7) as set2_regular,
      bool_or(s.ordinal = 2 and s.own <= 7 and s.opp <= 7 and s.own > s.opp) as set2_won,
      count(*) filter (where s.ordinal >= 3) > 0 as decider,
      count(*) filter (where s.own <= 7 and s.opp <= 7) as regular_sets,
      count(*) filter (where s.own <= 7 and s.opp <= 7 and greatest(s.own, s.opp) = 7) as close_sets,
      count(*) filter (where s.own <= 7 and s.opp <= 7 and greatest(s.own, s.opp) = 7 and s.own > s.opp) as close_set_wins,
      count(*) filter (where s.own = 6 and s.opp <= 1) as clean_won,
      count(*) filter (where s.opp = 6 and s.own <= 1) as clean_lost
    from events e join sets s on s.player_id = e.player_id and s.match_id = e.match_id
    group by e.player_id, e.match_id, e.outcome
  ), team_ratings as (
    select c.match_id, mp.team::integer as team,
      min(c.old_elo) * 0.7 + max(c.old_elo) * 0.3 as rating
    from public.match_elo_changes c
    join public.match_players mp on mp.match_id = c.match_id and mp.player_id = c.player_id
    where c.match_id in (select match_id from match_ids)
    group by c.match_id, mp.team
    having count(*) = 2
  ), chances as (
    select e.player_id, e.match_id,
      1 / (1 + power(10::numeric, (opp.rating - own.rating) / 500)) as probability
    from events e
    join team_ratings own on own.match_id = e.match_id and own.team = e.team
    join team_ratings opp on opp.match_id = e.match_id and opp.team <> e.team
  ), latest_history as (
    select distinct on (h.match_id) h.match_id, h.sections
    from private.league_match_history h
    where h.match_id in (select match_id from match_ids)
    order by h.match_id, h.version desc
  ), history_raw as (
    select lh.match_id, sec.ordinal as set_number, g.ordinal as game_number,
      g.winner::integer as winner, nullif(sec.section -> 'servers' ->> (g.ordinal::integer - 1), '') as server_id
    from latest_history lh
    cross join lateral jsonb_array_elements(lh.sections) with ordinality as sec(section, ordinal)
    cross join lateral jsonb_array_elements_text(sec.section -> 'winners') with ordinality as g(winner, ordinal)
    join public.matches m on m.id = lh.match_id
    -- Nur reguläre Sätze: Der zugehörige Ergebnissatz hat höchstens sieben Spiele je Team.
    where exists (
      select 1
      from regexp_matches(regexp_replace(coalesce(m.result_details, ''), '\([^)]*\)', '', 'g'),
        '([0-9]+)\s*:\s*([0-9]+)', 'g') with ordinality as r(capture, ordinal)
      where r.ordinal = sec.ordinal and (r.capture)[1]::integer <= 7 and (r.capture)[2]::integer <= 7
    )
  ), history_scored as (
    select r.*,
      coalesce(count(*) filter (where r.winner = 1) over previous_games, 0) as before_one,
      coalesce(count(*) filter (where r.winner = 2) over previous_games, 0) as before_two
    from history_raw r
    window previous_games as (partition by r.match_id, r.set_number order by r.game_number
      rows between unbounded preceding and 1 preceding)
  ), history_games as (
    select g.match_id, g.winner, g.before_one, g.before_two,
      case when g.before_one = 6 and g.before_two = 6 then null
        else coalesce(g.server_id, (
          select case when count(distinct o.server_id) = 1 then min(o.server_id) end
          from history_scored o
          where o.match_id = g.match_id and o.set_number = g.set_number and o.server_id is not null
            and (o.game_number - 1) % 4 = (g.game_number - 1) % 4
            and not (o.before_one = 6 and o.before_two = 6)
        )) end as server_id
    from history_scored g
    -- Der Satz-Tiebreak bei 6:6 ist kein Spiel mit einzelnem Aufschläger.
    where not (g.before_one = 6 and g.before_two = 6)
  ), live_sessions as (
    select distinct on (ls.match_id) ls.id, ls.match_id
    from public.live_match_sessions ls
    where ls.status = 'finished' and ls.match_id in (select match_id from match_ids)
      and ls.match_id not in (select match_id from latest_history)
    order by ls.match_id, ls.revision desc
  ), live_games as (
    select ls.match_id, e.winning_team::integer as winner,
      e.team_one_games_after - (e.winning_team = 1)::integer as before_one,
      e.team_two_games_after - (e.winning_team = 2)::integer as before_two,
      e.server_player_id as server_id
    from live_sessions ls
    join public.live_match_events e on e.session_id = ls.id
    where e.voided_at is null and e.event_type in ('game', 'point') and e.game_ended
      and e.winning_team in (1, 2)
      and not coalesce((e.before_state ->> 'isTiebreak')::boolean, false)
  ), games as (
    select * from history_games
    union all
    select * from live_games
  ), player_games as (
    select e.player_id, g.winner = e.team as won,
      g.server_id = e.player_id as own_serve,
      server.team is not null and server.team::integer <> e.team as return_game,
      least(g.before_one, g.before_two) >= 4 as late,
      g.before_one + g.before_two < 3 as start
    from events e
    join games g on g.match_id = e.match_id
    left join public.match_players server on server.match_id = g.match_id and server.player_id = g.server_id
  ), set_counts as (
    select pm.player_id,
      count(*) as matches,
      count(*) filter (where pm.outcome = 'win') as wins,
      count(*) filter (where pm.decider) as deciders,
      count(*) filter (where pm.decider and pm.outcome = 'win') as decider_wins,
      count(*) filter (where pm.decider or pm.close_sets > 0) as close_matches,
      sum(pm.close_sets) as close_sets,
      sum(pm.close_set_wins) as close_set_wins,
      count(*) filter (where pm.set1_won) as set1_wins,
      count(*) filter (where pm.set2_regular) as set2_played,
      count(*) filter (where pm.set2_won) as set2_wins,
      count(*) filter (where not coalesce(pm.set1_won, false)) as lost_set1,
      count(*) filter (where not coalesce(pm.set1_won, false) and pm.outcome = 'win') as comebacks,
      sum(pm.regular_sets) as regular_sets,
      sum(pm.clean_won) as clean_sets_won,
      sum(pm.clean_lost) as clean_sets_lost,
      count(*) filter (where c.probability >= 0.55) as favorite_matches,
      count(*) filter (where c.probability >= 0.55 and pm.outcome = 'win') as favorite_wins,
      count(*) filter (where c.probability <= 0.45) as underdog_matches,
      count(*) filter (where c.probability <= 0.45 and pm.outcome = 'win') as underdog_wins
    from per_match pm
    left join chances c on c.player_id = pm.player_id and c.match_id = pm.match_id
    group by pm.player_id
  ), game_counts as (
    select player_id,
      count(*) filter (where own_serve) as service_games,
      count(*) filter (where own_serve and won) as service_held,
      count(*) filter (where return_game) as return_games,
      count(*) filter (where return_game and won) as breaks,
      count(*) filter (where late) as late_games,
      count(*) filter (where late and won) as late_won,
      count(*) filter (where start) as start_games,
      count(*) filter (where start and won) as start_won
    from player_games
    group by player_id
  ), counts as (
    select sc.player_id, jsonb_build_object(
      'matches', sc.matches, 'wins', sc.wins,
      'deciders', sc.deciders, 'deciderWins', sc.decider_wins,
      'closeMatches', sc.close_matches, 'closeSets', sc.close_sets, 'closeSetWins', sc.close_set_wins,
      'set1Wins', sc.set1_wins, 'set2Played', sc.set2_played, 'set2Wins', sc.set2_wins,
      'lostSet1', sc.lost_set1, 'comebacks', sc.comebacks,
      'regularSets', sc.regular_sets, 'cleanSetsWon', sc.clean_sets_won, 'cleanSetsLost', sc.clean_sets_lost,
      'favoriteMatches', sc.favorite_matches, 'favoriteWins', sc.favorite_wins,
      'underdogMatches', sc.underdog_matches, 'underdogWins', sc.underdog_wins,
      'serviceGames', coalesce(gc.service_games, 0), 'serviceHeld', coalesce(gc.service_held, 0),
      'returnGames', coalesce(gc.return_games, 0), 'breaks', coalesce(gc.breaks, 0),
      'lateGames', coalesce(gc.late_games, 0), 'lateWon', coalesce(gc.late_won, 0),
      'startGames', coalesce(gc.start_games, 0), 'startWon', coalesce(gc.start_won, 0)
    ) as value
    from set_counts sc left join game_counts gc on gc.player_id = sc.player_id
  ), league as (
    select jsonb_object_agg(key, total) as value
    from (
      select item.key, sum(item.value::numeric) as total
      from counts cross join lateral jsonb_each_text(counts.value) as item(key, value)
      group by item.key
    ) totals
  )
  select jsonb_build_object(
    'players', coalesce((
      select jsonb_object_agg(counts.player_id, counts.value)
      from counts where counts.player_id in (select player_id from participants)
    ), '{}'::jsonb),
    'league', coalesce((select value from league), '{}'::jsonb)
  );
$$;
revoke all on function private.match_detail_player_hints(text) from public, anon, authenticated;

alter function public.get_public_match_detail(text) rename to get_public_match_detail_without_player_hints;
alter function public.get_public_match_detail_without_player_hints(text) set schema private;
revoke all on function private.get_public_match_detail_without_player_hints(text) from public, anon, authenticated;

create function public.get_public_match_detail(p_match_id text)
returns jsonb language sql stable security definer set search_path = '' as $$
  with base as (
    select private.get_public_match_detail_without_player_hints(p_match_id) as payload
  )
  select case when base.payload ->> 'availability' = 'preview'
    then base.payload || jsonb_build_object('playerHints', private.match_detail_player_hints(p_match_id))
    else base.payload end
  from base;
$$;
revoke all on function public.get_public_match_detail(text) from public;
grant execute on function public.get_public_match_detail(text) to anon, authenticated;

notify pgrst, 'reload schema';
commit;
