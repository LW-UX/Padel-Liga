begin;

-- Die Plakatfrist gilt für Partien und Trainings. Mailzweig und Rollenprüfung
-- der bestehenden Funktionen bleiben beim Aktualisieren erhalten.
do $$
declare
  subject_definition text := pg_get_functiondef('public.get_court_access_code_subject(text,uuid)'::regprocedure);
  claim_definition text := pg_get_functiondef('public.claim_court_access_code_read(text,uuid,uuid)'::regprocedure);
  match_limit constant text := 'match.match_at + interval ''75 minutes''';
  booking_limit constant text := 'booking.starts_at + interval ''75 minutes''';
  cache_limit constant text := 'greatest(booking.ends_at, ' || booking_limit || ') <= now()';
begin
  subject_definition := replace(subject_definition, 'match.match_at + interval ''45 minutes''', match_limit);
  subject_definition := replace(subject_definition, 'least(booking.ends_at, ' || match_limit || ')', match_limit);
  subject_definition := replace(subject_definition, '''endsAt'', booking.ends_at', '''endsAt'', ' || booking_limit);
  subject_definition := replace(subject_definition, 'and now() < ' || match_limit || chr(10) || '        ', '');
  subject_definition := replace(subject_definition, 'booking.ends_at > now()', 'now() < ' || booking_limit);

  claim_definition := replace(claim_definition, '(booking.ends_at <= now() or', '(' || cache_limit || ' or');

  if strpos(subject_definition, '''endsAt'', ' || match_limit) = 0
    or strpos(subject_definition, '''endsAt'', ' || booking_limit) = 0
    or cardinality(string_to_array(subject_definition, 'now() < ' || booking_limit)) <> 3
    or strpos(claim_definition, cache_limit) = 0 then
    raise exception 'Unexpected matchday hall code function definition';
  end if;

  execute subject_definition;
  execute claim_definition;
end;
$$;

commit;
