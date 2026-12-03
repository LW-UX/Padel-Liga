begin;

alter table private.email_notification_preferences
  add column hall_code_mail_enabled boolean not null default false;

create or replace function public.get_my_email_notification_preferences()
returns jsonb language sql stable security definer set search_path = ''
as $$
  select case when actor.id is null then null else jsonb_build_object(
    'resultEntry', private.email_notification_enabled(actor.id, 'result_entry'),
    'resultConfirmation', private.email_notification_enabled(actor.id, 'result_confirmation'),
    'predictionReminder', private.email_notification_enabled(actor.id, 'prediction_reminder'),
    'calendarInvitation', private.email_notification_enabled(actor.id, 'calendar_invitation'),
    'hallCodeMail', coalesce(preference.hall_code_mail_enabled, false)
  ) end
  from (select auth.uid() as id) as actor
  left join private.email_notification_preferences as preference on preference.user_id = actor.id;
$$;

create function public.update_my_hall_code_mail_preference(p_enabled boolean)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
begin
  if actor is null or not exists (
    select 1 from public.profiles where id = actor and player_id is not null and app_role in ('player', 'admin')
  ) then raise exception 'Kein Spielerkonto.' using errcode = '42501'; end if;

  insert into private.email_notification_preferences (user_id, hall_code_mail_enabled)
  values (actor, coalesce(p_enabled, false))
  on conflict (user_id) do update set
    hall_code_mail_enabled = excluded.hall_code_mail_enabled, updated_at = now();
  return public.get_my_email_notification_preferences();
end;
$$;
revoke all on function public.update_my_hall_code_mail_preference(boolean) from public, anon, authenticated;
grant execute on function public.update_my_hall_code_mail_preference(boolean) to authenticated;

-- The eligible audience for email is always the current lineup, including
-- when the site's poster happens to serve a wider audience.
create view private.hall_code_mail_candidates as
with bookings as (
  select booking.id as booking_id, booking.provider_booking_id as provider_id,
    booking.starts_at, booking.ends_at, booking.match_id, booking.training_session_id,
    substring(upper(trim(booking.court_name)) from '(?:^|[[:space:]])(H[1-4])$') as court_number,
    case when now() >= booking.starts_at - interval '8 minutes' then 1 else 0 end as phase
  from private.court_bookings as booking
  where booking.cancelled_at is null and booking.provider_booking_id is not null
    and booking.starts_at > now() and booking.starts_at <= now() + interval '1 hour'
    and booking.ends_at > booking.starts_at
), eligible as (
  select booking.*, match.id as subject, coalesce(nullif(match.display_label, ''), 'Partie') as label,
    match.season_id, season.tournament_mode <> 'knockout_redraw' as has_poster, member.player_id
  from bookings as booking
  join public.matches as match on match.id = booking.match_id and match.match_at = booking.starts_at
  join public.seasons as season on season.id = match.season_id
  join public.match_players as member on member.match_id = match.id
  where match.cancelled_at is null and match.actual_sets is null and match.result_details is null
    and not exists (select 1 from public.result_proposals where match_id = match.id and status = 'pending')
    and exists (
      select 1 from public.match_players as lineup where lineup.match_id = match.id
      having count(distinct lineup.player_id) = 4
         and count(*) filter (where lineup.team = 1) = 2
         and count(*) filter (where lineup.team = 2) = 2
    )
  union all
  select booking.*, 'training:' || training.id, 'Training',
    case when training.player_ids && array['ludi_gmail', 'ludi_gmx', 'ludi_ionos', 'test_net']::text[] then '2026-test' end,
    true, member.player_id
  from bookings as booking
  join public.training_sessions as training on training.id = booking.training_session_id
    and private.training_session_at(training.played_on, training.display_time) = booking.starts_at
  cross join lateral unnest(training.player_ids) as member(player_id)
  where training.status = 'scheduled' and not (training.guest_names ? member.player_id)
)
select distinct eligible.subject, eligible.label, eligible.season_id, eligible.has_poster,
  eligible.booking_id, eligible.provider_id, eligible.starts_at, eligible.ends_at,
  eligible.court_number, eligible.phase, profile.id as user_id, account.email::text as recipient_email
from eligible
join public.profiles as profile on profile.player_id = eligible.player_id and profile.app_role in ('player', 'admin')
join auth.users as account on account.id = profile.id and account.email_confirmed_at is not null
join private.email_notification_preferences as preference on preference.user_id = profile.id and preference.hall_code_mail_enabled
where eligible.court_number is not null and nullif(trim(account.email::text), '') is not null;
revoke all on private.hall_code_mail_candidates from public, anon, authenticated;

-- Keep only a keyed fingerprint of the last successful mail and the stable
-- delivery identifier for retries. Codes remain in the existing booking cache.
create table private.hall_code_mail_deliveries (
  id uuid primary key default gen_random_uuid(),
  subject text not null,
  starts_at timestamptz not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  sent_digest text,
  checked_booking_id bigint,
  checked_phase integer,
  pending_mail_id uuid,
  pending_digest text,
  pending_payload_digest text,
  pending_booking_id bigint,
  pending_phase integer,
  claim_token uuid,
  claim_until timestamptz,
  unique (subject, starts_at, user_id)
);
create index hall_code_mail_deliveries_start_idx on private.hall_code_mail_deliveries(starts_at);
revoke all on private.hall_code_mail_deliveries from public, anon, authenticated;

-- The website and mail worker share the same booking cache, leases and
-- health handling. Each resolves its own audience before entering the cache.
create function private.claim_court_access_code_for_subject(subject jsonb, p_claim_id uuid)
returns jsonb language plpgsql set search_path = '' as $$
declare
  cached private.court_access_codes%rowtype;
  expected_phase integer;
  refresh_at timestamptz;
begin
  if subject is null then return jsonb_build_object('state', 'none'); end if;
  -- Opportunistic cleanup never contacts Playtomic and needs no background job.
  delete from private.court_access_codes as cache using private.court_bookings as booking
    where cache.booking_id = booking.id and (greatest(booking.ends_at, booking.starts_at + interval '75 minutes') <= now() or booking.cancelled_at is not null);
  refresh_at := (subject ->> 'startsAt')::timestamptz - interval '8 minutes';
  expected_phase := case when now() >= refresh_at then 1 else 0 end;
  insert into private.court_access_codes(booking_id) values ((subject ->> 'bookingId')::bigint) on conflict do nothing;
  select * into cached from private.court_access_codes where booking_id = (subject ->> 'bookingId')::bigint for update;
  if cached.code is not null and cached.phase >= expected_phase then
    return jsonb_build_object('state', 'available', 'code', cached.code, 'endsAt', subject ->> 'endsAt',
      'refreshAt', case when expected_phase = 0 then refresh_at else (subject ->> 'endsAt')::timestamptz end);
  end if;
  if cached.retry_after > now() then
    return jsonb_build_object('state', 'unavailable', 'retryAt', cached.retry_after);
  end if;
  if cached.claim_until > now() then
    return jsonb_build_object('state', 'pending', 'retryAt', now() + interval '1 second');
  end if;
  update private.court_access_codes set claim_id = p_claim_id, claim_phase = expected_phase,
    claim_until = now() + interval '30 seconds', retry_after = null
    where booking_id = cached.booking_id;
  return jsonb_build_object('state', 'read', 'subject', subject);
end;
$$;

create function private.finish_court_access_code_for_subject(subject jsonb, p_claim_id uuid, p_booking_id bigint, p_code text)
returns jsonb language plpgsql set search_path = '' as $$
declare
  cached private.court_access_codes%rowtype;
  refresh_at timestamptz;
  expected_phase integer;
begin
  if subject is null or (subject ->> 'bookingId')::bigint <> p_booking_id then return jsonb_build_object('state', 'none'); end if;
  select * into cached from private.court_access_codes where booking_id = p_booking_id and claim_id = p_claim_id for update;
  if not found then return jsonb_build_object('state', 'pending', 'retryAt', now() + interval '1 second'); end if;
  if p_code is null or p_code !~ '^[0-9]{4}#$' then
    update private.court_access_codes set code = null, phase = -1, claim_id = null, claim_until = null,
      retry_after = now() + interval '1 minute' where booking_id = p_booking_id;
    return jsonb_build_object('state', 'unavailable', 'retryAt', now() + interval '1 minute');
  end if;
  update private.court_access_codes set code = p_code, phase = cached.claim_phase,
    claim_id = null, claim_until = null, retry_after = null where booking_id = p_booking_id;
  refresh_at := (subject ->> 'startsAt')::timestamptz - interval '8 minutes';
  expected_phase := case when now() >= refresh_at then 1 else 0 end;
  if cached.claim_phase < expected_phase then
    return jsonb_build_object('state', 'pending', 'retryAt', now() + interval '1 second');
  end if;
  return jsonb_build_object('state', 'available', 'code', p_code, 'endsAt', subject ->> 'endsAt',
    'refreshAt', case when expected_phase = 0 then refresh_at else (subject ->> 'endsAt')::timestamptz end);
end;
$$;

create function private.finish_court_access_code_with_health_for_subject(
  subject jsonb, p_claim_id uuid, p_booking_id bigint,
  p_code text, p_failure_reason text
) returns jsonb language plpgsql set search_path = '' as $$
declare
  cached private.court_access_codes%rowtype;
  health private.court_access_health%rowtype;
  result jsonb;
  started_at timestamptz;
  failure text;
begin
  if subject is null or (subject ->> 'bookingId')::bigint <> p_booking_id then
    return jsonb_build_object('state', 'none');
  end if;
  select * into cached from private.court_access_codes
    where booking_id = p_booking_id and claim_id = p_claim_id for update;
  if not found then return jsonb_build_object('state', 'none'); end if;
  started_at := cached.claim_until - interval '30 seconds';
  result := private.finish_court_access_code_for_subject(subject, p_claim_id, p_booking_id, p_code);
  if result ->> 'state' = 'none' then return result; end if;
  select * into health from private.court_access_health where singleton for update;
  -- Compare request start times: a slow earlier read cannot overwrite a newer
  -- failure or recovery from a different booking.
  if health.checked_at is not null and started_at < health.checked_at then return result; end if;
  if p_code ~ '^[0-9]{4}#$' then
    update private.court_access_health set active = false, reason = null, since = null,
      checked_at = started_at where singleton;
    update private.court_access_alert_deliveries set cancelled_at = now()
      where incident_id = health.incident_id and sent_at is null and cancelled_at is null;
  else
    failure := case when p_failure_reason in ('login_required', 'configuration', 'code_unavailable')
      then p_failure_reason else 'unavailable' end;
    if not health.active then
      health.incident_id := health.incident_id + 1;
      update private.court_access_health set incident_id = health.incident_id, active = true,
        reason = failure, since = now(), checked_at = started_at where singleton;
      insert into private.court_access_alert_deliveries(incident_id, user_id)
        select health.incident_id, profile.id from public.profiles as profile
        join auth.users as account on account.id = profile.id
        where profile.app_role = 'admin' and account.email_confirmed_at is not null
          and account.email is not null
        on conflict do nothing;
    else
      update private.court_access_health set reason = failure, checked_at = started_at where singleton;
    end if;
  end if;
  return result;
end;
$$;

revoke all on function private.claim_court_access_code_for_subject(jsonb, uuid),
  private.finish_court_access_code_for_subject(jsonb, uuid, bigint, text),
  private.finish_court_access_code_with_health_for_subject(jsonb, uuid, bigint, text, text)
  from public, anon, authenticated, service_role;

-- The HTTP reader retains its independent audience and display window.
create or replace function public.claim_court_access_code_read(p_match_id text, p_user_id uuid, p_claim_id uuid)
returns jsonb language sql security definer set search_path = '' as $$
  select case when coalesce((select auth.jwt() ->> 'role'), '') = 'service_role'
    then private.claim_court_access_code_for_subject(public.get_court_access_code_subject(p_match_id, p_user_id), p_claim_id)
    else jsonb_build_object('state', 'none') end;
$$;

create or replace function public.finish_court_access_code_read(
  p_match_id text, p_user_id uuid, p_claim_id uuid, p_booking_id bigint, p_code text
) returns jsonb language sql security definer set search_path = '' as $$
  select case when coalesce((select auth.jwt() ->> 'role'), '') = 'service_role'
    then private.finish_court_access_code_for_subject(
      public.get_court_access_code_subject(p_match_id, p_user_id), p_claim_id, p_booking_id, p_code)
    else jsonb_build_object('state', 'none') end;
$$;

create or replace function public.finish_court_access_code_read_with_health(
  p_match_id text, p_user_id uuid, p_claim_id uuid, p_booking_id bigint, p_code text, p_failure_reason text
) returns jsonb language sql security definer set search_path = '' as $$
  select case when coalesce((select auth.jwt() ->> 'role'), '') = 'service_role'
    then private.finish_court_access_code_with_health_for_subject(
      public.get_court_access_code_subject(p_match_id, p_user_id), p_claim_id, p_booking_id, p_code, p_failure_reason)
    else jsonb_build_object('state', 'none') end;
$$;

create function public.claim_hall_code_mail(p_token uuid, p_limit integer)
returns table(job_id uuid, starts_at timestamptz, booking_id text, phase integer,
  recipient_email text, label text, season_id text, has_poster boolean, is_correction boolean)
language plpgsql security definer set search_path = ''
as $$
begin
  if coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' or p_token is null then return; end if;
  delete from private.hall_code_mail_deliveries as job where job.starts_at <= now() - interval '1 hour';

  insert into private.hall_code_mail_deliveries (subject, starts_at, user_id)
    select candidate.subject, candidate.starts_at, candidate.user_id from private.hall_code_mail_candidates as candidate
    on conflict on constraint hall_code_mail_deliveries_subject_starts_at_user_id_key do nothing;
  return query
    with due as (
      select job.id, candidate.recipient_email, candidate.label, candidate.season_id, candidate.has_poster,
        candidate.booking_id, candidate.phase
      from private.hall_code_mail_deliveries as job
      join private.hall_code_mail_candidates as candidate using (subject, starts_at, user_id)
      where (job.claim_until is null or job.claim_until <= now())
        and (job.checked_booking_id, job.checked_phase) is distinct from (candidate.booking_id, candidate.phase)
      order by job.starts_at, job.id
      limit greatest(0, least(coalesce(p_limit, 16), 32))
      for update of job skip locked
    )
    update private.hall_code_mail_deliveries as job
    set claim_token = p_token, claim_until = now() + interval '2 minutes'
    from due where job.id = due.id
    returning job.id, job.starts_at, due.booking_id::text, due.phase, due.recipient_email, due.label,
      due.season_id, due.has_poster, job.sent_digest is not null;
end;
$$;

create function public.read_hall_code_for_mail(p_job_id uuid, p_token uuid, p_booking_id bigint,
  p_read_id uuid, p_finish boolean, p_code text, p_reason text, p_provider_id text)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  target jsonb;
  result jsonb;
begin
  if coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' then
    return jsonb_build_object('state', 'none');
  end if;
  select jsonb_build_object('bookingId', candidate.booking_id, 'providerId', candidate.provider_id,
    'startsAt', candidate.starts_at, 'endsAt', candidate.ends_at, 'courtNumber', candidate.court_number)
    into target
    from private.hall_code_mail_deliveries as job
    join private.hall_code_mail_candidates as candidate using (subject, starts_at, user_id)
    where job.id = p_job_id and job.claim_token = p_token and job.claim_until > now()
      and candidate.booking_id = p_booking_id
      and (not p_finish or candidate.provider_id::text = p_provider_id);
  if not found then return jsonb_build_object('state', 'none'); end if;
  if p_finish then
    result := private.finish_court_access_code_with_health_for_subject(
      target, p_read_id, p_booking_id, p_code, p_reason);
  else
    result := private.claim_court_access_code_for_subject(target, p_read_id);
  end if;
  return result || jsonb_build_object('courtNumber', target ->> 'courtNumber');
end;
$$;

create function public.prepare_hall_code_mail(p_job_id uuid, p_token uuid, p_booking_id bigint,
  p_phase integer, p_recipient_email text, p_digest text, p_payload_digest text)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  target private.hall_code_mail_deliveries%rowtype;
begin
  if coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role'
    or p_digest is null or p_payload_digest is null then return null; end if;
  select job.* into target from private.hall_code_mail_deliveries as job
    join private.hall_code_mail_candidates as candidate using (subject, starts_at, user_id)
    where job.id = p_job_id and job.claim_token = p_token and job.claim_until > now()
      and candidate.booking_id = p_booking_id and candidate.phase = p_phase
      and candidate.recipient_email = p_recipient_email
    for update of job;
  if not found then return null; end if;
  if target.sent_digest = p_digest then
    update private.hall_code_mail_deliveries set checked_booking_id = p_booking_id, checked_phase = p_phase,
      claim_token = null, claim_until = null, pending_mail_id = null, pending_digest = null,
      pending_payload_digest = null, pending_booking_id = null, pending_phase = null where id = target.id;
    return null;
  end if;
  update private.hall_code_mail_deliveries set
    pending_mail_id = case when pending_payload_digest = p_payload_digest then pending_mail_id else gen_random_uuid() end,
    pending_digest = p_digest, pending_payload_digest = p_payload_digest,
    pending_booking_id = p_booking_id, pending_phase = p_phase
    where id = target.id
    returning pending_mail_id into target.pending_mail_id;
  return target.pending_mail_id;
end;
$$;

create function public.complete_hall_code_mail(p_job_id uuid, p_token uuid, p_mail_id uuid, p_success boolean)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' then return; end if;
  if p_success then
    update private.hall_code_mail_deliveries set sent_digest = pending_digest,
      checked_booking_id = pending_booking_id, checked_phase = pending_phase,
      claim_token = null, claim_until = null, pending_mail_id = null, pending_digest = null,
      pending_payload_digest = null, pending_booking_id = null, pending_phase = null
      where id = p_job_id and claim_token = p_token and pending_mail_id = p_mail_id;
  else
    update private.hall_code_mail_deliveries set claim_token = null, claim_until = null
      where id = p_job_id and claim_token = p_token;
  end if;
end;
$$;

revoke all on function public.claim_hall_code_mail(uuid, integer),
  public.read_hall_code_for_mail(uuid, uuid, bigint, uuid, boolean, text, text, text),
  public.prepare_hall_code_mail(uuid, uuid, bigint, integer, text, text, text),
  public.complete_hall_code_mail(uuid, uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.claim_hall_code_mail(uuid, integer),
  public.read_hall_code_for_mail(uuid, uuid, bigint, uuid, boolean, text, text, text),
  public.prepare_hall_code_mail(uuid, uuid, bigint, integer, text, text, text),
  public.complete_hall_code_mail(uuid, uuid, uuid, boolean) to service_role;
notify pgrst, 'reload schema';

commit;
