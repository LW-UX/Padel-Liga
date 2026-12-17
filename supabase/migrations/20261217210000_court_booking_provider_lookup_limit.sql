begin;

-- At most four lookups per booking: three in the first 90 minutes (every 30
-- minutes) and a last one within the 24 hours before the start.
alter table private.court_bookings add column provider_lookup_attempts integer not null default 0;

create or replace function public.claim_court_bookings_for_provider_lookup(p_limit integer)
returns table (booking_id bigint, court_name text, starts_at timestamptz, ends_at timestamptz)
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' then
    raise exception 'Nicht erlaubt.';
  end if;
  return query
    with due as (
      select booking.id from private.court_bookings as booking
      where booking.provider_booking_id is null and booking.cancelled_at is null
        and (booking.match_id is not null or booking.training_session_id is not null)
        and booking.ends_at > now() and booking.starts_at < now() + interval '7 days'
        and upper(trim(booking.court_name)) ~ '(^|[[:space:]])H[1-4]$'
        and (booking.provider_lookup_at is null or booking.provider_lookup_at < now() - interval '30 minutes')
        and (booking.provider_lookup_attempts < 3
          or booking.provider_lookup_attempts = 3 and booking.starts_at <= now() + interval '24 hours')
      order by booking.starts_at, booking.id
      limit least(greatest(coalesce(p_limit, 10), 1), 20)
      for update skip locked
    )
    update private.court_bookings as booking
    set provider_lookup_at = now(), provider_lookup_attempts = booking.provider_lookup_attempts + 1
    from due where booking.id = due.id
    returning booking.id, booking.court_name, booking.starts_at, booking.ends_at;
end;
$$;

revoke all on function public.claim_court_bookings_for_provider_lookup(integer) from public, anon, authenticated;
grant execute on function public.claim_court_bookings_for_provider_lookup(integer) to service_role;

notify pgrst, 'reload schema';
commit;
