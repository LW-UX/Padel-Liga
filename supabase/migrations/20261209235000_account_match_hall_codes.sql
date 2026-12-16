begin;

-- A scheduled match can be read from the account before its play day by the
-- lineup and admins. The shared poster audience keeps its existing window.
do $$
declare
  subject_definition text := pg_get_functiondef('public.get_court_access_code_subject(text,uuid)'::regprocedure);
  season_check constant text := 'season.tournament_mode <> ''knockout_redraw''';
  day_check constant text := '(match.match_at at time zone ''Europe/Berlin'')::date = (now() at time zone ''Europe/Berlin'')::date';
  poster_check constant text := season_check || chr(10) || '        and ' || day_check;
  account_check constant text := $account_check$match.match_at > now() and (
          profile.app_role = 'admin' or (
            profile.app_role = 'player' and exists (
              select 1 from public.match_players as member
              where member.match_id = match.id and member.player_id = profile.player_id
            )
          )
        )$account_check$;
begin
  if cardinality(string_to_array(subject_definition, poster_check)) <> 2 then
    raise exception 'Unexpected matchday hall code function definition';
  end if;
  execute replace(subject_definition, poster_check,
    '((' || season_check || ' and ' || day_check || ')' || chr(10)
      || '          or (' || account_check || '))');
end;
$$;

commit;
