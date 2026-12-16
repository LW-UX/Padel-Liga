begin;

-- Fluch gebrochen: Ein Spieler hat seine letzten mindestens drei Duelle gegen
-- einen Gegner dieser Partie alle verloren. Duelle sind bestätigte offizielle
-- Partien einschließlich Final Four mit beiden Spielern in verschiedenen Teams,
-- keine Trainings, über Saisongrenzen hinweg.
-- Vorschau: curseBreakPossible für alle Beteiligten mit solcher Serie.
-- Analyse: curseBroken nur für die Sieger; die Partie selbst zählt nicht mit.
-- Felder: otherId, otherName und losses (Niederlagen in Folge).
create function private.match_detail_curses(p_match_id text)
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
    select h.player_id, other.player_id as other_id, other.display_name as other_name, h.outcome,
      row_number() over (partition by h.player_id, other.player_id order by h.event_at desc, h.event_id desc) as position
    from cut
    cross join lateral private.match_detail_history(
      array(select player_id from candidates), cut.cutoff, cut.cutoff_id, false) h
    join candidates me on me.player_id = h.player_id
    join participants other on other.team <> me.team and other.player_id = any(h.opponent_ids)
    where h.kind <> 'training' and h.outcome in ('win', 'loss')
  ), streaks as (
    select player_id, other_id, other_name,
      coalesce(min(position) filter (where outcome <> 'loss'), max(position) + 1) - 1 as losses
    from duels group by player_id, other_id, other_name
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'kind', case when cut.completed then 'curseBroken' else 'curseBreakPossible' end,
    'playerId', player_id, 'otherId', other_id, 'otherName', other_name, 'losses', losses
  ) order by player_id, other_id), '[]'::jsonb)
  from streaks cross join cut where losses >= 3;
$$;
revoke all on function private.match_detail_curses(text) from public, anon, authenticated;

alter function public.get_public_match_detail(text) rename to get_public_match_detail_without_curses;
alter function public.get_public_match_detail_without_curses(text) set schema private;
revoke all on function private.get_public_match_detail_without_curses(text) from public, anon, authenticated;

create function public.get_public_match_detail(p_match_id text)
returns jsonb language sql stable security definer set search_path = '' as $$
  with base as (
    select private.get_public_match_detail_without_curses(p_match_id) as payload
  )
  select case when base.payload ->> 'availability' in ('preview', 'analysis')
    then base.payload || jsonb_build_object('impacts',
      coalesce(base.payload -> 'impacts', '[]'::jsonb) || private.match_detail_curses(p_match_id))
    else base.payload end
  from base;
$$;
revoke all on function public.get_public_match_detail(text) from public;
grant execute on function public.get_public_match_detail(text) to anon, authenticated;

notify pgrst, 'reload schema';
commit;
