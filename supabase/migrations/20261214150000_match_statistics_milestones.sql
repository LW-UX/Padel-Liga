begin;

-- Jubiläen, Elo-Meilensteine und Saisonrekord in der Partiestatistik.
-- Sieg-Jubiläen: 10., 20. … 100. Sieg aus bestätigten offiziellen Partien
--   einschließlich Final Four über Saisongrenzen hinweg, keine Trainings. Jede
--   gewonnene Partie zählt als ein Sieg. Vorschau: winJubileePossible, Analyse
--   nach einem Sieg: winJubilee.
-- Elo-Meilensteine: erstmals über 800, 1000 … 2000 Elo, gemessen am bisherigen
--   Elo-Höchstwert. Vorschau: eloMilestonePossible (certain = schon mit dem
--   knappsten Sieg), Analyse: eloMilestone.
-- Saisonrekord: Nur in der Analyse, wenn die Partie nach Spieldifferenz der
--   regulären Sätze aktuell der höchste Sieg ihrer Saison ist (alle bestätigten,
--   Elo-wirksamen Partien der Saison); ties = Zahl gleich hoher Partien.
create function private.match_detail_milestones(p_match_id text)
returns jsonb language sql stable set search_path = '' as $$
  with target as (
    select m.id, m.season_id, s.label as season_label, m.result_details, m.winner, m.match_at,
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
    select mp.player_id, mp.team::integer as team from public.match_players mp where mp.match_id = p_match_id
  ), scored as materialized (
    select h.player_id, h.outcome
    from cut
    cross join lateral private.match_detail_history(array(select player_id from participants), cut.cutoff, cut.cutoff_id, false) h
    where h.kind <> 'training' and h.outcome in ('win', 'loss')
  ), wins as (
    select participants.player_id, participants.team,
      (select count(*) from scored where scored.player_id = participants.player_id and scored.outcome = 'win') as wins
    from participants
  ), jubilees as (
    select coalesce(jsonb_agg(jsonb_build_object(
      'kind', case when cut.completed then 'winJubilee' else 'winJubileePossible' end,
      'playerId', wins.player_id, 'number', wins.wins + 1, 'team', wins.team
    ) order by wins.team, wins.player_id), '[]'::jsonb) as items
    from wins cross join cut
    where (wins.wins + 1) % 10 = 0 and wins.wins + 1 <= 100
      and (not cut.completed or cut.winner = wins.team)
  ), season_matches as (
    select sm.id, case when sm.winner = 1 then g[1] - g[2] else g[2] - g[1] end as margin
    from target
    join public.matches sm on sm.season_id = target.season_id
    cross join lateral (select private.profile_regular_game_totals(sm.result_details) as g) games
    where sm.cancelled_at is null and sm.counts_for_elo and sm.winner is not null and sm.actual_sets is not null
  ), season_record as (
    select case when cut.completed and own.margin > 0 and own.margin = (select max(margin) from season_matches)
      then jsonb_build_object('margin', own.margin, 'season', cut.season_label,
        'ties', (select count(*) from season_matches where season_matches.margin = own.margin)) end as value
    from cut join season_matches own on own.id = cut.id
  )
  select jsonb_build_object('impacts', jubilees.items, 'seasonRecord', (select value from season_record))
  from jubilees
;
$$;
revoke all on function private.match_detail_milestones(text) from public, anon, authenticated;

alter function public.get_public_match_detail(text) rename to get_public_match_detail_without_milestones;
alter function public.get_public_match_detail_without_milestones(text) set schema private;
revoke all on function private.get_public_match_detail_without_milestones(text) from public, anon, authenticated;

create function public.get_public_match_detail(p_match_id text)
returns jsonb language sql stable security definer set search_path = '' as $$
  with base as (
    select private.get_public_match_detail_without_milestones(p_match_id) as payload
  ), extra as (
    select case when payload ->> 'availability' in ('preview', 'analysis')
      then private.match_detail_milestones(p_match_id) end as value
    from base
  ), elo_milestones as (
    select coalesce(jsonb_agg(case when base.payload ->> 'availability' = 'analysis'
        then jsonb_build_object('kind', 'eloMilestone', 'playerId', pl.player ->> 'playerId', 'threshold', milestone.threshold)
        else jsonb_build_object('kind', 'eloMilestonePossible', 'playerId', pl.player ->> 'playerId', 'threshold', milestone.threshold,
          'certain', coalesce(elo.win_min > milestone.threshold, false)) end
      order by pl.position), '[]'::jsonb) as items
    from base
    cross join lateral jsonb_array_elements(coalesce(base.payload -> 'players', '[]'::jsonb)) with ordinality pl(player, position)
    cross join lateral (
      select (pl.player -> 'elo' ->> 'peakBefore')::numeric as peak,
        (pl.player -> 'elo' ->> case when base.payload ->> 'availability' = 'analysis' then 'after' else 'winMax' end)::numeric as reached,
        (pl.player -> 'elo' ->> 'winMin')::numeric as win_min
    ) elo
    cross join lateral (
      select max(threshold) as threshold from unnest(array[800, 1000, 1200, 1400, 1600, 1800, 2000]) threshold
      where elo.peak <= threshold and elo.reached > threshold
    ) milestone
    where base.payload ->> 'availability' in ('preview', 'analysis') and milestone.threshold is not null
  )
  select case when extra.value is null then base.payload
    else base.payload || jsonb_build_object(
      'impacts', coalesce(base.payload -> 'impacts', '[]'::jsonb) || (extra.value -> 'impacts') || elo_milestones.items,
      'seasonRecord', extra.value -> 'seasonRecord'
    ) end
  from base, extra, elo_milestones;
$$;
revoke all on function public.get_public_match_detail(text) from public;
grant execute on function public.get_public_match_detail(text) to anon, authenticated;

notify pgrst, 'reload schema';
commit;
