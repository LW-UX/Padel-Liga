begin;

-- Keep the existing court name used by booking identity and hall-code readers.
create function private.lucky_star_court_name(p_name text) returns text
language sql immutable strict
set search_path = ''
as $$
  select regexp_replace(trim(p_name),
    '((?:^|[[:space:]])H[1-4])[[:space:]]*[-–—][[:space:]]*aktuell[[:space:]]+ungeheizt[[:space:]]*$',
    '\1', 'i');
$$;
revoke all on function private.lucky_star_court_name(text) from public, anon, authenticated;

-- Normalize before deriving the slot lock or comparing an existing booking.
do $$
declare
  definition text := pg_get_functiondef(
    'public.record_court_booking(text,text,text,text,timestamptz,timestamptz,boolean,timestamptz,integer)'::regprocedure);
  entry_point constant text := 'begin' || chr(10) || '  if coalesce((select auth.jwt()';
begin
  if strpos(definition, entry_point) = 0 then
    raise exception 'Unexpected court booking function definition';
  end if;
  execute replace(definition, entry_point,
    'begin' || chr(10) || '  p_court_name := private.lucky_star_court_name(p_court_name);' || chr(10)
    || '  if coalesce((select auth.jwt()');
end;
$$;

-- Existing relations and provider IDs are retained. The active-slot constraint
-- aborts the transaction if two previously distinct labels collide.
update private.court_bookings
set court_name = private.lucky_star_court_name(court_name)
where court_name is distinct from private.lucky_star_court_name(court_name);

commit;
