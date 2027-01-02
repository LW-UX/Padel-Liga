begin;

alter table private.admin_competitions
  drop constraint admin_competitions_check1,
  add column lock_reason text,
  add column started_round int,
  add column deadline timestamptz,
  add column bonus_deadline timestamptz,
  add column allocated boolean not null default false;

create table private.league_entries (
  season_id text references private.admin_competitions(season_id),
  player_id text references public.players,
  state text not null check(state in ('invited','waiting','offered','confirmed','left')),
  joined_at timestamptz, knockout_elo int,
  priority numeric,
  expires timestamptz,
  notice text,
  primary key(season_id,player_id)
);
create table private.league_draws (
  season_id text primary key references private.admin_competitions(season_id),
  input jsonb not null, windows jsonb not null,
  status text not null default 'queued' check(status in ('queued','running','paused','solved','impossible','published','stale')),
  lease uuid, updated_at timestamptz not null default now(), nodes bigint default 0,
  checkpoint jsonb, report jsonb
);
create table private.league_slots (
  match_id text references public.matches on delete cascade, team smallint, position smallint,
  owner_id text references public.players, state text not null default 'regular'
    check(state in ('regular','open','offered','pending','filled')),
  helper text references public.players, guest text, strength int check(strength>0),
  proposal bigint references public.result_proposals,
  primary key(match_id,team,position)
);
create unique index league_helper_once on private.league_slots(match_id,helper);
create table private.league_archives (
  season_id text primary key references public.seasons,
  payload jsonb not null, standings jsonb, history jsonb, awards jsonb, ratings jsonb,
  tips jsonb, questions jsonb, answers jsonb, solutions jsonb, leaderboard jsonb
);
revoke all on private.league_entries,private.league_draws,private.league_slots,private.league_archives from public,anon,authenticated;
alter table private.league_entries enable row level security;
alter table private.league_draws enable row level security;
alter table private.league_slots enable row level security;
alter table private.league_archives enable row level security;

-- Keep the existing draft validation and optimistic revision check.
alter function public.padel_admin_save(uuid,int,jsonb) set schema private;
revoke all on function private.padel_admin_save(uuid,int,jsonb) from public,anon,authenticated;

create function public.padel_admin_save(p_id uuid,p_revision integer,p_data jsonb)
returns int language plpgsql security definer set search_path='' as $$
declare
  rev int := private.padel_admin_save(p_id,p_revision,p_data);
  r jsonb := p_data->'rules';
  mode text := coalesce(r->>'registration','manual');
  allocation text := coalesce(r->>'allocation','order');
  promotion text := coalesce(r->>'promotion','auto');
  questions jsonb := coalesce(r->'questions','{}');
begin
  if mode='manual' then allocation:='order'; end if;
  if mode not in ('manual','invite','open') or allocation not in ('order','lot','elo','rank','manual')
    or promotion not in ('auto','ask','manual') or exists(
      select from jsonb_each_text(questions) where key not in ('champion','league_winner','final_four_players',
        'league_game_difference','company_winner','league_elo_gain','league_wins','league_rate')
        or value is null or value !~ '^[1-9][0-9]{0,2}$') then
    raise exception 'Anmeldung oder Bonusfragen prüfen.';
  end if;
  update private.admin_competitions set rules=rules||jsonb_build_object('registration',mode,
    'allocation',allocation,'promotion',promotion,'questions',questions),
    deadline=case when kind='draft' and mode<>'manual' then nullif(p_data->>'deadline','')::timestamptz end,
    bonus_deadline=case when kind='draft' and questions<>'{}' then nullif(p_data->>'bonus_deadline','')::timestamptz end
    where id=p_id;
  return rev;
end;
$$;

alter table public.prediction_bonus_questions drop constraint prediction_bonus_questions_question_type_check,
  add constraint prediction_bonus_questions_question_type_check check(question_type in
    ('final_four_players','champion','league_elo_gain','league_winner','league_game_difference','company_winner','league_wins','league_rate'));

create function private.lock_league(sid text, reason text) returns void language sql set search_path='' as $$
  update private.admin_competitions set locked_at=now(),lock_reason=reason where season_id=sid and locked_at is null;
$$;

-- Previously published manual competitions have binding registrations already.
insert into private.league_entries(season_id,player_id,state)
  select sp.season_id,sp.player_id,'confirmed' from public.season_players sp
  join private.admin_competitions d on d.season_id=sp.season_id;
update private.admin_competitions set allocated=true,lock_reason='Zusage',
  rules=rules||'{"registration":"manual","allocation":"order","promotion":"auto","questions":{}}'::jsonb
  where season_id is not null;

create function private.update_companies() returns trigger language plpgsql security definer set search_path='' as $$
declare sid text:=coalesce(new.season_id,old.season_id);
begin
  if exists(select from private.admin_competitions where season_id=sid) then
    update public.seasons set organizations=array(select distinct p.company from public.season_players sp
      join public.players p on p.id=sp.player_id where sp.season_id=sid order by p.company) where id=sid;
  end if;
  return null;
end;
$$;
create trigger league_companies after insert or delete on public.season_players for each row execute function private.update_companies();
revoke all on function private.update_companies() from public,anon,authenticated;

-- Shared by the registration queue and individual confirmations.
create function private.capacity(r jsonb) returns int language sql immutable set search_path='' as $$
  select case when r->>'format'='cup' then (r->>'places')::int * case r->>'partners' when 'fixed' then 2 else 1 end else 20 end;
$$;
revoke all on function private.capacity(jsonb) from public,anon,authenticated;

create function private.enrol(sid text,pid text) returns void language plpgsql set search_path='' as $$
declare rating int := private.padel_admin_elo(pid);
begin
  if rating is null then raise exception 'Bitte zuerst die Elo festlegen.'; end if;
  if (select count(*) from public.season_players where season_id=sid)>=(select private.capacity(rules) from private.admin_competitions where season_id=sid) then raise exception 'Alle Plätze sind belegt.'; end if;
  insert into public.season_players(season_id,league_id,player_id,start_elo) values(sid,'main',pid,rating);
  update private.league_entries set state='confirmed',expires=null,notice='Dein Startplatz ist bestätigt.'
    where season_id=sid and player_id=pid;
  perform private.lock_league(sid,'Zusage');
end;
$$;

create or replace function public.padel_admin_publish(p_id uuid,p_revision integer,p_confirmed boolean)
returns text language plpgsql security definer set search_path='' as $$
declare
  d private.admin_competitions; sid text; places int; pid text; mode text; q jsonb; cup boolean;
begin
  perform private.require_padel_admin();
  select * into d from private.admin_competitions where id=p_id and kind='draft' for update;
  if not found or p_revision is distinct from d.revision or p_confirmed is not true then
    raise exception 'Aktuellen Entwurf und Zusagen prüfen.';
  end if;
  if d.season_id is not null then return d.season_id; end if;
  places:=(d.rules->>'places')::int;
  mode:=coalesce(d.rules->>'registration','manual');
  q:=coalesce(d.rules->'questions','{}');
  cup:=d.rules->>'format'='cup' and d.rules ? 'ko';
  if not cup and (d.rules->>'format'<>'league' or d.rules->>'partners'<>'rotating' or d.rules->>'games'<>'6'
    or d.rules->>'theme'='cup' or d.rules->>'sets'<>'tiebreak' or d.rules->>'scoring'<>'liga'
    or (places not in (0,4,8) and not (places=16 and d.rules ? 'ko'))) then raise exception 'Diese Variante bleibt ein Entwurf.'; end if;
  if d.starts_on is null or (mode='manual' and cardinality(d.roster) not between 1 and private.capacity(d.rules))
    or (mode='invite' and cardinality(d.roster)=0)
    or (mode='open' and d.deadline is null) or d.deadline<=now()
    or (mode<>'manual' and d.rules->>'allocation'='rank' and d.predecessor is null)
    or (q<>'{}' and (d.bonus_deadline is null or d.bonus_deadline<=now()))
    or (places=0 and q ?| array['champion','final_four_players']) then
    raise exception 'Start, Teilnehmer, Vorgänger und Fristen prüfen. Finalfragen brauchen eine Endrunde.';
  end if;
  sid:=to_char(d.starts_on,'YYYY')||'-'||case d.rules->>'theme'
    when 'cup' then 'cup' when 'summer' then 'sommer' when 'winter' then 'winter' else 'liga' end;
  if exists(select from public.seasons where id in (sid,split_part(sid,'-',2)||'-'||split_part(sid,'-',1))
       or (sid='2026-sommer' and id='2026')) then sid:=sid||'-'||left(d.id::text,8); end if;
  insert into public.seasons(id,label,title,starts_on,visual_theme,tournament_mode,qualification_places,
      predictions_enabled,is_active,results_entry_enabled,regular_schedule_locked)
    values(sid,d.title,d.title,d.starts_on,d.rules->>'theme',
      case when cup then 'knockout_redraw' when places=4 then 'direct_final_four' when places>=8 then 'top8_semifinals' else 'none' end,
      case when cup then 0 else places end,(d.rules->>'tips')::boolean or q<>'{}',false,false,false);
  insert into public.leagues(season_id,id,label,is_default) values(sid,'main',d.title,true);
  update private.admin_competitions set season_id=sid,allocated=mode='manual' or d.rules->>'allocation'='order',
    updated_at=now(),updated_by=auth.uid() where id=d.id;
  for pid in select unnest(d.roster) order by 1 loop
    perform from private.admin_people where id=pid for update;
    insert into public.players(id,display_name,initials,company,initial_elo)
      select id,display_name,initials,company,initial_elo from private.admin_people where id=pid on conflict do nothing;
    insert into private.league_entries(season_id,player_id,state) values(sid,pid,'invited');
    if mode='manual' then perform private.enrol(sid,pid); end if;
  end loop;
  insert into public.prediction_bonus_questions(id,season_id,question_type,label,max_selections,points_per_correct,lock_at,sort_order)
    select sid||'-'||code,sid,code,case when cup and code='champion' then 'Wer gewinnt den Cup?'
      when cup and code='final_four_players' and d.rules#>>'{ko,final}'='classic' then 'Wer erreicht das Finale?' else label end,case when cup and d.rules->>'partners'='fixed' and code='final_four_players' then 2
      when code='final_four_players' then 4 when cup and d.rules->>'partners'='rotating' and code='champion' and d.rules#>>'{ko,final}'='classic' then 2 else 1 end,
      (q->>code)::int,d.bonus_deadline,n
    from (values (1,'champion','Wer gewinnt das Final Four?'),(2,'final_four_players','Wer erreicht das Final Four?'),
      (3,'league_winner','Wer gewinnt die Ligaphase?'),(4,'league_game_difference','Wer hat die beste Spieldifferenz?'),
      (5,'league_elo_gain','Wer gewinnt die meisten Elo-Punkte?'),(6,'league_wins','Wer gewinnt die meisten Partien?'),
      (7,'league_rate','Wer hat die höchste Siegquote?'),(8,'company_winner','Welche Firma erzielt im Schnitt die meisten Punkte?'))
      as catalog(n,code,label) where q ? code;
  return sid;
end;
$$;

-- Serialise applications, withdrawals, offers and release on the same row.
create function private.active_league(sid text) returns private.admin_competitions
language plpgsql set search_path='' as $$
declare d private.admin_competitions;
begin
  select a.* into d from private.admin_competitions a join public.seasons s on s.id=a.season_id
    where a.season_id=sid and s.completed_at is null for update of a,s;
  if not found then raise exception 'Keine laufende verwaltete Liga.'; end if;
  return d;
end;
$$;

create function private.fill_league(sid text,initial boolean default false) returns void
language plpgsql set search_path='' as $$
declare d private.admin_competitions:=private.active_league(sid); pid text;
begin
  if not d.allocated or exists(select from public.seasons where id=sid and regular_schedule_locked) then return; end if;
  update private.league_entries set state='left',notice='Die Frist für das Nachrücken ist abgelaufen.'
    where season_id=sid and state='offered' and expires<=now();
  if (initial and d.rules->>'allocation'='manual') or (not initial and d.rules->>'promotion'='manual') then return; end if;
  for pid in select player_id from private.league_entries where season_id=sid and state='waiting'
    order by priority,joined_at,player_id limit (select greatest(0,private.capacity(d.rules)-count(*)) from private.league_entries
      where season_id=sid and state in ('confirmed','offered')) loop
    if not initial and d.rules->>'promotion'='ask' then
      update private.league_entries set state='offered',expires=now()+interval '48 hours',
        notice='Ein Platz ist frei. Bitte bestätige innerhalb von 48 Stunden.' where season_id=sid and player_id=pid;
    else perform private.enrol(sid,pid); end if;
  end loop;
end;
$$;

create function public.league_registration(p_season text,p_action text,p_player text default null,p_value text default null)
returns void language plpgsql security definer set search_path='' as $$
declare
  d private.admin_competitions; e private.league_entries; pid text; self boolean:=p_player is null;
begin
  if self then
    select player_id into pid from public.profiles where id=auth.uid() and private.user_email_is_confirmed(id);
    if pid is null or p_action not in ('join','leave') then raise exception 'Bestätigtes Spielerkonto erforderlich.'; end if;
  else
    perform private.require_padel_admin();
    pid:=p_player;
  end if;
  d:=private.active_league(p_season);
  if p_action='deadline' then
    if exists(select from public.matches where season_id=p_season and actual_sets is not null)
      or p_value is null then raise exception 'Die Anmeldefrist kann nicht mehr geändert werden.'; end if;
    update private.admin_competitions set deadline=p_value::timestamptz where id=d.id;
    return;
  end if;
  if exists(select from public.seasons where id=p_season and regular_schedule_locked) then raise exception 'Spielplan bereits veröffentlicht.'; end if;
  if p_action='places' and d.rules->>'format'='league' and d.locked_at is null and (p_value in ('0','4','8') or (p_value='16' and d.rules ? 'ko')) then
    if p_value='0' and d.rules->'questions' ?| array['champion','final_four_players'] then raise exception 'Finalfragen benötigen eine Endrunde.'; end if;
    update public.seasons set qualification_places=p_value::int,tournament_mode=case p_value when '0' then 'none'
      when '4' then 'direct_final_four' else 'top8_semifinals' end where id=p_season;
    update private.admin_competitions set rules=jsonb_set(rules,'{places}',to_jsonb(p_value::int)) where id=d.id;
    return;
  end if;
  if p_action='allocate' and not d.allocated then
    update private.admin_competitions set allocated=true,deadline=now() where id=d.id;
    perform private.fill_league(p_season,true);
    return;
  end if;
  select * into e from private.league_entries where season_id=p_season and player_id=pid;
  if p_action='leave' and e.state in ('invited','confirmed','offered','waiting') then
    if e.state='confirmed' then
      update private.league_draws set status='stale',lease=null,checkpoint=null where season_id=p_season;
      delete from public.season_players where season_id=p_season and player_id=pid;
    end if;
    update private.league_entries set state='left',notice='Abgemeldet.' where season_id=p_season and player_id=pid;
    perform private.fill_league(p_season);
  elsif p_action='join' and e.state='offered' and e.expires>now() then
    perform private.enrol(p_season,pid);
  elsif p_action='join' and self and (e.state='invited' or
      (d.rules->>'registration'='open' and (e.state is null or e.state='left'))) and coalesce(d.deadline>now(),true) then
    insert into private.league_entries(season_id,player_id,state,joined_at,priority)
      values(p_season,pid,'waiting',clock_timestamp(),case d.rules->>'allocation'
        when 'lot' then random() when 'elo' then -private.padel_admin_elo(pid)
        when 'rank' then (select rank from private.season_player_statistics where season_id=d.predecessor and player_id=pid limit 1) end)
      on conflict(season_id,player_id) do update set state='waiting',notice=null,joined_at=excluded.joined_at,
        priority=coalesce(private.league_entries.priority,excluded.priority);
    perform private.lock_league(p_season,'Anmeldung');
    if d.allocated then
      perform private.fill_league(p_season,not exists(select from private.league_entries
        where season_id=p_season and state='waiting' and player_id<>pid));
    end if;
  elsif not self and p_action in ('confirm','invite') and coalesce(e.state,'') not in ('confirmed','offered') then
    insert into public.players(id,display_name,initials,company,initial_elo)
      select id,display_name,initials,company,initial_elo from private.admin_people where id=pid on conflict do nothing;
    insert into private.league_entries(season_id,player_id,state) values(p_season,pid,'invited')
      on conflict(season_id,player_id) do update set state='invited',notice=null;
    if p_action='confirm' then
      if (select count(*) from private.league_entries where season_id=p_season and state in ('confirmed','offered'))>=private.capacity(d.rules) then
        raise exception 'Alle Plätze vergeben oder reserviert.'; end if;
      perform private.enrol(p_season,pid);
    end if;
  else raise exception 'Die Anmeldung ist nicht mehr möglich. Bitte aktualisieren.'; end if;
end;
$$;

create function public.padel_admin_draw(p_season text,p_players jsonb,p_windows jsonb)
returns text language plpgsql security definer set search_path='' as $$
declare d private.admin_competitions; j private.league_draws; w jsonb; last_day date; seed bigint;
begin
  perform private.require_padel_admin();
  d:=private.active_league(p_season);
  select * into j from private.league_draws where season_id=p_season;
  if found and j.status not in ('stale','impossible') then return j.status; end if;
  if j.status='stale' and (select array_agg(player_id order by player_id) from public.season_players where season_id=p_season)
      = (select array_agg(p->>'id' order by p->>'id') from jsonb_array_elements(j.input->'players') p) then
    update private.league_draws set status=case when report is not null then 'solved' else 'queued' end where season_id=p_season;
    return case when j.report is not null then 'solved' else 'queued' end;
  end if;
  if d.rules->>'format'<>'league' or d.rules->>'games'<>'6' or not d.allocated or (select count(*) from public.season_players where season_id=p_season)<>20
    or jsonb_array_length(p_players) is distinct from 20
    or (select count(distinct p->>'id') from jsonb_array_elements(p_players) p
      join public.season_players sp on sp.season_id=p_season and sp.player_id=p->>'id'
      where jsonb_typeof(p->'planningElo')='number' and (p->>'planningElo')::int>0)<>20
    or jsonb_array_length(p_windows) is distinct from 6 then raise exception '20 Zusagen, Planungswerte und sechs Zeiträume erforderlich.'; end if;
  last_day:=d.starts_on-1;
  for w in select value from jsonb_array_elements(p_windows) loop
    if not coalesce((w->>0)::date>last_day and (w->>1)::date>=(w->>0)::date,false) then
      raise exception 'Zeiträume ab Saisonstart lückenfrei angeben und Überschneidungen vermeiden.'; end if;
    last_day:=(w->>1)::date;
  end loop;
  seed:=coalesce((j.input->>'seed')::bigint,floor(random()*4294967296)::bigint);
  insert into private.league_draws(season_id,input,windows) values(p_season,
    jsonb_build_object('seed',seed,'players',p_players,'ruleVersion','league-20-v1'),p_windows)
    on conflict(season_id) do update set status='queued',updated_at=now(),input=excluded.input,windows=excluded.windows,
      report=null,nodes=0,checkpoint=null,lease=null;
  return 'queued';
end;
$$;

create function public.league_worker_claim() returns jsonb language sql security definer set search_path='' as $$
  update private.league_draws set lease=gen_random_uuid(),status='running',updated_at=now()
    where season_id=(select season_id from private.league_draws where status in ('queued','paused')
      or (status='running' and updated_at<now()-interval '2 minutes') order by updated_at limit 1 for update skip locked)
    returning jsonb_build_object('lease',lease,'input',input,'checkpoint',checkpoint);
$$;

create function public.league_worker_finish(p_lease uuid,p_result jsonb) returns boolean
language plpgsql security definer set search_path='' as $$
declare outcome text:=p_result->>'status';
begin
  if not coalesce(outcome='impossible' or (outcome='paused' and jsonb_typeof(p_result->'checkpoint')='object')
    or (outcome='solved' and p_result->'report'->>'valid'='true' and jsonb_array_length(p_result->'report'->'matchdays')=6),false)
    then raise exception 'Ungültiges Suchergebnis.'; end if;
  update private.league_draws set status=outcome,updated_at=now(),lease=null,nodes=(p_result->>'nodes')::bigint,
    report=p_result->'report',checkpoint=p_result->'checkpoint' where status='running' and lease=p_lease;
  return found;
end;
$$;

create function private.final_schedule(sid text, places int) returns void language sql set search_path='' as $$
  insert into public.matches(id,season_id,league_id,matchday,match_type,competition_stage,format,
    display_label,counts_for_ranking,counts_for_elo,team_one_label,team_two_label,
    betting_open,team_one_qualifier_ranks,team_two_qualifier_ranks)
  select sid||'-'||stage||'-'||n,sid,'main',case when stage='semifinal' or places=4 then 7 else 8 end,
    'final',stage,case stage when 'semifinal' then 'best-of-three' else 'single-set' end,
    (case stage when 'semifinal' then 'Halbfinale ' else 'Final ' end)||n,false,true,
    'Platz '||a||' / Platz '||b,'Platz '||c||' / Platz '||d,false,array[a,b],array[c,d]
  from (values ('semifinal',1,1,2,7,8),('semifinal',2,3,4,5,6),
    ('final_four',1,1,2,3,4),('final_four',2,1,4,2,3),('final_four',3,1,3,2,4)) t(stage,n,a,b,c,d)
  where places>0 and (places=8 or stage='final_four');
$$;

create function private.refresh_lineup(mid text) returns void language sql set search_path='' as $$
  update public.matches set team_one_label=t.one,team_two_label=t.two from (
    select string_agg(coalesce(s.guest,p.display_name),' / ' order by mp.position) filter(where mp.team=1) as one,
      string_agg(coalesce(s.guest,p.display_name),' / ' order by mp.position) filter(where mp.team=2) as two
    from public.match_players mp join public.players p on p.id=mp.player_id
    left join private.league_slots s using(match_id,team,position) where mp.match_id=mid
  ) t where id=mid;
$$;

create function public.padel_admin_release(p_season text,p_seed bigint) returns void
language plpgsql security definer set search_path='' as $$
declare d private.admin_competitions; j private.league_draws; fixture jsonb; mid text; w jsonb; n int:=0;
begin
  perform private.require_padel_admin();
  d:=private.active_league(p_season);
  select * into j from private.league_draws where season_id=p_season for update;
  if j.status='published' then return; end if;
  if j.status is distinct from 'solved' or p_seed is distinct from (j.input->>'seed')::bigint
    or exists(select from public.matches where season_id=p_season)
    or (select array_agg(player_id order by player_id) from public.season_players where season_id=p_season)
      is distinct from (select array_agg(p->>'id' order by p->>'id') from jsonb_array_elements(j.input->'players') p)
    then raise exception 'Kein aktueller geprüfter Plan.'; end if;
  for day in 1..6 loop
    w:=j.windows->(day-1);
    insert into public.season_matchdays(season_id,matchday,starts_on,ends_on) values(p_season,day,(w->>0)::date,(w->>1)::date);
    for fixture in select value from jsonb_array_elements(j.report->'matchdays'->(day-1)) loop
      n:=n+1; mid:=p_season||'-partie-'||lpad(n::text,2,'0');
      insert into public.matches(id,season_id,league_id,matchday,match_type,competition_stage,format,display_label,
        team_one_label,team_two_label,counts_for_ranking,counts_for_elo,betting_open)
        values(mid,p_season,'main',day,'season','league','best-of-three','Partie '||n,'','',true,true,(d.rules->>'tips')::bool);
      insert into public.match_players(match_id,team,position,player_id)
        select mid,t,i,fixture->('team'||t)->>(i-1) from generate_series(1,2) t,generate_series(1,2) i;
      insert into private.league_slots(match_id,team,position,owner_id)
        select mid,team,position,player_id from public.match_players where match_id=mid;
      perform private.refresh_lineup(mid);
    end loop;
  end loop;
  if n<>30 then raise exception 'Unvollständiger Spielplan.'; end if;
  perform private.final_schedule(p_season,(d.rules->>'places')::int);
  update private.league_draws set status='published' where season_id=p_season;
  update public.seasons set results_entry_enabled=true,regular_schedule_locked=true where id=p_season;
end;
$$;

create function private.apply_helper(mid text,pid text) returns void language plpgsql set search_path='' as $$
declare s private.league_slots;
begin
  update private.league_slots set state='filled' where match_id=mid and owner_id=pid and state in ('offered','pending')
    returning * into s;
  if not found then raise exception 'Kein offenes Angebot.'; end if;
  if s.helper is not null then
    update public.match_players set player_id=s.helper where match_id=mid and team=s.team and position=s.position;
    delete from public.predictions where match_id=mid and user_id in (select id from public.profiles where player_id=s.helper);
  end if;
  perform private.refresh_lineup(mid);
end;
$$;

create function public.league_helper(p_match text,p_owner text,p_action text,p_helper text default null,
  p_guest text default null,p_strength int default null,p_proposal bigint default null)
returns void language plpgsql security definer set search_path='' as $$
declare m public.matches; s private.league_slots; me text; admin boolean; member boolean;
begin
  select player_id,app_role='admin' into me,admin from public.profiles where id=auth.uid() and private.user_email_is_confirmed(id);
  if not found then raise exception 'Bitte anmelden.'; end if;
  select * into m from public.matches where id=p_match and actual_sets is null and cancelled_at is null for update;
  if not found or exists(select from public.live_match_sessions where match_id=p_match and status in ('live','needs_server','ready_to_finish')) then raise exception 'Partie nicht offen.'; end if;
  perform private.active_league(m.season_id);
  select * into s from private.league_slots where match_id=p_match and owner_id=p_owner for update;
  if not found or s.state in ('pending','filled') then raise exception 'Platz nicht verfügbar.'; end if;
  member:=exists(select from private.league_slots where match_id=p_match and owner_id=me and state='regular');
  if p_action='late' then
    if not exists(select from public.result_proposals where id=p_proposal and match_id=p_match and proposed_by=auth.uid() and status='pending')
      or not member or me=p_owner then raise exception 'Eigener Ergebnisvorschlag fehlt.'; end if;
  elsif exists(select from public.result_proposals where match_id=p_match and status='pending') then
    raise exception 'Ergebnis bereits vorgeschlagen.';
  end if;
  if p_action='open' and (admin or (member and me=p_owner and s.state='regular')) then
    update private.league_slots set state='open',helper=null,guest=null,strength=null where match_id=p_match and owner_id=p_owner;
    return;
  elsif p_action='accept' and (member or admin) and me is distinct from s.helper and s.state='offered' then
    perform private.apply_helper(p_match,p_owner); return;
  elsif p_action='offer' and s.state='open' and me is not null then p_helper:=me; p_guest:=null;
  elsif p_action='assign' and admin then null;
  elsif p_action='late' then null;
  else raise exception 'Keine Berechtigung oder Platz bereits vergeben.'; end if;
  if p_helper is not null then
    if not exists(select from private.league_entries where season_id=m.season_id and player_id=p_helper and state='confirmed')
      or exists(select from public.match_players where match_id=p_match and player_id=p_helper)
      then raise exception 'Eine andere Person aus der Liga wählen.'; end if;
    p_guest:=null; p_strength:=null;
  else
    if not coalesce(length(trim(p_guest)) between 1 and 60 and p_guest !~ '[<>"&[:cntrl:]]',false) then raise exception 'Gastname fehlt.'; end if;
    if not admin or p_strength is null then
      select round(avg(private.padel_admin_elo(player_id))) into p_strength from public.season_players where season_id=m.season_id;
    end if;
  end if;
  update private.league_slots set state=case when p_action='late' then 'pending' else 'offered' end,
    helper=p_helper,guest=trim(p_guest),strength=p_strength,proposal=case when p_action='late' then p_proposal end
    where match_id=p_match and owner_id=p_owner;
  if p_action='assign' then perform private.apply_helper(p_match,p_owner); end if;
end;
$$;

create function public.league_submit_result(p_match_id text,p_result_details text,p_actual_sets text,p_winner smallint,
  p_match_at timestamp,p_owner text,p_helper text,p_guest text) returns void
language plpgsql security definer set search_path='' as $$
declare proposal_id bigint;
begin
  proposal_id:=public.submit_match_result(p_match_id,p_result_details,p_actual_sets,p_winner,p_match_at);
  perform public.league_helper(p_match_id,p_owner,'late',p_helper,p_guest,null,proposal_id);
end;
$$;

create function private.resolve_helper() returns trigger language plpgsql security definer set search_path='' as $$
declare s private.league_slots;
begin
  if tg_op='INSERT' then
    -- A counterproposal still concerns the same lineup.
    update private.league_slots slot set proposal=new.id from public.result_proposals old_proposal
      where slot.match_id=new.match_id and slot.state='pending' and old_proposal.id=slot.proposal and old_proposal.status='superseded';
    return new;
  end if;
  for s in select * from private.league_slots where proposal=new.id and state='pending' loop
    if new.status='confirmed' then
      if not exists(select from public.profiles p join private.league_slots l on l.owner_id=p.player_id
        where p.id=new.confirmed_by and l.match_id=new.match_id and l.team<>new.proposed_by_team and l.state='regular'
          and p.player_id<>s.owner_id) then raise exception 'Die Gegenseite muss die Aushilfe mitbestätigen.'; end if;
      perform private.apply_helper(new.match_id,s.owner_id);
    end if;
  end loop;
  return new;
end;
$$;
create trigger league_helper_counter after insert on public.result_proposals for each row execute function private.resolve_helper();
create trigger league_helper_resolution after update of status on public.result_proposals
  for each row when (old.status='pending' and new.status='confirmed') execute function private.resolve_helper();

create function public.padel_admin_replace(p_season text,p_old text,p_new text) returns void
language plpgsql security definer set search_path='' as $$
declare mid text;
begin
  perform private.require_padel_admin();
  perform private.active_league(p_season);
  if not exists(select from private.league_entries where season_id=p_season and player_id=p_old and state='confirmed')
    or exists(select from public.season_players where season_id=p_season and player_id=p_new)
    or not exists(select from private.league_draws where season_id=p_season and status='published')
    or exists(select from public.season_tournament_players where season_id=p_season)
    then raise exception 'Startplatz kann nicht übernommen werden.'; end if;
  update private.league_entries set state='left',notice='Dein Startplatz wurde freigegeben.' where season_id=p_season and player_id=p_old;
  if p_new is not null then
    insert into public.players(id,display_name,initials,company,initial_elo)
      select id,display_name,initials,company,initial_elo from private.admin_people where id=p_new on conflict do nothing;
    insert into private.league_entries(season_id,player_id,state,notice) values(p_season,p_new,'confirmed','Du rückst dauerhaft nach.')
      on conflict(season_id,player_id) do update set state='confirmed',notice=excluded.notice;
    insert into public.season_players(season_id,league_id,player_id,start_elo) values(p_season,'main',p_new,private.padel_admin_elo(p_new));
  end if;
  for mid in select m.id from public.matches m join private.league_slots s on s.match_id=m.id
    where m.season_id=p_season and s.owner_id=p_old and m.actual_sets is null and m.cancelled_at is null for update of m loop
    if exists(select from public.result_proposals where match_id=mid and status='pending')
      or exists(select from public.live_match_sessions where match_id=mid and status in ('live','needs_server','ready_to_finish')) then
      raise exception 'Laufende Partie oder Ergebnisvorschlag zuerst klären.'; end if;
    update private.league_slots set state=case when p_new is null then 'open' else 'regular' end,
      guest=null,strength=null,helper=null where match_id=mid and owner_id=p_old;
    update public.match_players mp set player_id=coalesce(p_new,p_old) from private.league_slots s
      where s.match_id=mid and s.owner_id=p_old and (mp.match_id,mp.team,mp.position)=(s.match_id,s.team,s.position);
    delete from public.predictions where match_id=mid and user_id in (select id from public.profiles where player_id=p_new);
    perform private.refresh_lineup(mid);
  end loop;
  if p_new is not null then
    update private.league_slots s set owner_id=p_new from public.matches m where s.match_id=m.id and m.season_id=p_season and s.owner_id=p_old;
  end if;
end;
$$;

-- A completed event contributes its original deltas, even when an earlier match changes.
create or replace function private.padel_admin_elo(p_id text) returns integer
language sql stable set search_path='' as $$
  select coalesce((select initial_elo from public.players where id=p_id),
    (select initial_elo from private.admin_people where id=p_id)) +
    coalesce((select sum(c.delta) from public.match_elo_changes c join public.matches m on m.id=c.match_id
      join public.seasons s on s.id=m.season_id where c.player_id=p_id and m.counts_for_elo and s.counts_for_profile),0)::int;
$$;

create or replace function private.recalculate_global_elo_from_point(p_replay_at timestamptz,p_replay_id text)
returns void language plpgsql security definer set search_path='' as $$
declare
  m record; p record; ratings jsonb; before_match jsonb; ids text[]; strength int[];
  a int[]; b int[]; sets int; margin numeric; factor numeric; next_rating int;
begin
  perform pg_advisory_xact_lock(70317,20270909);
  if p_replay_at is null or p_replay_id is null then raise exception 'Startpunkt fehlt.'; end if;
  if exists(select from public.match_players mp join public.matches x on x.id=mp.match_id
      join public.seasons s on s.id=x.season_id
      where s.counts_for_profile and x.counts_for_elo and x.actual_sets is not null
      group by x.match_at,mp.player_id having count(*)>1) then
    raise exception 'Zwei Elo-Partien zur selben Zeit sind nicht möglich.';
  end if;
  delete from public.match_elo_changes c using public.matches x,public.seasons s
    where c.match_id=x.id and s.id=x.season_id and s.completed_at is null and s.counts_for_profile
      and (x.id=p_replay_id or (x.match_at,x.id)>=(p_replay_at,p_replay_id));
  select jsonb_object_agg(u.id,u.initial_elo+coalesce(previous.gain,0)) into ratings
    from public.players u left join (
      select c.player_id,sum(c.delta) gain from public.match_elo_changes c join public.matches x on x.id=c.match_id
        join public.seasons s on s.id=x.season_id where s.counts_for_profile and x.counts_for_elo
        and (x.match_at,x.id)<(p_replay_at,p_replay_id) group by c.player_id
    ) previous on previous.player_id=u.id where u.initial_elo is not null;
  for m in select x.*,s.completed_at from public.matches x join public.seasons s on s.id=x.season_id
    where s.counts_for_profile and x.counts_for_elo and x.actual_sets is not null and x.winner is not null
      and (x.match_at,x.id)>=(p_replay_at,p_replay_id) order by x.match_at,x.id loop
    if m.completed_at is not null then
      for p in select * from public.match_elo_changes where match_id=m.id loop
        ratings:=jsonb_set(ratings,array[p.player_id],to_jsonb((ratings->>p.player_id)::int+p.delta));
      end loop;
      continue;
    end if;
    before_match:=ratings;
    select array_agg(mp.player_id order by mp.team,mp.position),
      array_agg(coalesce(slot.strength,(before_match->>mp.player_id)::int) order by mp.team,mp.position)
      into ids,strength from public.match_players mp left join private.league_slots slot using(match_id,team,position)
      where mp.match_id=m.id;
    if cardinality(ids) is distinct from 4 or array_position(strength,null) is not null then
      raise exception 'Unvollständige Teams oder Elo für %.',m.id; end if;
    select array_agg(score[1]::int order by n),array_agg(score[2]::int order by n) into a,b
      from regexp_matches(regexp_replace(m.result_details,'\([^)]*\)','','g'),'(\d+)\s*:\s*(\d+)','g')
        with ordinality r(score,n);
    sets:=case m.format when 'single-set' then 1 else 2 end;
    if coalesce(cardinality(a),0)<sets then raise exception 'Ergebnis unvollständig.'; end if;
    select abs(sum(a[i]-b[i])) into margin from generate_series(1,sets) i;
    if sets=2 and cardinality(a)>=3 then margin:=margin+abs(a[3]-b[3])*0.3; end if;
    factor:=power(log(10::numeric,margin+1),3)+2;
    for i in 1..4 loop
      continue when exists(select from private.league_slots where match_id=m.id and state='filled'
        and team=1+(i-1)/2 and position=1+(i-1)%2);
      next_rating:=private.calculate_elo_after_match(strength[i],strength[case when i<=2 then 3 else 1 end],
        strength[case when i<=2 then 4 else 2 end],m.winner=1+(i-1)/2,factor,m.competition_stage);
      insert into public.match_elo_changes(match_id,player_id,old_elo,new_elo) values(m.id,ids[i],strength[i],next_rating);
      ratings:=jsonb_set(ratings,array[ids[i]],to_jsonb(next_rating));
    end loop;
  end loop;
end;
$$;

-- Preserve the existing profile projection, including training rows. Filter before aggregation.
do $$ begin
  execute 'create view private.league_history_source as '||pg_get_viewdef('private.player_profile_match_rows'::regclass);
end $$;
create or replace view private.player_profile_match_rows as
  select h.* from private.league_history_source h where not exists(
    select from private.league_archives a where a.season_id=h.season_id) and not exists(
    select from private.league_slots s join public.match_players mp using(match_id,team,position)
    where s.match_id=h.row_id and mp.player_id=h.player_id and s.state='filled')
  union all
  select h.* from private.league_archives a cross join lateral
    jsonb_populate_recordset(null::private.league_history_source,a.history) h;

create or replace view private.season_player_statistics as
with credited as (
  select h.*,coalesce(s.owner_id,h.player_id) credited_id from private.player_profile_match_rows h
    left join public.match_players mp on mp.match_id=h.row_id and mp.player_id=h.player_id
    left join private.league_slots s on (s.match_id,s.team,s.position)=(mp.match_id,mp.team,mp.position)
  where h.counts_for_ranking
), totals as (
  select sp.season_id,sp.league_id,sp.player_id,p.display_name,s.label season_label,s.is_active,
    count(h.row_id)::int matches,count(h.row_id) filter(where h.outcome='win')::int wins,
    coalesce(sum(h.points),0)::int points,coalesce(sum(h.games_for),0)::int games_for,
    coalesce(sum(h.games_against),0)::int games_against
  from public.season_players sp join public.players p on p.id=sp.player_id
    join public.seasons s on s.id=sp.season_id and s.counts_for_profile
    left join credited h on h.season_id=sp.season_id and h.credited_id=sp.player_id
    left join private.league_entries e on e.season_id=sp.season_id and e.player_id=sp.player_id
  where e.state is distinct from 'left' and not exists(select from private.league_archives a where a.season_id=sp.season_id)
  group by sp.season_id,sp.league_id,sp.player_id,p.display_name,s.label,s.is_active
)
select totals.*,row_number() over(partition by season_id,league_id order by points desc,
  games_for-games_against desc,games_for desc,display_name,player_id)::int rank from totals
union all
select h.* from private.league_archives a cross join lateral jsonb_to_recordset(a.standings)
  h(season_id text,league_id text,player_id text,display_name text,season_label text,is_active bool,
    matches int,wins int,points int,games_for int,games_against int,rank int);


alter function private.get_prediction_bonus_results(text) rename to legacy_bonus_results;
create function private.get_prediction_bonus_results(p_season_id text)
returns table(question_type text,resolved bool,correct_answers text[]) language plpgsql stable security definer set search_path='' as $$
begin
  if exists(select from private.league_archives where season_id=p_season_id) then
    return query select * from jsonb_to_recordset((select solutions from private.league_archives where season_id=p_season_id))
      as r(question_type text,resolved bool,correct_answers text[]);
    return;
  end if;
  if exists(select from private.admin_competitions where season_id=p_season_id and rules->>'format'='cup') then
    return query select * from private.cup_bonus(p_season_id);
    return;
  end if;
  return query select * from private.legacy_bonus_results(p_season_id);
  return query with scores as (
    select player_id,wins,wins::numeric/nullif(matches,0) rate from private.season_player_statistics where season_id=p_season_id
  ), status as (
    select count(*)>0 and bool_and(actual_sets is not null or cancelled_at is not null) ready from public.matches
      where season_id=p_season_id and competition_stage='league'
  )
  select 'league_wins',ready,array(select player_id from scores where ready and wins=(select max(wins) from scores) order by player_id) from status
  union all
  select 'league_rate',ready,array(select player_id from scores where ready and rate=(select max(rate) from scores) order by player_id) from status;
end;
$$;

-- Keep existing points, excluding absent players when their slot was filled by a guest.
create or replace function private.get_prediction_leaderboard_rows(p_season_id text)
returns table (
  user_id uuid,
  display_name text,
  is_player boolean,
  predictions_count bigint,
  scored_count bigint,
  exact_count bigint,
  tendency_count bigint,
  near_count bigint,
  passive_count bigint,
  bonus_points bigint,
  points bigint
)
language sql
stable
security definer
set search_path = ''
as $$
  with prediction_scores as (
    select
      prediction.user_id,
      prediction.match_id,
      prediction.prediction,
      match.format,
      match.actual_sets,
      case when match.format = 'single-set'
        then replace(substring(match.result_details from '([0-9]+\s*:\s*[0-9]+)'), ' ', '')
        else match.actual_sets
      end as actual_value,
      case when match.format = 'single-set'
        then split_part(prediction.prediction, ':', 1)::integer > split_part(prediction.prediction, ':', 2)::integer
        else prediction.prediction in ('2:0', '2:1')
      end as predicted_team_one,
      case when match.format = 'single-set'
        then split_part(replace(substring(match.result_details from '([0-9]+\s*:\s*[0-9]+)'), ' ', ''), ':', 1)::integer
          > split_part(replace(substring(match.result_details from '([0-9]+\s*:\s*[0-9]+)'), ' ', ''), ':', 2)::integer
        else match.actual_sets in ('2:0', '2:1')
      end as actual_team_one
    from public.predictions as prediction
    join public.matches as match on match.id = prediction.match_id
    where match.season_id = p_season_id
      and match.cancelled_at is null
      and not exists (
        select 1
        from public.profiles as own_profile
        join public.match_players as own_member on own_member.player_id = own_profile.player_id
        where own_profile.id = prediction.user_id
          and own_member.match_id = prediction.match_id
      )
  ), scored_predictions as (
    select
      prediction_scores.*,
      case
        when actual_sets is null then null
        when prediction = actual_value then 4
        when format = 'single-set'
          and predicted_team_one = actual_team_one
          and split_part(prediction, ':', 1)::integer - split_part(prediction, ':', 2)::integer
            = split_part(actual_value, ':', 1)::integer - split_part(actual_value, ':', 2)::integer then 3
        when predicted_team_one = actual_team_one then 2
        else 0
      end::bigint as awarded_points
    from prediction_scores
  ), own_match_tips as (
    select * from private.get_prediction_own_match_tips(p_season_id)
  ), leaderboard_entries as (
    select
      scored.user_id,
      scored.match_id,
      true as is_prediction,
      scored.awarded_points is not null as is_scored,
      scored.awarded_points = 4 and scored.prediction = scored.actual_value as is_exact,
      scored.awarded_points in (2, 3) as is_tendency,
      scored.awarded_points = 3 as is_near,
      false as is_passive,
      coalesce(scored.awarded_points, 0)::bigint as awarded_points
    from scored_predictions as scored

    union all

    select
      profile.id,
      own_tip.match_id,
      false,
      true,
      false,
      false,
      false,
      true,
      own_tip.awarded_points
    from own_match_tips as own_tip
    join public.match_players as member
      on member.match_id = own_tip.match_id
     and member.team = own_tip.team
     and not exists (
       select from private.league_slots s where (s.match_id,s.team,s.position)=(member.match_id,member.team,member.position)
         and s.state='filled' and s.guest is not null
     )
    join public.profiles as profile on profile.player_id = member.player_id
  ), match_totals as (
    select
      entry.user_id,
      count(entry.match_id) filter (where entry.is_prediction) as predictions_count,
      count(entry.match_id) filter (where entry.is_scored) as scored_count,
      count(entry.match_id) filter (where entry.is_exact) as exact_count,
      count(entry.match_id) filter (where entry.is_tendency) as tendency_count,
      count(entry.match_id) filter (where entry.is_near) as near_count,
      count(entry.match_id) filter (where entry.is_passive) as passive_count,
      sum(entry.awarded_points)::bigint as points
    from leaderboard_entries as entry
    group by entry.user_id
  ), bonus_results as materialized (
    select * from private.get_prediction_bonus_results(p_season_id)
  ), bonus_totals as (
    select
      selection.user_id,
      count(distinct selection.question_id)::bigint as predictions_count,
      coalesce(sum(case
        when result.resolved and selection.answer = any(result.correct_answers)
          then question.points_per_correct
        else 0
      end), 0)::bigint as bonus_points
    from public.prediction_bonus_selections as selection
    join public.prediction_bonus_questions as question on question.id = selection.question_id
    join bonus_results as result on result.question_type = question.question_type
    where question.season_id = p_season_id
    group by selection.user_id
  ), leaderboard_users as (
    select user_id from match_totals
    union
    select user_id from bonus_totals
  )
  select
    profile.id,
    profile.display_name,
    profile.player_id is not null,
    coalesce(match_totals.predictions_count, 0) + coalesce(bonus_totals.predictions_count, 0),
    coalesce(match_totals.scored_count, 0),
    coalesce(match_totals.exact_count, 0),
    coalesce(match_totals.tendency_count, 0),
    coalesce(match_totals.near_count, 0),
    coalesce(match_totals.passive_count, 0),
    coalesce(bonus_totals.bonus_points, 0),
    coalesce(match_totals.points, 0) + coalesce(bonus_totals.bonus_points, 0)
  from leaderboard_users
  join public.profiles as profile on profile.id = leaderboard_users.user_id
  left join match_totals on match_totals.user_id = leaderboard_users.user_id
  left join bonus_totals on bonus_totals.user_id = leaderboard_users.user_id;
$$;

alter function public.get_public_season(text) set schema private;
create function public.get_public_season(p_season_id text) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare payload jsonb; d private.admin_competitions;
begin
  select a.payload into payload from private.league_archives a where season_id=p_season_id;
  if found then return payload; end if;
  payload:=private.get_public_season(p_season_id);
  select * into d from private.admin_competitions where season_id=p_season_id;
  if not found then
    if payload->>'completedAt' is not null then return payload; end if;
    return jsonb_set(payload,'{participants}',coalesce((select jsonb_agg(p||jsonb_build_object('currentElo',
      coalesce(private.padel_admin_elo(p->>'playerId'),(p->>'currentElo')::int)) order by n)
      from jsonb_array_elements(payload->'participants') with ordinality t(p,n)),'[]'));
  end if;
  return payload||jsonb_build_object(
    'registration',jsonb_build_object('mode',d.rules->>'registration','deadline',d.deadline,'locked',d.locked_at),
    'matchTips',(d.rules->>'tips')::bool,'knockout',(d.rules->'ko')-array['source','season'],
    'fixedDoubles',d.rules->>'partners'='fixed',
    'participants',coalesce((select jsonb_agg(p||jsonb_build_object('withdrawn',coalesce(e.state='left',false),
      'currentElo',coalesce((p->>'endElo')::int,private.padel_admin_elo(p->>'playerId'))) order by n)
      from jsonb_array_elements(payload->'participants') with ordinality t(p,n)
      left join private.league_entries e on e.season_id=p_season_id and e.player_id=p->>'playerId'),'[]'),
    'matches',coalesce((select jsonb_agg(m||jsonb_build_object('slots',(
      select jsonb_agg(jsonb_build_object('team',team,'position',position,'owner',owner_id,
        'guest',case when state='filled' then guest end,'helper',state='filled') order by team,position)
        from private.league_slots where match_id=m->>'id')) order by n)
      from jsonb_array_elements(payload->'matches') with ordinality t(m,n)),'[]'));
end;
$$;

alter function public.get_prediction_leaderboard(text) set schema private;
create function public.get_prediction_leaderboard(p_season_id text)
returns table(user_id uuid,display_name text,is_player bool,is_benchmark bool,company text,
  previous_prediction_winner bool,previous_prediction_season_label text,previous_prediction_rank int,
  predictions_count bigint,scored_count bigint,exact_count bigint,tendency_count bigint,near_count bigint,
  passive_count bigint,bonus_points bigint,points bigint,bonus_prediction_count bigint)
language plpgsql stable security definer set search_path='' as $$
declare snapshot jsonb;
begin
  select leaderboard into snapshot from private.league_archives where season_id=p_season_id;
  if found then
    return query select * from jsonb_to_recordset(snapshot) as r(user_id uuid,display_name text,is_player bool,is_benchmark bool,
      company text,previous_prediction_winner bool,previous_prediction_season_label text,previous_prediction_rank int,
      predictions_count bigint,scored_count bigint,exact_count bigint,tendency_count bigint,near_count bigint,
      passive_count bigint,bonus_points bigint,points bigint,bonus_prediction_count bigint);
  else return query select * from private.get_prediction_leaderboard(p_season_id); end if;
end;
$$;

alter function public.get_player_profile(text) set schema private;
revoke all on function private.get_player_profile(text) from public,anon,authenticated;
create function public.get_player_profile(p_player_id text) returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_set(private.get_player_profile(p_player_id),'{summary,currentElo}',
    coalesce(to_jsonb(private.padel_admin_elo(p_player_id)),'null'));
$$;
revoke all on function public.get_player_profile(text) from public;
grant execute on function public.get_player_profile(text) to anon,authenticated;

alter function public.get_public_all_time_statistics() set schema private;
revoke all on function private.get_public_all_time_statistics() from public,anon,authenticated;
create function public.get_public_all_time_statistics() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb:=private.get_public_all_time_statistics(); k text;
begin
  foreach k in array array['players','rankingPlayers','trainingPlayers'] loop
    result:=jsonb_set(result,array[k],coalesce((select jsonb_agg(p||jsonb_build_object('currentElo',
      coalesce(private.padel_admin_elo(p->>'playerId'),(p->>'currentElo')::int)) order by n)
      from jsonb_array_elements(result->k) with ordinality t(p,n)),'[]'));
  end loop;
  return jsonb_set(result,'{matches}',coalesce((select jsonb_agg(case when exists(
    select from private.league_slots where match_id=m->>'id' and state='filled') then
    m||jsonb_build_object('slots',(select jsonb_agg(jsonb_build_object('team',team,'position',position,
      'helper',state='filled','guest',guest)) from private.league_slots where match_id=m->>'id'))
    else m end order by n) from jsonb_array_elements(result->'matches') with ordinality t(m,n)),'[]'));
end;
$$;
revoke all on function public.get_public_all_time_statistics() from public;
grant execute on function public.get_public_all_time_statistics() to anon,authenticated;

create function private.archive_league(sid text) returns void language sql set search_path='' as $$
  insert into private.league_archives
  select sid,public.get_public_season(sid),
    (select jsonb_agg(t order by rank) from private.season_player_statistics t where season_id=sid),
    (select jsonb_agg(t) from private.player_profile_match_rows t where season_id=sid),
    (select jsonb_agg(t) from public.player_achievements t where season_id=sid),
    (select jsonb_agg(t) from public.match_elo_changes t join public.matches m on m.id=t.match_id where m.season_id=sid),
    (select jsonb_agg(t) from public.predictions t join public.matches m on m.id=t.match_id where m.season_id=sid),
    (select jsonb_agg(t) from public.prediction_bonus_questions t where season_id=sid),
    (select jsonb_agg(t) from public.prediction_bonus_selections t join public.prediction_bonus_questions q on t.question_id=q.id where q.season_id=sid),
    (select jsonb_agg(t) from private.get_prediction_bonus_results(sid) t),
    coalesce((select jsonb_agg(t) from public.get_prediction_leaderboard(sid) t),'[]')
  on conflict do nothing;
$$;
select private.archive_league(id) from public.seasons where completed_at is not null;

create function private.freeze_league() returns trigger language plpgsql security definer set search_path='' as $$
begin
  perform private.archive_league(new.id);
  return new;
end;
$$;
create constraint trigger freeze_league after update on public.seasons deferrable initially deferred
  for each row when(old.completed_at is null and new.completed_at is not null) execute function private.freeze_league();

create function private.guard_league() returns trigger language plpgsql security definer set search_path='' as $$
declare r jsonb; sid text; closed timestamptz;
begin
  for r in select to_jsonb(old) where tg_op<>'INSERT' union select to_jsonb(new) where tg_op<>'DELETE' loop
    if tg_table_name='seasons' then
      if old.completed_at is not null and (tg_op='DELETE' or to_jsonb(new)-'is_active'<>to_jsonb(old)-'is_active') then
        raise exception 'Saison bereits abgeschlossen.'; end if;
      return coalesce(new,old);
    elsif tg_table_name='prediction_bonus_selections' then
      select season_id into sid from public.prediction_bonus_questions where id=r->>'question_id';
    elsif r ? 'match_id' then select season_id into sid from public.matches where id=r->>'match_id';
    else sid:=r->>'season_id'; end if;
    if sid is null then continue; end if;
    select completed_at into closed from public.seasons where id=sid for share;
    if closed is not null then raise exception 'Saison bereits abgeschlossen.'; end if;
    if tg_table_name='result_proposals' and tg_op<>'DELETE' and exists(
      select from private.league_slots s join public.profiles p on p.player_id=s.owner_id
        where s.match_id=r->>'match_id' and s.state='filled' and s.guest is not null
        and p.app_role<>'admin' and p.id=coalesce((r->>'confirmed_by')::uuid,(r->>'proposed_by')::uuid))
      then raise exception 'Nur eingesetzte Spieler können ein Ergebnis bestätigen.'; end if;
    if tg_op<>'DELETE' and tg_table_name in ('predictions','prediction_bonus_selections') then
      if tg_table_name='predictions' and exists(select from private.admin_competitions where season_id=sid and rules->>'tips'='false')
        then raise exception 'Partietipps sind deaktiviert.'; end if;
      if not exists(select from public.profiles where id=(r->>'user_id')::uuid and is_benchmark) then
        perform private.lock_league(sid,case when tg_table_name='predictions' then 'Partietipp' else 'Bonustipp' end);
      end if;
    end if;
  end loop;
  return coalesce(new,old);
end;
$$;
create trigger league_guard before update or delete on public.seasons for each row execute function private.guard_league();
do $$
declare tbl text;
begin
  foreach tbl in array array['season_players','season_matchdays','matches','match_players','match_elo_changes',
    'season_tournament_players','player_achievements','result_proposals','predictions','prediction_bonus_questions',
    'prediction_bonus_selections'] loop
    execute format('create trigger league_guard before insert or update or delete on public.%I for each row execute function private.guard_league()',tbl);
  end loop;
end;
$$;

create or replace function private.auto_confirm_expired_results()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  expired_proposal_ids bigint[];
  confirmed_match_count integer := 0;
  confirmed_training_count integer := 0;
begin
  -- Lock every currently available candidate before taking the global Elo lock.
  -- This preserves the lock order used by interactive confirmations and skips
  -- proposals that are being confirmed or replaced at the same time.
  select coalesce(array_agg(expired.id order by expired.created_at, expired.id), '{}'::bigint[])
  into expired_proposal_ids
  from (
    select proposal.id, proposal.created_at
    from public.result_proposals as proposal
    join public.matches as match on match.id = proposal.match_id
    where proposal.status = 'pending'
      and not exists (select from private.league_slots as slot where slot.proposal = proposal.id and state='pending')
      and proposal.created_at <= now() - interval '48 hours'
      and match.actual_sets is null
    order by proposal.created_at, proposal.id
    for update of proposal, match skip locked
  ) as expired;

  if cardinality(expired_proposal_ids) > 0 then
    perform pg_advisory_xact_lock(70317, 20270909);

    update public.result_proposals as proposal
    set status = 'confirmed',
      confirmed_by = null,
      resolved_at = now()
    where proposal.id = any(expired_proposal_ids)
      and proposal.status = 'pending';

    update public.matches as match
    set match_at = proposal.match_at,
      result_details = proposal.result_details,
      actual_sets = proposal.actual_sets,
      winner = proposal.winner
    from public.result_proposals as proposal
    where proposal.id = any(expired_proposal_ids)
      and proposal.match_id = match.id
      and proposal.status = 'confirmed'
      and proposal.confirmed_by is null
      and match.actual_sets is null;

    get diagnostics confirmed_match_count = row_count;
  end if;

  with expired_sessions as (
    select session.id
    from public.training_sessions as session
    where session.status = 'pending'
      and session.created_at <= now() - interval '48 hours'
    order by session.created_at, session.id
    for update skip locked
  )
  update public.training_sessions as session
  set status = 'confirmed',
    confirmed_by = null,
    confirmed_at = now()
  where session.id in (select expired.id from expired_sessions as expired)
    and session.status = 'pending';

  get diagnostics confirmed_training_count = row_count;

  return jsonb_build_object(
    'confirmedMatches', confirmed_match_count,
    'confirmedTrainings', confirmed_training_count
  );
end;
$$;

create function private.league_blockers(sid text) returns jsonb language sql stable set search_path='' as $$
  with fixtures as (select * from public.matches where season_id=sid), problems as (
    select null::text mid,'Spielplan oder Endrunde unvollständig' reason from public.seasons s
      where s.id=sid and (not regular_schedule_locked or case when tournament_mode='knockout_redraw' then
        (select count(*) from fixtures)<>(select private.capacity(rules)/2-1+case when rules#>>'{ko,final}'='four' then 2 else 0 end from private.admin_competitions where season_id=sid)
        or exists(select from fixtures where cancelled_at is not null)
        else tournament_mode not in ('none','direct_final_four','top8_semifinals')
        or (select count(*) from fixtures where competition_stage='league')<>30
        or (select count(*) from fixtures where competition_stage='semifinal')<>case when qualification_places>=8 then 2 else 0 end
        or (select count(*) from fixtures where competition_stage='quarterfinal')<>case when qualification_places=16 then 4 else 0 end
        or (select count(*) from fixtures where competition_stage='final_four')<>case when qualification_places>0 then 3 else 0 end end)
    union all
    select m.id,coalesce(m.display_label,m.id)||' · '||case
      when exists(select from public.result_proposals where match_id=m.id and status='pending') then 'Bestätigung fehlt'
      when exists(select from private.league_slots where match_id=m.id and state in ('open','pending','offered')) then 'Aushilfe offen'
      when (select count(*) from public.match_players where match_id=m.id)<>4 then 'Besetzung offen'
      else 'Ergebnis fehlt' end
    from fixtures m where m.cancelled_at is null and (m.actual_sets is null or m.match_at is null or m.winner is null
      or (select count(*) from public.match_players where match_id=m.id)<>4
      or exists(select from public.result_proposals where match_id=m.id and status='pending')
      or exists(select from private.league_slots where match_id=m.id and state in ('open','pending','offered')))
    union all
    select null,'Bonusfrist läuft noch' where exists(select from public.prediction_bonus_questions where season_id=sid and lock_at>now())
  )
  select coalesce(jsonb_agg(problems order by mid),'[]') from problems;
$$;

alter function private.try_complete_season(text) rename to complete_valid_season;
create function private.try_complete_season(p_season_id text) returns boolean language plpgsql security definer set search_path='' as $$
declare d private.admin_competitions;
begin
  select * into d from private.admin_competitions where season_id=p_season_id;
  if found and (d.rules->>'finish'='manual' or private.league_blockers(p_season_id)<>'[]') then return false; end if;
  return private.complete_valid_season(p_season_id);
end;
$$;

create function public.padel_admin_complete(p_season text) returns void language plpgsql security definer set search_path='' as $$
begin
  perform private.require_padel_admin();
  perform pg_advisory_xact_lock(70317,20270909);
  perform private.active_league(p_season);
  if private.league_blockers(p_season)<>'[]' or not private.complete_valid_season(p_season) then
    raise exception 'Offene Entscheidungen zuerst klären.'; end if;
end;
$$;

-- Freeze at the last fixture, applying archived deltas to the current timeline.
create function private.finish_ratings() returns trigger language plpgsql security definer set search_path='' as $$
begin
  update public.season_players sp set end_elo=coalesce(p.initial_elo+(select coalesce(sum(c.delta),0)
    from public.match_elo_changes c join public.matches m on m.id=c.match_id join public.seasons s on s.id=m.season_id
    where c.player_id=sp.player_id and s.counts_for_profile and m.counts_for_elo
      and m.match_at<=(select max(match_at) from public.matches where season_id=new.id)),sp.start_elo)
    from public.players p where p.id=sp.player_id and sp.season_id=new.id;
  return new;
end;
$$;
create trigger league_finish_ratings before update of completed_at on public.seasons for each row
  when (old.completed_at is null and new.completed_at is not null) execute function private.finish_ratings();

create function private.set_league_betting() returns trigger language plpgsql security definer set search_path='' as $$
declare tips boolean;
begin
  select (rules->>'tips')::bool into tips from private.admin_competitions where season_id=new.season_id;
  if found then
    new.betting_open:=tips and new.actual_sets is null and new.cancelled_at is null and
      case when new.competition_stage='league' then new.betting_open else
        new.match_at is not null and (select count(*) from public.match_players where match_id=new.id)=4 end;
  end if;
  return new;
end;
$$;
create trigger zz_league_betting before insert or update on public.matches for each row execute function private.set_league_betting();
revoke all on function private.set_league_betting() from public,anon,authenticated;

create function private.check_lineup() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if exists(select from private.league_slots where match_id=new.id and state not in ('regular','filled')) then
    raise exception 'Zuerst die Aushilfe bestätigen.'; end if;
  return new;
end;
$$;
create trigger league_lineup before update of actual_sets on public.matches for each row
  when(new.actual_sets is not null) execute function private.check_lineup();

create function public.padel_admin_correct(p_match text,p_before text,p_result text,p_apply bool default false,p_started bool default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare m public.matches; score record; stages text[]; affected jsonb; sid text; d private.admin_competitions; next_day int;
begin
  perform private.require_padel_admin();
  select * into m from public.matches where id=p_match and actual_sets is not null for update;
  if not found or m.result_details is distinct from p_before then raise exception 'Ergebnis hat sich geändert.'; end if;
  sid:=m.season_id;
  perform pg_advisory_xact_lock(70317,20270909);
  d:=private.active_league(sid);
  select * into score from private.derive_official_result(p_result);
  perform private.validate_result_for_format(m.format,p_result,score.actual_sets,score.winner);
  select min(x.matchday) into next_day from public.matches x where x.season_id=sid
    and x.competition_stage<>'league' and x.matchday>m.matchday;
  select array_agg(distinct x.competition_stage) into stages from public.matches x
    where x.season_id=sid and x.matchday=next_day and next_day>coalesce(d.started_round,0);
  if exists(select from public.matches x where x.season_id=sid and x.competition_stage=any(stages)
      and (x.actual_sets is not null or exists(select from public.result_proposals where match_id=x.id and status='pending')
        or exists(select from public.live_match_sessions where match_id=x.id and status in ('live','needs_server','ready_to_finish'))))
    then stages:='{}'; end if;
  affected:=jsonb_build_object('ratings',(select count(*) from public.matches x join public.seasons s on s.id=x.season_id
      where s.completed_at is null and s.counts_for_profile and x.counts_for_elo and x.actual_sets is not null and (x.match_at,x.id)>=(m.match_at,m.id)),
    'tips',(select count(*) from public.predictions where match_id=m.id),
    'rounds',(select count(*) from public.matches x where x.season_id=sid and x.competition_stage=any(stages)
      and exists(select from public.match_players where match_id=x.id)));
  if p_apply is true then
    if (affected->>'rounds')::int>0 and d.rules ? 'ko' then
      if p_started is null then raise exception 'Hat die nächste Runde bereits begonnen?'; end if;
      if p_started then
        update private.admin_competitions set started_round=next_day where season_id=sid;
        stages:='{}';
      end if;
    end if;
    if m.competition_stage in ('final_four','final') then
      delete from public.player_achievements where season_id=sid and kind in ('winner','finalist');
      if m.competition_stage='final_four' then perform private.award_final_four_players(sid); end if;
    end if;
    if (affected->>'rounds')::int>0 then
      delete from public.match_players mp using public.matches x where x.season_id=sid and x.competition_stage=any(stages) and mp.match_id=x.id;
      delete from public.season_tournament_players where season_id=sid and stage=any(stages);
      delete from public.player_achievements where season_id=sid and kind='final_four' and 'final_four'=any(stages);
    end if;
    update public.matches set result_details=p_result,actual_sets=score.actual_sets,winner=score.winner where id=m.id;
    if (affected->>'rounds')::int>0 then
      update private.league_entries e set knockout_elo=null where season_id=sid and knockout_elo is not null
        and not exists(select from public.season_tournament_players q where q.season_id=sid and q.player_id=e.player_id);
    end if;
    delete from public.predictions t using public.matches x,public.match_players mp,public.profiles p
      where x.season_id=sid and x.competition_stage=any(stages) and t.match_id=x.id and mp.match_id=x.id
      and p.id=t.user_id and p.player_id=mp.player_id;
  end if;
  return affected;
end;
$$;

-- Record the first official rating after the qualifying result, before the next stage.
create function private.capture_qualification() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.competition_stage='league' and exists(select from private.admin_competitions where season_id=new.season_id and rules ? 'ko') then
    perform private.advance_season_tournament(new.season_id);
  end if;
  update private.league_entries e set knockout_elo=private.padel_admin_elo(e.player_id)
    where e.season_id=new.season_id and e.knockout_elo is null and exists(
      select from public.season_tournament_players q where q.season_id=e.season_id and q.player_id=e.player_id);
  return null;
end;
$$;
create trigger zz_league_qualification after update of actual_sets on public.matches
  for each row when (new.actual_sets is not null) execute function private.capture_qualification();

-- A result can include the missing lineup in the same transaction, but not defer it to a later proposal.
create function private.require_lineup() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if exists(select from private.league_slots where match_id=new.match_id and state in ('open','offered')) then
    raise exception 'Bitte zuerst alle Aushilfen angeben.';
  end if;
  return null;
end;
$$;
create constraint trigger league_proposal_lineup after insert on public.result_proposals deferrable initially deferred
  for each row execute function private.require_lineup();

create function private.helper_gap(mid text) returns numeric language sql stable set search_path='' as $$
  with ratings as (
    select team,coalesce(strength,private.padel_admin_elo(coalesce(helper,owner_id))) rating
    from private.league_slots where match_id=mid
  ), teams as (
    select team,0.7*min(rating)+0.3*max(rating) elo from ratings group by team
  )
  select max(elo)-min(elo) from teams;
$$;
revoke all on function private.helper_gap(text),private.require_lineup(),private.capture_qualification() from public,anon,authenticated;

create function private.league_fixtures(sid text) returns jsonb language sql stable set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'label',m.display_label,'day',m.matchday,'stage',m.competition_stage,
    'teams',m.team_one_label||' – '||m.team_two_label,'result',m.result_details,'cancelled',m.cancelled_at,
    'gap',case when m.actual_sets is null and exists(select from private.league_slots s where s.match_id=m.id
      and s.state in ('pending','filled','offered')) then private.helper_gap(m.id) end,
    'slots',(select jsonb_agg(to_jsonb(s) order by team,position) from private.league_slots s where s.match_id=m.id))
    order by m.matchday,substring(m.id from '[0-9]+$')::int,m.id),'[]') from public.matches m where m.season_id=sid;
$$;

alter function public.padel_admin_overview() set schema private;
create function public.padel_admin_overview() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare base jsonb:=private.padel_admin_overview();
begin
  return jsonb_set(base||jsonb_build_object('classicLeague',true,'knockout',to_regprocedure('private.ko_advance(text)') is not null),'{seasons}',coalesce((select jsonb_agg(case when d.id is null then item else
    item||jsonb_build_object('managed',true,'allocated',d.allocated,'reason',d.lock_reason,'deadline',d.deadline,
      'roster',array(select sp.player_id from public.season_players sp left join private.league_entries e using(season_id,player_id)
        where sp.season_id=d.season_id and e.state is distinct from 'left' order by sp.player_id),
      'entries',coalesce((select jsonb_agg(to_jsonb(e) order by priority,joined_at,player_id)
        from private.league_entries e where e.season_id=d.season_id),'[]'),
      'draw',to_jsonb(j)-'checkpoint'-'lease','fixtures',private.league_fixtures(d.season_id),
      'blockers',private.league_blockers(d.season_id),
      'windows',(select jsonb_agg(jsonb_build_array(starts_on,ends_on) order by matchday)
         from public.season_matchdays where season_id=d.season_id and matchday<=6))
    end order by n) from jsonb_array_elements(base->'seasons') with ordinality t(item,n)
    left join private.admin_competitions d on d.season_id=item->>'id'
    left join private.league_draws j on j.season_id=d.season_id),'[]'));
end;
$$;

create function public.my_leagues() returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',d.season_id,'title',d.title,'deadline',d.deadline,'state',e.state,
    'notice',e.notice,'expires',e.expires,'released',s.regular_schedule_locked,'open',d.rules->>'registration'='open',
    'players',array(select player_id from private.league_entries where season_id=s.id and state='confirmed'),
    'fixtures',case when e.state='confirmed' then private.league_fixtures(s.id) else '[]'::jsonb end) order by s.starts_on),'[]')
  from private.admin_competitions d join public.seasons s on s.id=d.season_id
    join public.profiles p on p.id=auth.uid() and p.player_id is not null
    left join private.league_entries e on e.season_id=d.season_id and e.player_id=p.player_id
  where s.completed_at is null and (e.state is not null or (not s.regular_schedule_locked and d.rules->>'registration'='open' and d.deadline>now()));
$$;

create function public.padel_admin_window(p_season text,p_day int,p_end date) returns void
language plpgsql security definer set search_path='' as $$
begin
  perform private.require_padel_admin();
  perform private.active_league(p_season);
  update public.season_matchdays set ends_on=p_end where season_id=p_season and matchday=p_day and p_end>ends_on;
  if not found then raise exception 'Bitte ein späteres Enddatum wählen.'; end if;
end;
$$;

create function public.padel_admin_reduce(p_season text,p_places int) returns void
language plpgsql security definer set search_path='' as $$
declare d private.admin_competitions; available int;
begin
  perform private.require_padel_admin();
  d:=private.active_league(p_season);
  select count(*) into available from private.league_entries where season_id=p_season and state in ('confirmed','offered','waiting');
  if d.rules->>'format'<>'league' or p_places is distinct from (case when available>=8 then 8 when available>=4 then 4 else 0 end) or available>=(d.rules->>'places')::int
    or not exists(select from public.matches where season_id=p_season and actual_sets is not null)
    or exists(select from public.season_tournament_players where season_id=p_season)
    then raise exception 'Verkleinerung nur bei nicht besetzbarer Endrunde vor der Qualifikation möglich.'; end if;
  delete from public.matches where season_id=p_season and competition_stage<>'league';
  perform private.final_schedule(p_season,p_places);
  update public.seasons set qualification_places=p_places,tournament_mode=case p_places when 8 then 'top8_semifinals' when 4 then 'direct_final_four' else 'none' end where id=p_season;
  update private.admin_competitions set rules=jsonb_set(rules,'{places}',to_jsonb(p_places)) where id=d.id;
end;
$$;

-- Grant only the explicit API. Revoking on the private helpers also covers installations with schema usage.
revoke all on function private.padel_admin_overview(),private.get_public_season(text),private.get_prediction_leaderboard(text),
  private.lock_league(text,text),private.enrol(text,text),private.active_league(text),private.fill_league(text,bool),
  private.final_schedule(text,int),private.refresh_lineup(text),private.apply_helper(text,text),private.resolve_helper(),
  private.get_prediction_bonus_results(text),private.archive_league(text),private.freeze_league(),private.guard_league(),
  private.league_blockers(text),private.try_complete_season(text),private.finish_ratings(),private.check_lineup(),
  private.league_fixtures(text) from public,anon,authenticated;
revoke all on private.league_history_source from public,anon,authenticated;
revoke all on function public.league_worker_claim(),public.league_worker_finish(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.league_worker_claim(),public.league_worker_finish(uuid,jsonb) to service_role;
revoke all on function public.get_public_season(text),public.get_prediction_leaderboard(text) from public;
grant execute on function public.get_public_season(text),public.get_prediction_leaderboard(text) to anon,authenticated;
do $$
declare api text:='public.padel_admin_save(uuid,int,jsonb),public.padel_admin_overview(),public.league_registration(text,text,text,text),
  public.padel_admin_draw(text,jsonb,jsonb),public.padel_admin_release(text,bigint),public.league_helper(text,text,text,text,text,int,bigint),
  public.league_submit_result(text,text,text,smallint,timestamp,text,text,text),public.padel_admin_replace(text,text,text),
  public.padel_admin_complete(text),public.padel_admin_correct(text,text,text,bool,bool),public.my_leagues(),
  public.padel_admin_window(text,int,date),public.padel_admin_reduce(text,int)';
begin
  execute 'revoke all on function '||api||' from public,anon';
  execute 'grant execute on function '||api||' to authenticated';
end;
$$;
commit;
