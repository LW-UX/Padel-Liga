begin;

-- Öffentliche Statusseite: Störungszeiträume je Dienst, beobachtete Tage und
-- feste Prüfläufe. Gespeichert werden ausschließlich feste Kategorien und
-- Zeitpunkte, nie Codes, Cookies, Kalenderdaten, Adressen oder Anbieterantworten.
-- Setzt 20261215101000_court_outlook_alerts.sql voraus.

create table private.service_status_incidents (
  id bigint generated always as identity primary key,
  service text not null check (service in ('website', 'court_availability', 'court_access', 'outlook', 'mail')),
  category text not null,
  started_at timestamptz not null,
  ended_at timestamptz,
  check (ended_at is null or ended_at >= started_at)
);
create unique index service_status_incidents_open on private.service_status_incidents (service) where ended_at is null;
create index service_status_incidents_started on private.service_status_incidents (started_at);

create table private.service_status_observed_days (
  service text not null check (service in ('website', 'court_availability', 'court_access', 'outlook', 'mail')),
  day date not null,
  primary key (service, day)
);

create table private.service_status_runs (run_at timestamptz primary key);

revoke all on private.service_status_incidents, private.service_status_observed_days,
  private.service_status_runs from public, anon, authenticated;

create function private.mark_service_observed(p_service text, p_at timestamptz)
returns void language sql security definer set search_path = '' as $$
  insert into private.service_status_observed_days (service, day)
    values (p_service, (coalesce(p_at, now()) at time zone 'Europe/Berlin')::date)
  on conflict do nothing;
$$;

-- Öffnet oder schließt den Störungszeitraum eines Dienstes. Ein späterer
-- Fehler aktualisiert nur die Kategorie der offenen Störung.
create function private.note_service_status(p_service text, p_failing boolean, p_category text, p_at timestamptz)
returns void language plpgsql security definer set search_path = '' as $$
declare at_time timestamptz := coalesce(p_at, now());
begin
  perform private.mark_service_observed(p_service, at_time);
  if p_failing then
    insert into private.service_status_incidents (service, category, started_at)
      values (p_service, coalesce(p_category, 'unavailable'), at_time)
    on conflict (service) where ended_at is null do update set category = excluded.category;
  else
    update private.service_status_incidents set ended_at = greatest(started_at, at_time)
      where service = p_service and ended_at is null;
  end if;
end;
$$;

create function private.close_service_status(p_service text, p_at timestamptz)
returns void language sql security definer set search_path = '' as $$
  update private.service_status_incidents set ended_at = greatest(started_at, coalesce(p_at, now()))
    where service = p_service and ended_at is null;
$$;

-- Hallencode: Die produktive Abruf- und Warnlogik bleibt unverändert; der
-- Trigger schreibt nur ihren Zustand in den Verlauf.
create function private.court_access_health_status_history()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.checked_at is not distinct from old.checked_at and new.active = old.active
    and new.reason is not distinct from old.reason then return new; end if;
  perform private.note_service_status('court_access', new.active, new.reason,
    case when new.active and not old.active then coalesce(new.since, now()) else coalesce(new.checked_at, now()) end);
  return new;
end;
$$;
create trigger court_access_health_status_history after update on private.court_access_health
  for each row execute function private.court_access_health_status_history();

-- Feste Hallencode-Prüfung ohne Code-Cache und ohne Kontobezug. Gleiche
-- Zustandsregeln wie finish_court_access_code_read_with_health.
create function public.record_court_access_check(p_started_at timestamptz, p_failure_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  health private.court_access_health%rowtype;
  failure text;
begin
  if coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' or p_started_at is null then return; end if;
  select * into health from private.court_access_health where singleton for update;
  if health.checked_at is not null and p_started_at < health.checked_at then return; end if;
  if p_failure_reason is null then
    update private.court_access_health set active = false, reason = null, since = null,
      checked_at = p_started_at where singleton;
    update private.court_access_alert_deliveries set cancelled_at = now()
      where incident_id = health.incident_id and sent_at is null and cancelled_at is null;
    return;
  end if;
  failure := case when p_failure_reason in ('login_required', 'configuration', 'code_unavailable')
    then p_failure_reason else 'unavailable' end;
  if not health.active then
    health.incident_id := health.incident_id + 1;
    update private.court_access_health set incident_id = health.incident_id, active = true,
      reason = failure, since = now(), checked_at = p_started_at where singleton;
    insert into private.court_access_alert_deliveries (incident_id, user_id)
      select health.incident_id, profile.id from public.profiles as profile
      join auth.users as account on account.id = profile.id
      where profile.app_role = 'admin' and account.email_confirmed_at is not null and account.email is not null
      on conflict do nothing;
  else
    update private.court_access_health set reason = failure, checked_at = p_started_at where singleton;
  end if;
end;
$$;

-- Nächste noch nicht beendete Hallenbuchung einer Partie oder eines Trainings.
-- Liefert nur die Playtomic-Buchungs-ID und den Beginn, keine Partie oder Person.
create function public.get_court_access_status_check_subject()
returns jsonb language sql stable security definer set search_path = '' as $$
  select case when coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' then null else (
    select jsonb_build_object('providerId', booking.provider_booking_id, 'startsAt', booking.starts_at)
    from private.court_bookings as booking
    where booking.cancelled_at is null and booking.ends_at > now()
      and booking.provider_booking_id is not null
      and (booking.match_id is not null or booking.training_session_id is not null)
      and upper(trim(booking.court_name)) ~ '(^|[[:space:]])H[1-4]$'
    order by booking.starts_at, booking.id limit 1
  ) end;
$$;

-- Outlook folgt derselben Störungsregel wie die Admin-Warnung: Eine offene
-- partiebezogene Kalenderstörung bleibt bestehen, bis diese Partie wieder klappt.
create function private.sync_outlook_status(p_at timestamptz)
returns void language plpgsql security definer set search_path = '' as $$
declare
  current_status text;
  reason text;
begin
  select status into current_status from private.court_outlook_health where id;
  if current_status is null or current_status = 'not_configured' then
    perform private.close_service_status('outlook', now());
    return;
  end if;
  reason := private.court_outlook_alert_reason();
  perform private.note_service_status('outlook', reason is not null, reason, p_at);
end;
$$;

-- Outlook: Die feste Prüfung kennt keine Partie. Ohne Partie-ID wird nur der
-- gemeinsame Verbindungsstatus gesetzt; Partiestörungen bleiben unberührt.
create or replace function public.record_court_outlook_health(p_match_id text, p_started_at timestamptz, p_status text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  old_reason text;
  new_incident bigint;
begin
  if coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' or p_started_at is null then return; end if;
  insert into private.court_outlook_health (id, status, checked_at)
    values (true, 'not_configured', '-infinity') on conflict do nothing;
  perform 1 from private.court_outlook_health where id for update;
  old_reason := private.court_outlook_alert_reason();

  update private.court_outlook_health set status = p_status, checked_at = p_started_at
    where id and checked_at <= p_started_at;
  if p_match_id is not null and p_status in ('ready', 'calendar_unavailable') then
    insert into private.court_outlook_match_health as match_health (match_id, unavailable, checked_at)
      values (p_match_id, p_status = 'calendar_unavailable', p_started_at)
    on conflict (match_id) do update
      set unavailable = excluded.unavailable, checked_at = excluded.checked_at
      where match_health.checked_at <= excluded.checked_at;
  end if;

  if old_reason is null and private.court_outlook_alert_reason() is not null then
    update private.court_outlook_health set incident_id = incident_id + 1 where id
      returning incident_id into new_incident;
    insert into private.court_outlook_alert_deliveries (incident_id, user_id)
      select new_incident, profile.id from public.profiles as profile
      join auth.users as account on account.id = profile.id
      where profile.app_role = 'admin' and account.email_confirmed_at is not null and account.email is not null;
  end if;
  perform private.sync_outlook_status(p_started_at);
end;
$$;

-- Freie Platzabfrage: Eine Störung gilt erst als bestätigt, wenn zwei
-- Fehlprüfungen mindestens 5 Minuten auseinander liegen (innerhalb einer
-- Stunde) oder eine feste Prüfung fehlschlägt.
create table private.court_availability_health (
  singleton boolean primary key default true check (singleton),
  incident_id bigint not null default 0,
  active boolean not null default false,
  reason text,
  since timestamptz,
  first_failure_at timestamptz,
  checked_at timestamptz
);
insert into private.court_availability_health (singleton) values (true);

create table private.court_availability_alert_deliveries (
  incident_id bigint not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  cancelled_at timestamptz,
  attempts integer not null default 0,
  retry_at timestamptz not null default now(),
  claim_token uuid,
  claim_until timestamptz,
  primary key (incident_id, user_id)
);
revoke all on private.court_availability_health, private.court_availability_alert_deliveries
  from public, anon, authenticated;

create function public.record_court_availability_health(
  p_started_at timestamptz, p_failure_reason text, p_scheduled boolean default false
) returns void language plpgsql security definer set search_path = '' as $$
declare
  health private.court_availability_health%rowtype;
  failure text;
begin
  if coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' or p_started_at is null then return; end if;
  select * into health from private.court_availability_health where singleton for update;
  if health.checked_at is not null and p_started_at < health.checked_at then return; end if;

  if p_failure_reason is null then
    update private.court_availability_health set active = false, reason = null, since = null,
      first_failure_at = null, checked_at = p_started_at where singleton;
    update private.court_availability_alert_deliveries set cancelled_at = now()
      where incident_id = health.incident_id and sent_at is null and cancelled_at is null;
    perform private.note_service_status('court_availability', false, null, p_started_at);
    return;
  end if;

  failure := case when p_failure_reason in ('playtomic_timeout', 'playtomic_unavailable', 'playtomic_access_denied',
    'playtomic_login_required', 'playtomic_rate_limited', 'playtomic_invalid_response')
    then p_failure_reason else 'availability_unavailable' end;
  perform private.mark_service_observed('court_availability', p_started_at);

  if health.active then
    update private.court_availability_health set reason = failure, checked_at = p_started_at where singleton;
    perform private.note_service_status('court_availability', true, failure, p_started_at);
  elsif coalesce(p_scheduled, false) or (health.first_failure_at is not null
      and p_started_at >= health.first_failure_at + interval '5 minutes'
      and p_started_at <= health.first_failure_at + interval '1 hour') then
    health.incident_id := health.incident_id + 1;
    update private.court_availability_health set incident_id = health.incident_id, active = true,
      reason = failure, since = coalesce(health.first_failure_at, p_started_at), first_failure_at = null,
      checked_at = p_started_at where singleton;
    insert into private.court_availability_alert_deliveries (incident_id, user_id)
      select health.incident_id, profile.id from public.profiles as profile
      join auth.users as account on account.id = profile.id
      where profile.app_role = 'admin' and account.email_confirmed_at is not null and account.email is not null
      on conflict do nothing;
    perform private.note_service_status('court_availability', true, failure,
      coalesce(health.first_failure_at, p_started_at));
  elsif health.first_failure_at is null or p_started_at > health.first_failure_at + interval '1 hour' then
    update private.court_availability_health set first_failure_at = p_started_at, checked_at = p_started_at
      where singleton;
  else
    update private.court_availability_health set checked_at = p_started_at where singleton;
  end if;
end;
$$;

create function public.claim_court_availability_alerts(p_claim_token uuid, p_limit integer default 25)
returns table(incident_id bigint, user_id uuid, recipient_email text, reason text, idempotency_key text)
language plpgsql security definer set search_path = '' as $$
declare health private.court_availability_health%rowtype;
begin
  if coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' or p_claim_token is null then return; end if;
  select * into health from private.court_availability_health where singleton for update;
  delete from private.court_availability_alert_deliveries where created_at < now() - interval '30 days';
  if not health.active then return; end if;
  return query
    with due as (
      select delivery.incident_id, delivery.user_id from private.court_availability_alert_deliveries as delivery
      join public.profiles as profile on profile.id = delivery.user_id and profile.app_role = 'admin'
      join auth.users as account on account.id = profile.id and account.email_confirmed_at is not null
      where delivery.incident_id = health.incident_id and delivery.sent_at is null
        and delivery.cancelled_at is null and delivery.retry_at <= now()
        and delivery.attempts < 5 and delivery.created_at > now() - interval '23 hours'
        and (delivery.claim_until is null or delivery.claim_until <= now())
      order by delivery.user_id limit greatest(0, least(coalesce(p_limit, 25), 25))
      for update of delivery skip locked
    ), claimed as (
      update private.court_availability_alert_deliveries as delivery set claim_token = p_claim_token,
        claim_until = now() + interval '5 minutes', attempts = attempts + 1
      from due where delivery.incident_id = due.incident_id and delivery.user_id = due.user_id
      returning delivery.incident_id, delivery.user_id
    )
    select claimed.incident_id, claimed.user_id, account.email::text, health.reason,
      'court-availability-' || claimed.incident_id || '-' || claimed.user_id
    from claimed join auth.users as account on account.id = claimed.user_id;
end;
$$;

create function public.court_availability_alert_is_current(p_incident_id bigint, p_user_id uuid, p_claim_token uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select auth.jwt() ->> 'role'), '') = 'service_role' and exists (
    select 1 from private.court_availability_health as health
    join private.court_availability_alert_deliveries as delivery on delivery.incident_id = health.incident_id
    join public.profiles as profile on profile.id = delivery.user_id and profile.app_role = 'admin'
    join auth.users as account on account.id = profile.id and account.email_confirmed_at is not null
    where health.singleton and health.active and delivery.incident_id = p_incident_id
      and delivery.user_id = p_user_id and delivery.claim_token = p_claim_token
      and delivery.claim_until > now() and delivery.cancelled_at is null and delivery.sent_at is null
  );
$$;

create function public.complete_court_availability_alert(
  p_incident_id bigint, p_user_id uuid, p_claim_token uuid, p_success boolean
) returns void language sql security definer set search_path = '' as $$
  update private.court_availability_alert_deliveries set sent_at = case when p_success then now() else null end,
    claim_token = null, claim_until = null, retry_at = now() + interval '5 minutes'
  where incident_id = p_incident_id and user_id = p_user_id and claim_token = p_claim_token
    and coalesce((select auth.jwt() ->> 'role'), '') = 'service_role';
$$;

-- E-Mail: Versandlauf und Buchungseingang teilen sich eine Statuszeile. Jeder
-- Versandlauf überschreibt nur den Zeitstempel, ohne Verlauf je Lauf.
create table private.mail_status (
  singleton boolean primary key default true check (singleton),
  last_dispatch_at timestamptz,
  send_failing boolean not null default false,
  send_checked_at timestamptz,
  receive_failing boolean not null default false,
  receive_checked_at timestamptz,
  alert_incident_id bigint not null default 0,
  alert_active boolean not null default false
);
insert into private.mail_status (singleton) values (true);

-- Warnmails, die die feste Prüfung direkt über Resend verschickt, weil der
-- normale Versandlauf (Mail) oder der Link zur Seite (Website) gestört sein kann.
create table private.status_alert_deliveries (
  service text not null check (service in ('mail', 'website')),
  incident_id bigint not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  cancelled_at timestamptz,
  attempts integer not null default 0,
  claim_token uuid,
  claim_until timestamptz,
  primary key (service, incident_id, user_id)
);
revoke all on private.mail_status, private.status_alert_deliveries from public, anon, authenticated;

create function private.mail_status_category(status private.mail_status, at_time timestamptz)
returns text language sql stable set search_path = '' as $$
  select case
    when status.last_dispatch_at is not null and status.last_dispatch_at < at_time - interval '15 minutes'
      then 'dispatch_stalled'
    when status.send_failing then 'send_failed'
    when status.receive_failing then 'receive_failed'
  end;
$$;

-- Gleicht Verlauf und Warnaufträge mit dem aktuellen Mailzustand ab. Nur
-- Versandstörungen erzeugen Warnmails; der Empfang wird nur angezeigt.
create function private.sync_mail_status(p_at timestamptz)
returns void language plpgsql security definer set search_path = '' as $$
declare
  status private.mail_status%rowtype;
  category text;
  send_problem boolean;
begin
  select * into status from private.mail_status where singleton for update;
  category := private.mail_status_category(status, p_at);
  send_problem := coalesce(category in ('dispatch_stalled', 'send_failed'), false);
  if status.last_dispatch_at is not null or status.receive_checked_at is not null then
    perform private.note_service_status('mail', category is not null, category,
      case when category = 'dispatch_stalled' then status.last_dispatch_at + interval '15 minutes' else p_at end);
  end if;
  if send_problem and not status.alert_active then
    status.alert_incident_id := status.alert_incident_id + 1;
    update private.mail_status set alert_incident_id = status.alert_incident_id, alert_active = true where singleton;
    insert into private.status_alert_deliveries (service, incident_id, user_id)
      select 'mail', status.alert_incident_id, profile.id from public.profiles as profile
      join auth.users as account on account.id = profile.id
      where profile.app_role = 'admin' and account.email_confirmed_at is not null and account.email is not null
      on conflict do nothing;
  elsif not send_problem and status.alert_active then
    update private.mail_status set alert_active = false where singleton;
    update private.status_alert_deliveries set cancelled_at = now()
      where service = 'mail' and incident_id = status.alert_incident_id and sent_at is null and cancelled_at is null;
  end if;
end;
$$;

create function public.record_mail_dispatch(p_sent integer, p_failed integer)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' then return; end if;
  update private.mail_status set last_dispatch_at = now(),
    send_failing = case when coalesce(p_sent, 0) > 0 then false
      when coalesce(p_failed, 0) > 0 then true else send_failing end,
    send_checked_at = case when coalesce(p_sent, 0) + coalesce(p_failed, 0) > 0 then now() else send_checked_at end
  where singleton;
  perform private.sync_mail_status(now());
end;
$$;

create function public.record_mail_receipt(p_ok boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' or p_ok is null then return; end if;
  update private.mail_status set receive_failing = not p_ok, receive_checked_at = now() where singleton;
  perform private.sync_mail_status(now());
end;
$$;

-- Wird von der festen Prüfung aufgerufen: erkennt einen hängenden Versandlauf.
create function public.check_mail_status()
returns void language plpgsql security definer set search_path = '' as $$
begin
  if coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' then return; end if;
  perform private.sync_mail_status(now());
end;
$$;

-- Website: Die feste Prüfung ruft die Startseite auf und meldet nur dann
-- einen Fehler, wenn auch ein zweiter Versuch etwa 30 Sekunden später scheitert.
create table private.website_health (
  singleton boolean primary key default true check (singleton),
  incident_id bigint not null default 0,
  active boolean not null default false,
  reason text,
  since timestamptz,
  checked_at timestamptz
);
insert into private.website_health (singleton) values (true);
revoke all on private.website_health from public, anon, authenticated;

create function public.record_website_check(p_started_at timestamptz, p_failure_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  health private.website_health%rowtype;
  at_time timestamptz := coalesce(p_started_at, now());
  category text := case when p_failure_reason in ('unreachable', 'http_error', 'invalid_content') then p_failure_reason
    when p_failure_reason is not null then 'unreachable' end;
begin
  if coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' then return; end if;
  select * into health from private.website_health where singleton for update;
  if category is not null and not health.active then
    health.incident_id := health.incident_id + 1;
    update private.website_health set incident_id = health.incident_id, active = true, reason = category,
      since = at_time, checked_at = at_time where singleton;
    insert into private.status_alert_deliveries (service, incident_id, user_id)
      select 'website', health.incident_id, profile.id from public.profiles as profile
      join auth.users as account on account.id = profile.id
      where profile.app_role = 'admin' and account.email_confirmed_at is not null and account.email is not null
      on conflict do nothing;
  elsif category is not null then
    update private.website_health set reason = category, checked_at = at_time where singleton;
  else
    update private.website_health set active = false, reason = null, since = null, checked_at = at_time where singleton;
    update private.status_alert_deliveries set cancelled_at = now()
      where service = 'website' and incident_id = health.incident_id and sent_at is null and cancelled_at is null;
  end if;
  perform private.note_service_status('website', category is not null, category, at_time);
end;
$$;

-- Holt fällige Warnmails für Mail- und Websitestörungen. Nicht zugestellte
-- Warnungen versucht die nächste feste Prüfung erneut, höchstens fünfmal.
create function public.claim_status_alerts(p_claim_token uuid)
returns table(service text, incident_id bigint, user_id uuid, recipient_email text, reason text, idempotency_key text)
language plpgsql security definer set search_path = '' as $$
declare
  mail private.mail_status%rowtype;
  website private.website_health%rowtype;
  mail_category text;
begin
  if coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' or p_claim_token is null then return; end if;
  select * into mail from private.mail_status where singleton for update;
  select * into website from private.website_health where singleton for update;
  delete from private.status_alert_deliveries as old_delivery where old_delivery.created_at < now() - interval '30 days';
  mail_category := private.mail_status_category(mail, now());
  return query
    with current_alert as (
      select 'mail'::text as alert_service, mail.alert_incident_id as alert_incident, mail_category as alert_reason
        where mail.alert_active and coalesce(mail_category in ('dispatch_stalled', 'send_failed'), false)
      union all
      select 'website'::text, website.incident_id, website.reason where website.active
    ), due as (
      select delivery.service as due_service, delivery.incident_id as due_incident, delivery.user_id as due_user,
        current_alert.alert_reason as due_reason
      from private.status_alert_deliveries as delivery
      join current_alert on current_alert.alert_service = delivery.service
        and current_alert.alert_incident = delivery.incident_id
      join public.profiles as profile on profile.id = delivery.user_id and profile.app_role = 'admin'
      join auth.users as account on account.id = profile.id and account.email_confirmed_at is not null
      where delivery.sent_at is null and delivery.cancelled_at is null and delivery.attempts < 5
        and (delivery.claim_until is null or delivery.claim_until <= now())
      order by delivery.service, delivery.user_id limit 25
      for update of delivery skip locked
    ), claimed as (
      update private.status_alert_deliveries as delivery set claim_token = p_claim_token,
        claim_until = now() + interval '5 minutes', attempts = delivery.attempts + 1
      from due where delivery.service = due.due_service and delivery.incident_id = due.due_incident
        and delivery.user_id = due.due_user
      returning delivery.service as claimed_service, delivery.incident_id as claimed_incident,
        delivery.user_id as claimed_user, due.due_reason as claimed_reason
    )
    select claimed.claimed_service, claimed.claimed_incident, claimed.claimed_user, account.email::text,
      claimed.claimed_reason,
      claimed.claimed_service || '-status-' || claimed.claimed_incident || '-' || claimed.claimed_user
    from claimed join auth.users as account on account.id = claimed.claimed_user;
end;
$$;

create function public.complete_status_alert(
  p_service text, p_incident_id bigint, p_user_id uuid, p_claim_token uuid, p_success boolean
) returns void language sql security definer set search_path = '' as $$
  update private.status_alert_deliveries set sent_at = case when p_success then now() else null end,
    claim_token = null, claim_until = null
  where service = p_service and incident_id = p_incident_id and user_id = p_user_id and claim_token = p_claim_token
    and coalesce((select auth.jwt() ->> 'role'), '') = 'service_role';
$$;

-- Prüflauf 07/13/19 Uhr; zugleich Nachweis, dass Supabase lief. Räumt alte Daten auf.
create function public.record_service_status_run()
returns void language plpgsql security definer set search_path = '' as $$
begin
  if coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' then return; end if;
  insert into private.service_status_runs (run_at) values (now()) on conflict do nothing;
  delete from private.service_status_runs where run_at < now() - interval '100 days';
  delete from private.service_status_observed_days where day < (now() at time zone 'Europe/Berlin')::date - 100;
  delete from private.service_status_incidents where ended_at < now() - interval '100 days';
end;
$$;

-- Öffentliche Statusabfrage. Liefert nur Zustand, feste Kategorie und Zeiten.
create function public.get_public_service_status()
returns jsonb language sql stable security definer set search_path = '' as $$
  with window_start as (select now() - interval '90 days' as at_time),
  outlook as (select status, checked_at, private.court_outlook_alert_reason() as reason
    from private.court_outlook_health where id),
  current_state as (
    select 'website' as service,
      case when health.active then 'outage' when health.checked_at is null then 'unknown' else 'operational' end as state,
      case when health.active then health.reason end as category,
      case when health.active then health.since end as since, health.checked_at, null::jsonb as parts
    from private.website_health as health where health.singleton
    union all
    select 'court_availability',
      case when health.active then 'outage' when health.checked_at is null then 'unknown' else 'operational' end,
      case when health.active then health.reason end,
      case when health.active then health.since end, health.checked_at, null
    from private.court_availability_health as health where health.singleton
    union all
    select 'court_access',
      case when health.active then 'outage' when health.checked_at is null then 'unknown' else 'operational' end,
      case when health.active then health.reason end, case when health.active then health.since end,
      health.checked_at, null
    from private.court_access_health as health where health.singleton
    union all
    select 'outlook',
      case when outlook.status is null or outlook.status = 'not_configured' then 'not_configured'
        when outlook.reason is not null then 'outage' else 'operational' end,
      outlook.reason,
      (select incident.started_at from private.service_status_incidents as incident
        where incident.service = 'outlook' and incident.ended_at is null),
      nullif(outlook.checked_at, '-infinity'), null
    from (select 1) as anchor left join outlook on true
    union all
    select 'mail',
      case when private.mail_status_category(mail, now()) is not null then 'outage'
        when mail.last_dispatch_at is null and mail.receive_checked_at is null then 'unknown' else 'operational' end,
      private.mail_status_category(mail, now()),
      case when private.mail_status_category(mail, now()) = 'dispatch_stalled'
        then mail.last_dispatch_at + interval '15 minutes'
        else (select incident.started_at from private.service_status_incidents as incident
          where incident.service = 'mail' and incident.ended_at is null) end,
      greatest(mail.last_dispatch_at, mail.receive_checked_at),
      jsonb_build_object(
        'send', case when mail.last_dispatch_at is null then 'unknown'
          when private.mail_status_category(mail, now()) = 'dispatch_stalled' or mail.send_failing then 'outage'
          else 'operational' end,
        'receive', case when mail.receive_checked_at is null then 'unknown'
          when mail.receive_failing then 'outage' else 'operational' end)
    from private.mail_status as mail where mail.singleton
  )
  select jsonb_build_object(
    'generatedAt', now(),
    'runs', coalesce((select jsonb_agg(run.run_at order by run.run_at) from private.service_status_runs as run
      where run.run_at >= (select at_time from window_start)), '[]'::jsonb),
    'services', (select jsonb_agg(jsonb_build_object(
      'id', state.service, 'state', state.state, 'category', state.category, 'since', state.since,
      'checkedAt', state.checked_at, 'parts', state.parts,
      'incidents', coalesce((select jsonb_agg(jsonb_build_object('start', incident.started_at,
          'end', incident.ended_at, 'category', incident.category) order by incident.started_at)
        from private.service_status_incidents as incident
        where incident.service = state.service
          and coalesce(incident.ended_at, now()) >= (select at_time from window_start)), '[]'::jsonb),
      'observedDays', coalesce((select jsonb_agg(observed.day order by observed.day)
        from private.service_status_observed_days as observed
        where observed.service = state.service
          and observed.day >= ((select at_time from window_start) at time zone 'Europe/Berlin')::date), '[]'::jsonb)
    ) order by array_position(array['website', 'court_availability', 'court_access', 'outlook', 'mail'], state.service))
    from current_state as state)
  );
$$;

revoke all on function private.mark_service_observed(text, timestamptz),
  private.note_service_status(text, boolean, text, timestamptz), private.close_service_status(text, timestamptz),
  private.court_access_health_status_history(), private.sync_outlook_status(timestamptz),
  private.mail_status_category(private.mail_status, timestamptz), private.sync_mail_status(timestamptz),
  public.record_court_access_check(timestamptz, text), public.get_court_access_status_check_subject(),
  public.record_court_availability_health(timestamptz, text, boolean),
  public.claim_court_availability_alerts(uuid, integer),
  public.court_availability_alert_is_current(bigint, uuid, uuid),
  public.complete_court_availability_alert(bigint, uuid, uuid, boolean),
  public.record_mail_dispatch(integer, integer), public.record_mail_receipt(boolean), public.check_mail_status(),
  public.record_website_check(timestamptz, text),
  public.claim_status_alerts(uuid), public.complete_status_alert(text, bigint, uuid, uuid, boolean),
  public.record_service_status_run(), public.get_public_service_status()
  from public, anon, authenticated;
grant execute on function public.record_court_access_check(timestamptz, text),
  public.get_court_access_status_check_subject(),
  public.record_court_availability_health(timestamptz, text, boolean),
  public.claim_court_availability_alerts(uuid, integer),
  public.court_availability_alert_is_current(bigint, uuid, uuid),
  public.complete_court_availability_alert(bigint, uuid, uuid, boolean),
  public.record_mail_dispatch(integer, integer), public.record_mail_receipt(boolean), public.check_mail_status(),
  public.record_website_check(timestamptz, text),
  public.claim_status_alerts(uuid), public.complete_status_alert(text, bigint, uuid, uuid, boolean),
  public.record_service_status_run() to service_role;
grant execute on function public.get_public_service_status() to anon, authenticated, service_role;

-- Stündlich, aber nur um 07, 13 und 19 Uhr Berliner Zeit (sommerzeitsicher).
-- Der Schlüssel bleibt im Vault wie beim Mailversand.
select cron.schedule(
  'service-status-check',
  '0 * * * *',
  $cron$
  select net.http_post(
    url := 'https://ufpaeluwcqynzudhmrro.supabase.co/functions/v1/service-status-check',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'apikey', (select decrypted_secret from vault.decrypted_secrets where name = 'send_match_notifications_service_key'),
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'send_match_notifications_service_key')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 120000
  )
  where extract(hour from now() at time zone 'Europe/Berlin') in (7, 13, 19);
  $cron$
);

commit;
