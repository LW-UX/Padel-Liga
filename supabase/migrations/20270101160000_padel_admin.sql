begin;

-- A draft (including its roster) must never appear through public season reads.
create table private.admin_competitions (
  id uuid primary key,
  revision integer not null default 1,
  kind text not null check (kind in ('draft','template')),
  title text not null,
  starts_on date,
  rules jsonb not null,
  roster text[] not null default '{}',
  predecessor text references public.seasons(id),
  season_id text unique references public.seasons(id),
  locked_at timestamptz,
  updated_at timestamptz not null default now(),
  updated_by uuid not null,
  check (kind = 'draft' or (starts_on is null and roster = '{}' and predecessor is null and season_id is null)),
  check ((season_id is null) = (locked_at is null))
);

-- A player created in the assistant stays private until their first season is published.
create table private.admin_people (
  id text primary key,
  revision integer not null default 1,
  display_name text not null,
  initials text not null,
  company text not null,
  initial_elo integer check(initial_elo > 0),
  details jsonb not null,
  updated_by uuid not null
);
revoke all on private.admin_competitions, private.admin_people from public, anon, authenticated;
alter table private.admin_competitions enable row level security;
alter table private.admin_people enable row level security;

create function private.require_padel_admin() returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select from public.profiles where id=auth.uid() and app_role='admin') then
    raise exception 'Für PadelAdmin fehlen die Adminrechte.' using errcode='42501';
  end if;
end;
$$;
revoke all on function private.require_padel_admin() from public, anon, authenticated;

-- Only the public part of already published player profiles supplements data/players.js.
create function public.get_padel_player_updates() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(a.details || jsonb_build_object(
    'id',p.id,'name',p.display_name,'initials',p.initials,'firma',p.company
  )), '[]'::jsonb)
  from private.admin_people a join public.players p using(id);
$$;

create function private.padel_admin_elo(p_id text) returns integer
language sql stable set search_path = '' as $$
  select coalesce((
    select c.new_elo from public.match_elo_changes c
    join public.matches m on m.id=c.match_id
    join public.seasons s on s.id=m.season_id
    where c.player_id=p_id and s.counts_for_profile and m.counts_for_elo and m.match_at is not null
    order by m.match_at desc,m.id desc limit 1
  ),(select initial_elo from public.players where id=p_id),
    (select initial_elo from private.admin_people where id=p_id));
$$;
revoke all on function private.padel_admin_elo(text) from public, anon, authenticated;

create function public.padel_admin_overview() returns jsonb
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
        'source',d.predecessor,'locked',d.locked_at,'schedule',s.regular_schedule_locked,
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

create function public.padel_admin_player(p_id text,p_revision integer,p_data jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  target text := coalesce(p_id,'p_'||replace(gen_random_uuid()::text,'-',''));
  label text := btrim(p_data->>'name');
  short_name text := btrim(p_data->>'initials');
  org text := btrim(p_data->>'firma');
  racket text := btrim(p_data->>'racket');
  elo integer;
  prior integer;
  published boolean;
begin
  perform private.require_padel_admin();
  if not coalesce(length(label) between 1 and 60 and length(org) between 1 and 60
      and length(short_name) between 1 and 8 and length(racket) between 1 and 100
      and (label||org||short_name||racket) !~ '[<>"&[:cntrl:]]'
      and p_data->>'profileEmoji' in ('👨','👩') and p_data->>'handedness' in ('left','right')
      and p_data->>'racketShape' in ('round','teardrop','diamond'),false) then
    raise exception 'Bitte prüfe die Stammdaten und Sonderzeichen.';
  end if;
  select initial_elo into elo from public.players where id=target for update;
  published := found;
  select revision into prior from private.admin_people where id=target for update;
  if (p_id is not null and not published and prior is null) or coalesce(prior,0) is distinct from p_revision then
    raise exception 'Spielerprofil wurde geändert. Bitte neu laden.';
  end if;
  if published then
    update public.players set display_name=label, initials=short_name, company=org where id=target;
  else
    elo := (p_data->>'elo')::integer;
    if elo is null or elo<=0 then raise exception 'Bitte eine positive Start-Elo angeben.'; end if;
  end if;
  insert into private.admin_people(id,display_name,initials,company,initial_elo,details,updated_by)
    values (target,label,short_name,org,elo,jsonb_build_object('profileEmoji',p_data->>'profileEmoji',
       'handedness',p_data->>'handedness','racket',racket,'racketShape',p_data->>'racketShape'),auth.uid())
  on conflict (id) do update set display_name=excluded.display_name,initials=excluded.initials,
    company=excluded.company,initial_elo=excluded.initial_elo,details=excluded.details,
    revision=private.admin_people.revision+1,updated_by=auth.uid()
    where private.admin_people.revision=p_revision;
  if not found then raise exception 'Spielerprofil wurde geändert. Bitte neu laden.'; end if;
  return target;
end;
$$;

create function public.padel_admin_save(p_id uuid,p_revision integer,p_data jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  doc private.admin_competitions;
  r jsonb := p_data->'rules';
  next_revision integer;
begin
  perform private.require_padel_admin();
  doc.id := p_id;
  doc.title := btrim(p_data->>'title');
  doc.kind := p_data->>'kind';
  if not coalesce(length(doc.title) between 1 and 60 and doc.title !~ '[<>"&[:cntrl:]]'
      and jsonb_typeof(r)='object' and r->>'format' in ('league','cup','groups','divisions','americano','mexicano')
      and r->>'partners' in ('rotating','fixed') and r->>'theme' in ('summer','winter','neutral','cup')
      and jsonb_typeof(r->'tips')='boolean' and r->>'scoring' in ('liga','classic','sets','fip')
      and r->>'sets' in ('best3','tiebreak','two','one','short','short2')
      and (r->>'scoring'<>'fip' or r->>'sets'='best3')
      and r->>'places' in ('0','2','4','8','16','32','64','128')
      and (r->>'places'<>'2' or r->>'partners'='fixed')
      and (r->>'places'<>'128' or (r->>'partners'='rotating' and r->>'format'='cup'))
      and (r->>'games')::integer>0 and (r->>'weight')::integer>=0
      and (r->>'format' not in ('league','cup') or r->>'weight'='100')
      and r->>'finish' in ('automatic','manual'),false) then
    raise exception 'Bitte überprüfe den Namen und das Regelwerk.';
  end if;
  -- Use an explicit allowlist even for templates saved from a populated draft.
  select jsonb_object_agg(key,value) into doc.rules from jsonb_each(r)
    where key in ('format','partners','theme','tips','scoring','sets','places','games','weight','finish');
  doc.roster := '{}';
  if doc.kind='draft' then
    doc.starts_on := nullif(p_data->>'starts_on','')::date;
    doc.predecessor := nullif(p_data->>'predecessor','');
    doc.roster := array(select jsonb_array_elements_text(p_data->'roster'));
    if cardinality(doc.roster)<>(select count(distinct pid) from unnest(doc.roster) pid)
      or exists(select from unnest(doc.roster) pid where not exists(select from public.players where id=pid)
                   and not exists(select from private.admin_people where id=pid)) then
      raise exception 'Ungültige oder doppelte Spielerauswahl.';
    end if;
  end if;
  if p_revision=0 then
    insert into private.admin_competitions(id,kind,title,starts_on,rules,roster,predecessor,updated_by)
      values(doc.id,doc.kind,doc.title,doc.starts_on,doc.rules,doc.roster,doc.predecessor,auth.uid())
      on conflict do nothing returning revision into next_revision;
  else
    update private.admin_competitions set title=doc.title,starts_on=doc.starts_on,rules=doc.rules,
      roster=doc.roster,predecessor=doc.predecessor,revision=revision+1,updated_by=auth.uid(),updated_at=now()
      where id=doc.id and revision=p_revision and kind=doc.kind and season_id is null
      returning revision into next_revision;
  end if;
  if next_revision is null then raise exception 'Zwischenzeitlich geändert oder veröffentlicht. Bitte neu laden.'; end if;
  return next_revision;
end;
$$;

create function public.padel_admin_discard(p_id uuid,p_revision integer)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_padel_admin();
  delete from private.admin_competitions where id=p_id and revision=p_revision and season_id is null;
  if not found then raise exception 'Eintrag wurde geändert. Bitte neu laden.'; end if;
end;
$$;

-- 1.1 uses the existing league model. Release confirms the selected roster in one
-- transaction. No fixture, notification, invitation or change of default season.
create function public.padel_admin_publish(p_id uuid,p_revision integer,p_confirmed boolean)
returns text language plpgsql security definer set search_path = '' as $$
declare
  doc private.admin_competitions;
  sid text;
  places integer;
  pid text;
  rating integer;
begin
  perform private.require_padel_admin();
  select * into doc from private.admin_competitions where id=p_id and kind='draft' for update;
  if not found or doc.revision is distinct from p_revision or p_confirmed is not true then
    raise exception 'Bitte den aktuellen Entwurf prüfen und alle Zusagen bestätigen.';
  end if;
  if doc.season_id is not null then return doc.season_id; end if;
  places := (doc.rules->>'places')::integer;
  if doc.rules->>'format'<>'league' or doc.rules->>'partners'<>'rotating'
    or doc.rules->>'theme'='cup' or doc.rules->>'sets'<>'tiebreak'
    or doc.rules->>'scoring'<>'liga' or doc.rules->>'finish'<>'automatic'
    or places not in (0,4,8) then
    raise exception 'Diese Variante ist derzeit nur als Entwurf verfügbar.';
  end if;
  if doc.starts_on is null or cardinality(doc.roster)<greatest(4,places) then
    raise exception 'Startdatum oder ausreichende Teilnehmerzahl fehlt.';
  end if;
  sid := to_char(doc.starts_on,'YYYY')||'-'||case doc.rules->>'theme'
    when 'summer' then 'sommer' when 'winter' then 'winter' else 'liga' end;
  if exists(select from public.seasons where id in (sid,split_part(sid,'-',2)||'-'||split_part(sid,'-',1))
       or (sid='2026-sommer' and id='2026')) then
    sid := sid||'-'||left(doc.id::text,8);
  end if;
  insert into public.seasons(id,label,title,starts_on,visual_theme,tournament_mode,qualification_places,
      predictions_enabled,is_active,results_entry_enabled,regular_schedule_locked)
    values(sid,doc.title,doc.title,doc.starts_on,doc.rules->>'theme',
      case places when 4 then 'direct_final_four' when 8 then 'top8_semifinals' else 'none' end,
      places,(doc.rules->>'tips')::boolean,false,false,false);
  insert into public.leagues(season_id,id,label,is_default) values(sid,'main',doc.title,true);
  for pid in select unnest(doc.roster) order by 1 loop
    perform from private.admin_people where id=pid for update;
    insert into public.players(id,display_name,initials,company,initial_elo)
      select id,display_name,initials,company,initial_elo from private.admin_people where id=pid
      on conflict do nothing;
    rating := private.padel_admin_elo(pid);
    if rating is null then raise exception 'Elo für % fehlt. Bitte zuerst einstufen.',pid; end if;
    insert into public.season_players(season_id,league_id,player_id,start_elo) values(sid,'main',pid,rating);
  end loop;
  update private.admin_competitions set season_id=sid,locked_at=now(),updated_at=now(),updated_by=auth.uid() where id=doc.id;
  return sid;
end;
$$;

revoke all on function public.get_padel_player_updates(), public.padel_admin_overview(),
  public.padel_admin_player(text,integer,jsonb), public.padel_admin_save(uuid,integer,jsonb),
  public.padel_admin_discard(uuid,integer), public.padel_admin_publish(uuid,integer,boolean) from public,anon,authenticated;
grant execute on function public.get_padel_player_updates() to anon,authenticated;
grant execute on function public.padel_admin_overview(), public.padel_admin_player(text,integer,jsonb),
  public.padel_admin_save(uuid,integer,jsonb), public.padel_admin_discard(uuid,integer),
  public.padel_admin_publish(uuid,integer,boolean) to authenticated;
commit;
