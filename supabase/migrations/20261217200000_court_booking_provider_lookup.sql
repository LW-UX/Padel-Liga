begin;

-- Linked hall bookings without a Playtomic booking ID (e.g. from a match
-- invitation) are looked up in the league account's activity overview by the
-- notification run. Only an exact, unique match of court and time is stored.
alter table private.court_bookings add column provider_lookup_at timestamptz;

create function public.claim_court_bookings_for_provider_lookup(p_limit integer)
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
      order by booking.starts_at, booking.id
      limit least(greatest(coalesce(p_limit, 10), 1), 20)
      for update skip locked
    )
    update private.court_bookings as booking set provider_lookup_at = now()
    from due where booking.id = due.id
    returning booking.id, booking.court_name, booking.starts_at, booking.ends_at;
end;
$$;

-- Stores the ID only if the booking is unchanged, still has no ID, is active
-- and no other booking uses this ID. Same locks as the mail import.
create function public.store_court_booking_provider_id(
  p_booking_id bigint, p_provider_id text, p_court_name text, p_starts_at timestamptz, p_ends_at timestamptz
)
returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  provider_id text := lower(trim(p_provider_id));
begin
  if coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' then
    raise exception 'Nicht erlaubt.';
  end if;
  if provider_id !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then return false; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    lower(trim(p_court_name)) || '|' || p_starts_at::text || '|' || p_ends_at::text, 0));
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(provider_id, 1));
  if exists (select 1 from private.court_bookings where provider_booking_id = provider_id) then return false; end if;
  update private.court_bookings as booking
  set provider_booking_id = provider_id, updated_at = now()
  where booking.id = p_booking_id and booking.provider_booking_id is null and booking.cancelled_at is null
    and booking.court_name = p_court_name and booking.starts_at = p_starts_at and booking.ends_at = p_ends_at;
  return found;
end;
$$;

revoke all on function public.claim_court_bookings_for_provider_lookup(integer) from public, anon, authenticated;
revoke all on function public.store_court_booking_provider_id(bigint, text, text, timestamptz, timestamptz)
  from public, anon, authenticated;
grant execute on function public.claim_court_bookings_for_provider_lookup(integer) to service_role;
grant execute on function public.store_court_booking_provider_id(bigint, text, text, timestamptz, timestamptz)
  to service_role;

-- Booking mails that were not imported automatically. Admins receive one
-- notice per mail, at most ten per day. Only the Resend ID and a fixed reason
-- are stored.
create table private.booking_mail_reviews (
  email_id uuid primary key,
  reason text not null check (reason ~ '^[a-z_]{1,40}$'),
  created_at timestamptz not null default now()
);
revoke all on private.booking_mail_reviews from public, anon, authenticated;

create function public.record_booking_mail_review(p_email_id uuid, p_reason text)
returns table (recipient_email text)
language plpgsql security definer set search_path = '' as $$
declare
  recent integer;
begin
  if coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' then
    raise exception 'Nicht erlaubt.';
  end if;
  delete from private.booking_mail_reviews where created_at < now() - interval '100 days';
  perform pg_catalog.pg_advisory_xact_lock(20261217, 2000);
  select count(*) into recent from private.booking_mail_reviews where created_at > now() - interval '1 day';
  insert into private.booking_mail_reviews (email_id, reason) values (p_email_id, p_reason)
  on conflict (email_id) do nothing;
  if not found or recent >= 10 then return; end if;
  return query
    select account.email::text from public.profiles as profile
    join auth.users as account on account.id = profile.id
    where profile.app_role = 'admin' and account.email_confirmed_at is not null and account.email is not null;
end;
$$;

revoke all on function public.record_booking_mail_review(uuid, text) from public, anon, authenticated;
grant execute on function public.record_booking_mail_review(uuid, text) to service_role;

notify pgrst, 'reload schema';
commit;
