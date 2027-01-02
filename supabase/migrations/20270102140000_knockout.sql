begin;

-- Keep the existing stage names, so older Cup and Final Four links continue to work.
alter table public.matches drop constraint if exists matches_competition_stage_check,
  add constraint matches_competition_stage_check check (competition_stage in
    ('league','round64','round32','round16','quarterfinal','semifinal','final_four','final'));
alter table public.season_tournament_players drop constraint if exists season_tournament_players_stage_check,
  add constraint season_tournament_players_stage_check check (stage in
    ('round64','round32','round16','quarterfinal','semifinal','final_four','final'));

create table private.ko_brackets (
  season_id text primary key references public.seasons(id),
  lot uuid not null default gen_random_uuid(),
  revision int not null default 0,
  seeds text[] not null default '{}',
  snapshot jsonb not null default '{}',
  ratings jsonb,
  released boolean not null default false
);
alter table private.ko_brackets enable row level security;
revoke all on private.ko_brackets from public,anon,authenticated;

alter function public.padel_admin_save(uuid,int,jsonb) rename to save_registration;
alter function public.save_registration(uuid,int,jsonb) set schema private;
revoke all on function private.save_registration(uuid,int,jsonb) from public,anon,authenticated;
create function public.padel_admin_save(p_id uuid,p_revision integer,p_data jsonb)
returns int language plpgsql security definer set search_path='' as $$
declare
  rev int:=private.save_registration(p_id,p_revision,p_data);
  r jsonb:=p_data->'rules'; k jsonb:=r->'ko'; cup bool:=r->>'format'='cup';
begin
  if k is null or r->>'format' not in ('cup','league') then return rev; end if;
  if not coalesce(jsonb_typeof(k)='object' and k->>'basis' in ('rank','elo','random')
    and k->>'pairing' in ('balanced','strong')
    and k->>'next' in ('bracket','repeat','random') and k->>'partners' in ('keep','mix')
    and k->>'final' in ('four','classic') and k->>'source' in ('elo','manual','season')
    and (not cup or (r->>'theme'='cup' and private.capacity(r) in (4,8,16,32,64,128)
      and r->>'sets' in ('tiebreak','one')
      and (r->>'partners'<>'fixed' or k->>'final'='classic')
      and (k->>'basis'<>'rank' or k->>'source'<>'season' or exists(
        select from public.seasons where id=k->>'season' and tournament_mode<>'knockout_redraw'))
      and not (coalesce(r->'questions','{}') ?| array['league_winner','company_winner'])))
    and (cup or k->>'final'='four'),false)
  then raise exception 'Größe, Setzung, Satzformat und Finale prüfen.'; end if;
  update private.admin_competitions set rules=rules||jsonb_build_object('ko',
    (select jsonb_object_agg(key,value) from jsonb_each_text(k)
     where key in ('basis','pairing','next','partners','final','source','season'))) where id=p_id;
  return rev;
end;
$$;

-- Preallocate all fixtures once. Early stages are named for the number of doubles.
alter function private.final_schedule(text,int) rename to classic_schedule;
create function private.final_schedule(sid text, places int) returns void language plpgsql set search_path='' as $$
declare
  r jsonb; cup bool; n int; day_no int; stage text; label text; mid text;
begin
  select rules into r from private.admin_competitions where season_id=sid;
  if r->'ko' is null then perform private.classic_schedule(sid,places); return; end if;
  cup:=r->>'format'='cup';
  day_no:=case when cup then 1 else 7 end;
  n:=case when cup then private.capacity(r) else places end;
  while n>=4 loop
    stage:=case n when 128 then 'round64' when 64 then 'round32' when 32 then 'round16'
      when 16 then 'quarterfinal' when 8 then 'semifinal' else
      case r#>>'{ko,final}' when 'four' then 'final_four' else 'final' end end;
    label:=case stage when 'round64' then 'Zweiunddreißigstelfinale' when 'round32' then 'Sechzehntelfinale'
      when 'round16' then 'Achtelfinale' when 'quarterfinal' then 'Viertelfinale'
      when 'semifinal' then 'Halbfinale' when 'final_four' then 'Final Four' else 'Finale' end;
    if cup then insert into public.season_matchdays(season_id,matchday,title) values(sid,day_no,label); end if;
    for i in 1..(case when stage='final_four' then 3 else n/4 end) loop
      mid:=sid||'-'||stage||'-'||i;
      insert into public.matches(id,season_id,league_id,matchday,match_type,competition_stage,format,
        display_label,counts_for_ranking,counts_for_elo,team_one_label,team_two_label,
        betting_open,team_one_qualifier_ranks,team_two_qualifier_ranks)
      values(mid,sid,'main',day_no,'final',stage,case when stage='final_four' or r->>'sets'='one' then 'single-set' else 'best-of-three' end,
        label||case when stage='final' then '' else ' '||i end,false,true,'Noch offen','Noch offen',false,'{}','{}');
    end loop;
    n:=n/2; day_no:=day_no+1;
  end loop;
end;
$$;

-- Branch and bound over sorted quartets. The first two elements of the
-- incumbent are maximum and total gap, followed by player indices.
create function private.ko_search(v int[], remaining int[], partial int[], best int[])
returns int[] language plpgsql immutable set search_path='' as $$
declare
  n int:=cardinality(remaining); a int:=remaining[1]; b int; c int; d int; g int; score int[];
begin
  if n=0 then return partial; end if;
  for i in 2..n-2 loop
    b:=remaining[i];
    if i>2 and v[b]=v[remaining[i-1]] then continue; end if;
    for j in i+1..n-1 loop
      c:=remaining[j];
      if j>i+1 and v[c]=v[remaining[j-1]] then continue; end if;
      for k in j+1..n loop
        d:=remaining[k];
        if k>j+1 and v[d]=v[remaining[k-1]] then continue; end if;
        g:=7*(v[c]-v[d])-3*(v[a]-v[b]);
        exit when g>best[1];
        score:=array[greatest(partial[1],abs(g)),partial[2]+abs(g)];
        if score>=best[1:2] then continue; end if;
        best:=private.ko_search(v,array_remove(array_remove(array_remove(remaining[2:n],b),c),d),
          score||partial[3:]||array[a,b,c,d],best);
        if best[1]=0 then return best; end if;
      end loop;
    end loop;
  end loop;
  return best;
end;
$$;
revoke all on function private.ko_search(int[],int[],int[],int[]) from public,anon,authenticated;

-- For four sorted players the outer pair against the inner pair minimises
-- the 70/30 gap. Compare every partition of two matches without rounding.
create function private.ko_balance(ids text[], ratings jsonb) returns text[]
language plpgsql immutable set search_path='' as $$
declare
  v int[]; pool int[]; best int[]; a int[]; b int[]; gaps int[]:='{}';
  g int; h int; cap int; score int[]; candidate int[]; improved bool; n int:=cardinality(ids)/4;
begin
  select array_agg((ratings->>pid)::int order by pos) into v from unnest(ids) with ordinality t(pid,pos);
  pool:=array(select generate_series(1,cardinality(ids)));
  for i in 1..n loop
    g:=4*i;
    gaps[i]:=abs(3*(v[g-3]-v[g-2])-7*(v[g-1]-v[g]));
  end loop;
  loop
    improved:=false;
    for i in 1..n-1 loop
      for j in i+1..n loop
        if gaps[i]+gaps[j]=0 then continue; end if;
        select coalesce(max(x),0) into cap from unnest(gaps) with ordinality t(x,k) where k not in (i,j);
        score:=array[greatest(cap,gaps[i],gaps[j]),gaps[i]+gaps[j]];
        best:=null;
        select array_agg(x order by x) into a from unnest(pool[4*i-3:4*i]||pool[4*j-3:4*j]) x;
        for x in 2..6 loop for y in x+1..7 loop for z in y+1..8 loop
          b:=array[a[1],a[x],a[y],a[z]]||array_remove(array_remove(array_remove(a[2:8],a[x]),a[y]),a[z]);
          g:=abs(3*(v[b[1]]-v[b[2]])-7*(v[b[3]]-v[b[4]]));
          h:=abs(3*(v[b[5]]-v[b[6]])-7*(v[b[7]]-v[b[8]]));
          candidate:=array[greatest(cap,g,h),g+h];
          if candidate<score then score:=candidate; best:=b; gaps[i]:=g; gaps[j]:=h; end if;
        end loop; end loop; end loop;
        if best is not null then
          pool[4*i-3:4*i]:=best[1:4]; pool[4*j-3:4*j]:=best[5:8]; improved:=true;
        end if;
      end loop;
    end loop;
    exit when not improved;
  end loop;
  -- shortcut: above 16 players stop at a two-match optimum to bound synchronous
  -- transaction time. Larger exhaustive searches require a resumable worker.
  if n=4 then
    select array[max(gap),sum(gap)::int] into score from unnest(gaps) gap;
    best:=private.ko_search(v,array(select generate_series(1,16)),array[0,0],score||pool);
    pool:=best[3:];
  end if;
  return array(select ids[pool[4*i+k]] from generate_series(0,n-1)i,unnest(array[1,4,2,3]) with ordinality t(k,j) order by i,j);
end;
$$;

-- Return groups of four in court order. For retained teams the two consecutive
-- entries are one unit. A bracket follows the paths of the preceding fixtures.
create function private.ko_pair(ids text[], cfg jsonb, ratings jsonb, lot text, later bool, fixed bool)
returns text[] language plpgsql immutable set search_path='' as $$
declare
  basis text:=cfg->>'basis'; balanced bool:=cfg->>'pairing'='balanced'; n int:=cardinality(ids);
  lineup text[]:='{}'; k int;
begin
  if later and cfg->>'next'='bracket' then
    if fixed then return ids; end if;
    return array(select ids[4*i+k] from generate_series(0,n/4-1)i,unnest(array[1,3,2,4]) with ordinality t(k,j) order by i,j);
  end if;
  if later and cfg->>'next'='random' then basis:='random'; end if;
  if basis='random' then
    return array(select id from unnest(ids) with ordinality t(id,p)
      order by md5(lot||':'||case when fixed then (p-1)/2 else p end),p);
  end if;
  if basis='elo' and not fixed then
    ids:=array(select id from unnest(ids) with ordinality t(id,p) order by (ratings->>id)::int desc,p);
    if balanced then return private.ko_balance(ids,ratings); end if;
  end if;
  if fixed and balanced then return ids; end if;
  for i in 1..n/4 loop
    if balanced then
      k:=n/2+1-i;
      lineup:=lineup||array[ids[i],ids[n+1-i],ids[k],ids[n+1-k]];
    else
      k:=2*i;
      lineup:=lineup||array[ids[k-1],ids[k],ids[n+1-k],ids[n+2-k]];
    end if;
  end loop;
  return lineup;
end;
$$;

create function private.ko_advance(sid text) returns void language plpgsql set search_path='' as $$
declare
  r jsonb; k jsonb; cup bool; b private.ko_brackets; day_no int; phase text; first_day int;
  ids text[]; lineup text[]; fixed bool; later bool; mid text; m int:=0; wanted int; seeded text[];
begin
  select rules into r from private.admin_competitions where season_id=sid for update;
  k:=r->'ko'; cup:=r->>'format'='cup'; first_day:=case when cup then 1 else 7 end;
  select matchday,competition_stage into day_no,phase from public.matches
    where season_id=sid and actual_sets is null and cancelled_at is null order by matchday limit 1;
  if not found then perform private.award_tournament_winner(sid); return; end if;
  if day_no<first_day or exists(select from public.matches x join public.match_players p on x.id=p.match_id
    where x.season_id=sid and x.matchday=day_no) then return; end if;
  later:=day_no>first_day;
  fixed:=r->>'partners'='fixed' or (later and k->>'partners'='keep');
  if not cup and not later then
    -- Freeze the whole eligible pool so even a corrected qualifier has an opening rating.
    select array_agg(player_id order by rank,player_id) into seeded from private.season_player_statistics s
      where s.season_id=sid and exists(select from private.league_entries e where e.season_id=sid
        and e.player_id=s.player_id and e.state='confirmed');
    insert into private.ko_brackets(season_id,seeds,ratings,released)
      values(sid,seeded,(select jsonb_object_agg(id,private.padel_admin_elo(id)) from unnest(seeded) id),true)
      on conflict(season_id) do update set seeds=excluded.seeds;
  end if;
  select * into strict b from private.ko_brackets where season_id=sid and released;
  wanted:=case when cup then private.capacity(r) else (r->>'places')::int end / (1<<(day_no-first_day));
  if not later then
    ids:=b.seeds[1:wanted];
  else
    with winners as (
      select p.player_id pid,p.position,x.id,substring(x.id from '[0-9]+$')::int pos,
        array_position(b.seeds,p.player_id) seed,(b.ratings->>p.player_id)::int elo
      from public.matches x join public.match_players p on p.match_id=x.id and p.team=x.winner
      where x.season_id=sid and x.matchday=day_no-1
    ), ordered as (
      select *,case when k->>'next'='bracket' then pos
        when not fixed then seed
        when k->>'basis'='elo' then -(7*min(elo) over w+3*max(elo) over w)
        else sum(seed) over w end priority from winners window w as (partition by id)
    ) select array_agg(pid order by priority,id,position) into ids from ordered;
  end if;
  if cardinality(ids) is distinct from wanted then raise exception 'Qualifikation unvollständig.'; end if;
  if phase='final_four' then
    ids:=array(select pid from unnest(ids) pid order by array_position(b.seeds,pid));
    lineup:=array[ids[1],ids[2],ids[3],ids[4], ids[1],ids[4],ids[2],ids[3], ids[1],ids[3],ids[2],ids[4]];
  else
    lineup:=private.ko_pair(ids,k,b.ratings,b.lot::text||phase,later,fixed);
  end if;
  insert into public.season_tournament_players(season_id,stage,seed,player_id,league_rank,qualified_from_match_id)
    select sid,phase,i,pid,array_position(b.seeds,pid),
      (select x.id from public.matches x join public.match_players p on p.match_id=x.id and p.team=x.winner
        where later and x.season_id=sid and x.matchday=day_no-1 and p.player_id=pid)
    from unnest(ids) with ordinality t(pid,i);
  update private.league_entries set knockout_elo=(b.ratings->>player_id)::int where season_id=sid and player_id=any(ids);
  for mid in select id from public.matches where season_id=sid and matchday=day_no order by substring(id from '[0-9]+$')::int loop
    insert into public.match_players(match_id,player_id,team,position)
      select mid,lineup[4*m+i],(i-1)/2+1,(i-1)%2+1 from generate_series(1,4)i;
    perform private.refresh_lineup(mid);
    m:=m+1;
  end loop;
  if m*4<>cardinality(lineup) then raise exception 'Rundengröße stimmt nicht.'; end if;
  if phase='final_four' then perform private.award_final_four_players(sid); end if;
end;
$$;

-- Legacy events (including the prepared Cup) keep their original automation.
alter function private.advance_season_tournament(text) rename to advance_classic_tournament;
create function private.advance_season_tournament(p_season_id text) returns void
language plpgsql security definer set search_path='' as $$
begin
  if exists(select from private.admin_competitions where season_id=p_season_id and rules ? 'ko') then
    perform from public.seasons where id=p_season_id for update;
    if exists(select from public.matches where season_id=p_season_id and competition_stage<>'league') then
      perform private.ko_advance(p_season_id);
    end if;
  else perform private.advance_classic_tournament(p_season_id); end if;
end;
$$;

-- Preview reads current source values without replacing a saved order. Fixed doubles
-- are submitted as adjacent pairs. Only a permutation of the confirmed roster is valid.
create function public.padel_admin_cup(p_season text,p_action text,p_revision int default 0,
    p_order text[] default null,p_snapshot jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  d private.admin_competitions; b private.ko_brackets; k jsonb; roster text[]; ids text[]; proposed text[];
  snap jsonb; size int; can_move bool; current_ratings jsonb;
begin
  perform private.require_padel_admin();
  d:=private.active_league(p_season); k:=d.rules->'ko';
  if d.rules->>'format'<>'cup' or k is null or not d.allocated then raise exception 'Kein freigegebener Cup.'; end if;
  select array_agg(player_id order by player_id) into roster from private.league_entries where season_id=p_season and state='confirmed';
  if cardinality(roster) is distinct from private.capacity(d.rules) then raise exception 'Es fehlen noch Zusagen.'; end if;
  insert into private.ko_brackets(season_id) values(p_season) on conflict do nothing;
  select * into b from private.ko_brackets where season_id=p_season for update;
  if p_action is null then raise exception 'Aktion fehlt.'; end if;
  if b.released and p_action not in ('read','release') then raise exception 'Die Setzliste ist freigegeben.'; end if;
  if b.released then return jsonb_build_object('seeds',b.seeds,'snapshot',b.snapshot,'released',true); end if;
  if p_action<>'read' and p_revision is distinct from b.revision then raise exception 'Setzliste erneut öffnen.'; end if;
  if array(select unnest(b.seeds) order by 1)<>roster then
    if p_action<>'read' and cardinality(b.seeds)>0 then raise exception 'Teilnehmer geändert.'; end if;
    b.seeds:='{}';
  end if;
  size:=case d.rules->>'partners' when 'fixed' then 2 else 1 end;
  can_move:=k->>'basis'='rank';
  ids:=coalesce(p_order,nullif(b.seeds,'{}'),roster);
  if array_ndims(ids)<>1 or array_lower(ids,1)<>1 or array(select unnest(ids) order by 1)<>roster
    or (not can_move and size=1 and ids<>coalesce(nullif(b.seeds,'{}'),roster)) then
    raise exception 'Bitte alle Teilnehmer genau einmal zuordnen.'; end if;
  select jsonb_object_agg(pid,private.padel_admin_elo(pid)) into current_ratings from unnest(roster) pid;
  with ranked as (
    select player_id,rank() over(order by points desc,games_for-games_against desc,games_for desc) as position
    from private.season_player_statistics where season_id=k->>'season' and k->>'source'='season' and can_move
  )
  select jsonb_object_agg(pid,jsonb_build_object('elo',current_ratings->pid,'rank',s.position)) into snap
    from unnest(roster) pid left join ranked s on s.player_id=pid;
  with participants as (
    select pid,pos,(pos-1)/size unit_no,(snap->pid->>'elo')::int elo,(snap->pid->>'rank')::int source_rank
      from unnest(ids) with ordinality t(pid,pos)
  ), units as (
    select unit_no,case when count(source_rank)=size then avg(source_rank) end source_rank,
      7*min(elo)+3*max(elo) strength,md5(b.lot::text||jsonb_agg(pid order by pid)::text) tie
    from participants group by unit_no
  )
  select array_agg(p.pid order by u.source_rank nulls last,u.strength desc,u.tie,p.pos)
    into proposed from participants p join units u using(unit_no);
  if k->>'basis'='random' or (can_move and k->>'source'='manual') then proposed:=ids; end if;
  if p_action='preview' then
    return jsonb_build_object('seeds',proposed,'snapshot',snap,'revision',b.revision);
  elsif p_action='read' and cardinality(b.seeds)>0 then
    return jsonb_build_object('seeds',b.seeds,'snapshot',b.snapshot,'revision',b.revision);
  elsif p_action='read' then ids:=proposed;
  elsif p_action in ('save','release') then
    if (b.revision=0 or p_snapshot is distinct from b.snapshot) and p_snapshot is distinct from snap then
      raise exception 'Die Rangliste hat sich geändert. Erneut abrufen.'; end if;
    if not can_move then ids:=proposed; end if;
    if p_action='release' and not can_move and k->>'basis'='elo' and p_snapshot is distinct from snap then
      raise exception 'Elo-Werte haben sich geändert. Erneut abrufen.'; end if;
    if can_move then snap:=p_snapshot; end if;
  else raise exception 'Unbekannte Aktion.'; end if;
  update private.ko_brackets set seeds=ids,snapshot=snap,
    ratings=case when p_action='release' then current_ratings end,
    released=p_action='release',revision=revision+1 where season_id=p_season returning * into b;
  if b.released then
    perform private.final_schedule(p_season,0);
    perform private.ko_advance(p_season);
    update public.seasons set results_entry_enabled=true,regular_schedule_locked=true where id=p_season;
  end if;
  return jsonb_build_object('seeds',ids,'snapshot',snap,'revision',b.revision,'released',b.released);
end;
$$;

-- The legacy completion check requires exactly seven Cup matches. The managed
-- bracket has already checked its own size, pending results and bonus deadline.
alter function private.complete_valid_season(text) rename to complete_classic_season;
create function private.complete_valid_season(p_season_id text) returns boolean language plpgsql set search_path='' as $$
begin
  if not exists(select from private.admin_competitions where season_id=p_season_id and rules->>'format'='cup') then
    return private.complete_classic_season(p_season_id);
  end if;
  update public.seasons set completed_at=now(),results_entry_enabled=false,
    elo_final_date=(select (max(match_at) at time zone 'Europe/Berlin')::date from public.matches where season_id=p_season_id)
  where id=p_season_id and completed_at is null and regular_schedule_locked and private.league_blockers(p_season_id)='[]';
  return found;
end;
$$;

revoke all on function private.ko_balance(text[],jsonb),private.ko_pair(text[],jsonb,jsonb,text,bool,bool),
 private.ko_advance(text),private.final_schedule(text,int),private.complete_valid_season(text),
 private.advance_season_tournament(text),public.padel_admin_save(uuid,int,jsonb),
 public.padel_admin_cup(text,text,int,text[],jsonb) from public,anon,authenticated;
grant execute on function public.padel_admin_save(uuid,int,jsonb), public.padel_admin_cup(text,text,int,text[],jsonb) to authenticated;
-- The first league knockout rating must include the last qualifying match.
-- The result trigger runs before global Elo replay, the qualification trigger after it.
create or replace function private.advance_tournament_after_result() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.actual_sets is not null and new.winner is not null and not (new.competition_stage='league'
      and exists(select from private.admin_competitions where season_id=new.season_id and rules ? 'ko')) then
    perform private.advance_season_tournament(new.season_id);
  end if;
  return new;
end;
$$;
-- Fixed doubles use the first player's id as the stable team choice. Personal
-- Elo gains always remain individual. All tied leaders receive credit.
create function private.cup_bonus(sid text) returns table(question_type text,resolved bool,correct_answers text[])
language sql stable set search_path='' as $$
  with fixtures as (
    select * from public.matches where season_id=sid
  ), status as (
    select count(*)>0 and bool_and(actual_sets is not null) ready,
      exists(select from private.admin_competitions where season_id=sid and rules->>'partners'='fixed') fixed
    from fixtures
  ), entrants as (
    select p.player_id pid,not fixed or p.position=1 as representative
    from fixtures f join public.match_players p on p.match_id=f.id cross join status where f.matchday=1
  ), stats as (
    select e.pid,e.representative,count(*) filter(where p.team=f.winner) wins,count(*) played,
      sum(h.games_for-h.games_against) difference,sum(c.delta) gain
    from entrants e join public.match_players p on p.player_id=e.pid join fixtures f on f.id=p.match_id
    left join private.player_profile_match_rows h on h.row_id=f.id and h.player_id=e.pid
    left join public.match_elo_changes c on c.match_id=f.id and c.player_id=e.pid
    group by e.pid,e.representative
  ), results as (
    select pid,code,score,max(score) over(partition by code) best from stats
    cross join lateral (values('league_wins',wins),('league_rate',wins::numeric/played),
      ('league_game_difference',difference),('league_elo_gain',gain)) q(code,score)
    where representative or code='league_elo_gain'
  ), finalists as (
    select distinct p.player_id pid from fixtures f join public.match_players p on p.match_id=f.id
    join entrants e on e.pid=p.player_id where e.representative and f.competition_stage in ('final','final_four')
  )
  select code,ready,array_agg(pid order by pid) filter(where ready and score=best)
    from results cross join status group by code,ready
  union all select 'champion',ready,array(select pid from entrants join public.player_achievements on player_id=pid
    where season_id=sid and kind='winner' and representative and ready order by pid) from status
  union all select 'final_four_players',exists(select from finalists),array(select pid from finalists order by pid);
$$;
revoke all on function private.cup_bonus(text) from public,anon,authenticated;

-- Preserve all existing eligibility checks. Only the round order and the
-- newly supported league quarter-final change in both preview functions.
do $$
declare
  detail text:=pg_get_functiondef('private.get_public_match_detail_without_qualification_places(text)'::regprocedure);
  forecast text:=pg_get_functiondef('private.match_forecast_mode(text)'::regprocedure);
  old_detail text:=$q$order by case x.competition_stage when 'quarterfinal' then 1 when 'semifinal' then 2 when 'final' then 3 else 0 end$q$;
  old_forecast text:=$q$order by case candidate.competition_stage
      when 'quarterfinal' then 1
      when 'semifinal' then 2
      when 'final' then 3
      else 0
    end$q$;
begin
  if position(old_detail in detail)=0 or position(old_forecast in forecast)=0 then
    raise exception 'Reihenfolge der Vorschaufenster vor der Aktualisierung prüfen.';
  end if;
  execute replace(replace(detail,old_detail,'order by x.matchday'),
    $q$m.competition_stage='semifinal'$q$,$q$m.competition_stage in ('quarterfinal','semifinal')$q$);
  execute replace(replace(forecast,old_forecast,'order by candidate.matchday'),
    $q$selected_match.competition_stage = 'semifinal'$q$,$q$selected_match.competition_stage in ('quarterfinal','semifinal')$q$);
end;
$$;

notify pgrst,'reload schema';
commit;
