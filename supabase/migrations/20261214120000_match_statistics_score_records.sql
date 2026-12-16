begin;

-- Höchster Sieg und höchste Niederlage in der Partiestatistik.
-- Gezählt werden bestätigte offizielle Partien vor der Partie (keine Trainings),
-- gemessen an der Spieldifferenz der regulären Sätze ohne Match-Tie-Break.
-- facts: Der bisherige höchste Sieg eines Beteiligten, bei dem ein anderer
--   Beteiligter in derselben Rolle wie heute dabei war (damals und heute Partner
--   oder damals und heute Gegner). Nur Siege, keine Niederlagen.
-- impacts: Nach der Partie ein neuer höchster Sieg oder eine neue höchste
--   Niederlage; ein gleich hoher Wert gilt als eingestellter Rekord
--   (scoreRecordWinEqualed/scoreRecordLossEqualed). Außerdem der erste Sieg
--   überhaupt (firstWin, previous = Zahl der Partien davor).
create function private.match_detail_score_records(p_match_id text)
returns jsonb language sql stable set search_path = '' as $$
  with target as (
    select m.id, m.result_details, m.winner, m.match_at,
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
    select h.player_id, h.event_id, h.event_at, h.kind, h.season_id, h.season_label, h.team, h.partner_ids, h.opponent_ids,
      h.result_details, h.outcome,
      case when h.team = 1 then g[1] - g[2] else g[2] - g[1] end as diff
    from cut
    cross join lateral private.match_detail_history(array(select player_id from participants), cut.cutoff, cut.cutoff_id, false) h
    cross join lateral (select private.profile_regular_game_totals(h.result_details) as g) games
    where h.kind <> 'training' and h.outcome in ('win', 'loss')
  ), bests as (
    select player_id, outcome,
      max(case when outcome = 'win' then diff else -diff end) as best
    from scored group by player_id, outcome
  ), records as (
    select scored.*, bests.best as margin,
      count(*) over (partition by scored.player_id, scored.outcome) as ties
    from scored
    join bests on bests.player_id = scored.player_id and bests.outcome = scored.outcome
    where bests.best > 0
      and case when scored.outcome = 'win' then scored.diff else -scored.diff end = bests.best
  ), facts as (
    select coalesce(jsonb_agg(jsonb_build_object(
      'playerId', records.player_id, 'otherId', other.player_id, 'otherName', p.display_name,
      'role', case when other.team = me.team then 'partner' else 'opponent' end,
      'matchId', records.event_id, 'date', records.event_at, 'seasonId', records.season_id, 'season', records.season_label,
      'stage', records.kind, 'result', records.result_details, 'team', records.team,
      'margin', records.margin, 'ties', records.ties
    ) order by records.player_id, records.event_at, other.player_id), '[]'::jsonb) as items
    from records
    join participants me on me.player_id = records.player_id
    join participants other on other.player_id <> records.player_id
    join public.players p on p.id = other.player_id
    where records.outcome = 'win'
      and ((other.team = me.team and other.player_id = any(records.partner_ids))
        or (other.team <> me.team and other.player_id = any(records.opponent_ids)))
  ), current_match as (
    select me.player_id, me.team, cut.result_details,
      case when me.team = 1 then g[1] - g[2] else g[2] - g[1] end as diff,
      case when cut.winner = me.team then 'win' else 'loss' end as outcome,
      case when cut.winner = me.team then 1 else -1 end * case when me.team = 1 then g[1] - g[2] else g[2] - g[1] end as margin
    from cut
    cross join participants me
    cross join lateral (select private.profile_regular_game_totals(cut.result_details) as g) games
    where cut.completed
  ), first_wins as (
    select current_match.*, (select count(*) from scored where scored.player_id = current_match.player_id) as previous
    from current_match
    where current_match.outcome = 'win'
      and not exists (select 1 from scored where scored.player_id = current_match.player_id and scored.outcome = 'win')
  ), impact_items as (
    select jsonb_build_object(
      'kind', case when current_match.outcome = 'win' then 'scoreRecordWin' else 'scoreRecordLoss' end
        || case when current_match.margin = bests.best then 'Equaled' else '' end,
      'playerId', current_match.player_id, 'margin', current_match.margin,
      'result', current_match.result_details, 'team', current_match.team
    ) as item, current_match.team, current_match.player_id, 0 as position
    from current_match
    join bests on bests.player_id = current_match.player_id and bests.outcome = current_match.outcome
    where current_match.margin > 0 and current_match.margin >= bests.best
    union all
    select jsonb_build_object('kind', 'firstWin', 'playerId', first_wins.player_id, 'previous', first_wins.previous,
      'team', first_wins.team), first_wins.team, first_wins.player_id, 1
    from first_wins
  ), impacts as (
    select coalesce(jsonb_agg(item order by team, player_id, position), '[]'::jsonb) as items from impact_items
  )
  select jsonb_build_object('facts', facts.items, 'impacts', impacts.items) from facts, impacts
;
$$;
revoke all on function private.match_detail_score_records(text) from public, anon, authenticated;

alter function public.get_public_match_detail(text) rename to get_public_match_detail_without_score_records;
alter function public.get_public_match_detail_without_score_records(text) set schema private;
revoke all on function private.get_public_match_detail_without_score_records(text) from public, anon, authenticated;

create function public.get_public_match_detail(p_match_id text)
returns jsonb language sql stable security definer set search_path = '' as $$
  with base as (
    select private.get_public_match_detail_without_score_records(p_match_id) as payload
  ), records as (
    select case when payload ->> 'availability' in ('preview', 'analysis')
      then private.match_detail_score_records(p_match_id) end as value
    from base
  )
  select case when records.value is null then base.payload
    else base.payload || jsonb_build_object(
      'scoreRecords', records.value -> 'facts',
      'impacts', coalesce(base.payload -> 'impacts', '[]'::jsonb)
        || case when base.payload ->> 'availability' = 'analysis' then records.value -> 'impacts' else '[]'::jsonb end
    ) end
  from base, records;
$$;
revoke all on function public.get_public_match_detail(text) from public;
grant execute on function public.get_public_match_detail(text) to anon, authenticated;

notify pgrst, 'reload schema';
commit;
