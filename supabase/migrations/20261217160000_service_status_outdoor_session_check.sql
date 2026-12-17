begin;

-- Die feste Prüfung nimmt die nächste noch nicht beendete Buchung einer Partie
-- oder eines Trainings auf H1–H4 oder einem Außenplatz (Court 1–10). Außen-
-- plätze haben keinen Hallencode; dort prüft der Abruf nur die Playtomic-
-- Anmeldung. Geliefert werden nur Buchungs-ID, Beginn und Platzart.
create or replace function public.get_court_access_status_check_subject()
returns jsonb language sql stable security definer set search_path = '' as $$
  select case when coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' then null else (
    select jsonb_build_object('providerId', booking.provider_booking_id, 'startsAt', booking.starts_at,
      'hall', upper(trim(booking.court_name)) ~ '(^|[[:space:]])H[1-4]$')
    from private.court_bookings as booking
    where booking.cancelled_at is null and booking.ends_at > now()
      and booking.provider_booking_id is not null
      and (booking.match_id is not null or booking.training_session_id is not null)
      and (upper(trim(booking.court_name)) ~ '(^|[[:space:]])H[1-4]$'
        or upper(trim(booking.court_name)) ~ '(^|[[:space:]])COURT[[:space:]]+([1-9]|10)$')
    order by booking.starts_at, booking.id limit 1
  ) end;
$$;

revoke all on function public.get_court_access_status_check_subject() from public, anon, authenticated;
grant execute on function public.get_court_access_status_check_subject() to service_role;

commit;
