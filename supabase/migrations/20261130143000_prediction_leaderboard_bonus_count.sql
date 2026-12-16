begin;

alter function public.get_prediction_leaderboard(text) rename to get_prediction_leaderboard_without_bonus_count;
alter function public.get_prediction_leaderboard_without_bonus_count(text) set schema private;
revoke all on function private.get_prediction_leaderboard_without_bonus_count(text) from public, anon, authenticated;

create function public.get_prediction_leaderboard(p_season_id text)
returns table (
  user_id uuid,
  display_name text,
  is_player boolean,
  is_benchmark boolean,
  company text,
  previous_prediction_winner boolean,
  previous_prediction_season_label text,
  previous_prediction_rank integer,
  predictions_count bigint,
  scored_count bigint,
  exact_count bigint,
  tendency_count bigint,
  near_count bigint,
  passive_count bigint,
  bonus_points bigint,
  points bigint,
  bonus_prediction_count bigint
)
language sql
stable
security definer
set search_path = ''
as $$
  with bonus_counts as (
    select selection.user_id, count(distinct selection.question_id) as question_count
    from public.prediction_bonus_selections as selection
    join public.prediction_bonus_questions as question on question.id = selection.question_id
    where question.season_id = p_season_id
    group by selection.user_id
  )
  select
    ranking.user_id,
    ranking.display_name,
    ranking.is_player,
    ranking.is_benchmark,
    ranking.company,
    ranking.previous_prediction_winner,
    ranking.previous_prediction_season_label,
    ranking.previous_prediction_rank,
    ranking.predictions_count,
    ranking.scored_count,
    ranking.exact_count,
    ranking.tendency_count,
    ranking.near_count,
    ranking.passive_count,
    ranking.bonus_points,
    ranking.points,
    coalesce(bonus_counts.question_count, 0)
  from private.get_prediction_leaderboard_without_bonus_count(p_season_id) with ordinality as ranking
  left join bonus_counts on bonus_counts.user_id = ranking.user_id
  order by ranking.ordinality;
$$;

revoke all on function public.get_prediction_leaderboard(text) from public, anon, authenticated;
grant execute on function public.get_prediction_leaderboard(text) to anon, authenticated;

notify pgrst, 'reload schema';
commit;
