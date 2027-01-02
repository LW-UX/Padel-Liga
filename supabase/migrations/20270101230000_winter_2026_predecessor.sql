create or replace function public.padel_admin_overview() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_padel_admin();
  return jsonb_build_object(
    'players',coalesce((
      select jsonb_agg(coalesce(a.details,'{}'::jsonb) || jsonb_build_object(
        'id',coalesce(p.id,a.id),'name',coalesce(p.display_name,a.display_name),
        'initials',coalesce(p.initials,a.initials),'firma',coalesce(p.company,a.company),
        'elo',private.padel_admin_elo(coalesce(p.id,a.id)),
        'revision',coalesce(a.revision,0),'published',p.id is not null,
        'account',coalesce(inv.account_status,'none')
      ) order by coalesce(p.display_name,a.display_name))
      from public.players p full join private.admin_people a using(id)
      left join public.get_admin_player_invitation_options() inv on inv.player_id=p.id
    ),'[]'::jsonb),
    'documents',coalesce((
      select jsonb_agg(to_jsonb(d)-'updated_by' order by updated_at desc)
      from private.admin_competitions d where d.season_id is null
    ),'[]'::jsonb),
    'seasons',coalesce((
      select jsonb_agg(jsonb_build_object(
        'id',s.id,'title',s.label,'starts_on',s.starts_on,'completed',s.completed_at,
        'active',s.is_active,'mode',s.tournament_mode,'places',s.qualification_places,
        'theme',s.visual_theme,'tips',s.predictions_enabled,'rules',d.rules,
        -- Die erste Folgesaison wurde vor der Einführung von PadelAdmin angelegt.
        'source',case when d.season_id is null and s.id='winter-2026'
          then (select id from public.seasons where id='2026')
          else d.predecessor end,
        'locked',d.locked_at,'schedule',s.regular_schedule_locked,
        'roster',array(select sp.player_id from public.season_players sp where sp.season_id=s.id order by sp.player_id),
        'games',(select count(*) from public.matches m where m.season_id=s.id),
        'open',(select count(*) from public.matches m where m.season_id=s.id and m.actual_sets is null and m.cancelled_at is null),
        'pending',(select count(*) from public.result_proposals r join public.matches m on m.id=r.match_id
                   where m.season_id=s.id and r.status='pending')
      ) order by s.completed_at is null desc,s.is_active desc,s.starts_on desc nulls last)
      from public.seasons s left join private.admin_competitions d on d.season_id=s.id
    ),'[]'::jsonb)
  );
end;
$$;
