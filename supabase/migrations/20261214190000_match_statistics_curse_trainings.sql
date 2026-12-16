begin;

-- Fluch mit Trainings: Wie beim Angstgegner zählen bestätigte Trainings mit
-- ihrer Profilgewichtung (Trainingssatz und Final-Four-Partie halb, volle
-- Partien ganz). Ein Fluch besteht, wenn die jüngsten Duelle gegen einen
-- Gegner dieser Partie ununterbrochen verloren wurden und ihr Gewicht zusammen
-- mindestens 3 ergibt. Duelle: beide Spieler in verschiedenen Teams.
-- Felder: losses (Zahl der Niederlagen), trainings (davon im Training).
create or replace function private.match_detail_curses(p_match_id text)
returns jsonb language sql stable set search_path = '' as $$
  with target as (
    select m.id, m.winner, m.match_at,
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
    select mp.player_id, mp.team::integer as team, p.display_name
    from public.match_players mp join public.players p on p.id = mp.player_id
    where mp.match_id = p_match_id
  ), candidates as (
    select participants.* from participants cross join cut
    where not cut.completed or participants.team = cut.winner
  ), duels as materialized (
    select h.player_id, other.player_id as other_id, other.display_name as other_name, h.outcome, h.kind, h.weight,
      row_number() over (partition by h.player_id, other.player_id order by h.event_at desc, h.event_id desc) as position
    from cut
    cross join lateral private.match_detail_history(
      array(select player_id from candidates), cut.cutoff, cut.cutoff_id, false) h
    join candidates me on me.player_id = h.player_id
    join participants other on other.team <> me.team and other.player_id = any(h.opponent_ids)
    where h.complete and h.weight > 0 and h.outcome in ('win', 'loss')
  ), runs as (
    select player_id, other_id, other_name,
      coalesce(min(position) filter (where outcome <> 'loss'), max(position) + 1) as first_other
    from duels group by player_id, other_id, other_name
  ), streaks as (
    select runs.player_id, runs.other_id, runs.other_name, count(*) as losses,
      count(*) filter (where duels.kind = 'training') as trainings, sum(duels.weight) as weight
    from runs join duels on duels.player_id = runs.player_id and duels.other_id = runs.other_id
      and duels.position < runs.first_other
    group by runs.player_id, runs.other_id, runs.other_name
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'kind', case when cut.completed then 'curseBroken' else 'curseBreakPossible' end,
    'playerId', player_id, 'otherId', other_id, 'otherName', other_name, 'losses', losses, 'trainings', trainings
  ) order by player_id, other_id), '[]'::jsonb)
  from streaks cross join cut where streaks.weight >= 3;
$$;
revoke all on function private.match_detail_curses(text) from public, anon, authenticated;

commit;
