begin;

-- Nachgetragene Spielverläufe dürfen den Match-Tiebreak ohne Punkteverlauf enthalten.
create or replace function public.admin_save_match_history(p_match_id text, p_sections jsonb, p_reason text, p_expected_version integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  m public.matches; parts text[]; parsed text[]; part jsonb; server jsonb;
  i integer; game integer; last_version integer; player_snapshot jsonb;
begin
  if not exists(select 1 from public.profiles p join auth.users u on u.id=p.id
      where p.id=(select auth.uid()) and p.app_role='admin' and u.email_confirmed_at is not null) then
    raise exception 'Nur bestätigte Admins dürfen Spielverläufe nachtragen.';
  end if;
  if char_length(trim(coalesce(p_reason,''))) not between 3 and 500 then raise exception 'Bitte einen Grund mit 3 bis 500 Zeichen angeben.'; end if;
  -- Serialize revisions and result changes on the same match row.
  select * into m from public.matches where id=p_match_id for update;
  if m.id is null or m.competition_stage is distinct from 'league' or m.match_type <> 'season'
    or m.cancelled_at is not null or m.winner is null or m.actual_sets is null then
    raise exception 'Nur bestätigte Ligapartien können einen nachgetragenen Verlauf erhalten.';
  end if;
  if public.get_public_match_detail(p_match_id) is null then raise exception 'Diese Partie ist nicht verfügbar.'; end if;
  perform private.validate_result_for_format(m.format, m.result_details, m.actual_sets, m.winner);
  select coalesce(max(version),0) into last_version from private.league_match_history where match_id=m.id;
  if p_expected_version is distinct from last_version then raise exception 'Der Verlauf wurde inzwischen geändert. Bitte die Partie neu öffnen.'; end if;
  parts := regexp_split_to_array(trim(m.result_details), '\s*[,–-]\s*');
  if jsonb_typeof(p_sections) is distinct from 'array' then raise exception 'Ungültiger Verlauf.'; end if;
  if jsonb_array_length(p_sections) <> cardinality(parts) then raise exception 'Der Verlauf muss alle Sätze enthalten.'; end if;
  for i in 1..cardinality(parts) loop
    parsed := regexp_match(parts[i], '^(\d+)\s*:\s*(\d+)(?:\s*\(\s*(\d+)\s*:\s*(\d+)\s*\))?$');
    if parsed is null then raise exception 'Das bestätigte Ergebnis kann nicht gelesen werden.'; end if;
    part := p_sections->(i-1);
    -- Der Punkteverlauf des Match-Tiebreaks ist optional; ein erfasster Verlauf muss vollständig passen.
    if not (i=3 and jsonb_typeof(part->'winners')='array' and jsonb_array_length(part->'winners')=0) then
      perform private.validate_history_sequence(part->'winners', parsed[1]::integer, parsed[2]::integer, case when i=3 then 10 end);
    end if;
    if jsonb_typeof(part->'servers') is distinct from 'array' or jsonb_typeof(part->'points') is distinct from 'array' then
      raise exception 'Ungültige Aufschläger oder Tiebreak-Punkte.';
    end if;
    if jsonb_array_length(part->'servers') <> jsonb_array_length(part->'winners') then raise exception 'Ungültige Aufschlägerzuordnung.'; end if;
    game := 0;
    for server in select value from jsonb_array_elements(part->'servers') loop
      game := game+1;
      if server <> 'null'::jsonb then
        if jsonb_typeof(server) <> 'string' or i=3 or (parsed[3] is not null and game=13)
          or not exists(select 1 from public.match_players mp where mp.match_id=m.id and mp.player_id=server#>>'{}') then
          raise exception 'Ungültiger Aufschläger.';
        end if;
      end if;
    end loop;
    if jsonb_array_length(part->'points') > 0 then
      if parsed[3] is null then raise exception 'Dieser Satz hat keinen Satz-Tiebreak.'; end if;
      perform private.validate_history_sequence(part->'points',parsed[3]::integer,parsed[4]::integer,7);
    end if;
  end loop;
  select jsonb_agg(jsonb_build_array(player_id,team,position) order by team,position) into player_snapshot
    from public.match_players where match_id=m.id;
  insert into private.league_match_history(match_id,version,sections,result_snapshot,players_snapshot,reason,created_by)
    values(m.id,last_version+1,p_sections,m.result_details,player_snapshot,trim(p_reason),(select auth.uid()));
  return jsonb_build_object('sections',p_sections,'version',last_version+1);
end;
$$;
revoke all on function public.admin_save_match_history(text,jsonb,text,integer) from public, anon;
grant execute on function public.admin_save_match_history(text,jsonb,text,integer) to authenticated;
notify pgrst, 'reload schema';
commit;
