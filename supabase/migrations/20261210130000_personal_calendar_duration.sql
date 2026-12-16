begin;

alter table private.email_notification_preferences
  add column calendar_extra_time_enabled boolean not null default false;

alter table private.email_notification_queue
  add column calendar_duration_minutes smallint check (calendar_duration_minutes in (60, 75));

create or replace function public.get_my_email_notification_preferences()
returns jsonb language sql stable security definer set search_path = ''
as $$
  select case when actor.id is null then null else jsonb_build_object(
    'resultEntry', private.email_notification_enabled(actor.id, 'result_entry'),
    'resultConfirmation', private.email_notification_enabled(actor.id, 'result_confirmation'),
    'predictionReminder', private.email_notification_enabled(actor.id, 'prediction_reminder'),
    'calendarInvitation', private.email_notification_enabled(actor.id, 'calendar_invitation'),
    'calendarExtraTime', coalesce(preference.calendar_extra_time_enabled, false),
    'hallCodeMail', coalesce(preference.hall_code_mail_enabled, false)
  ) end
  from (select auth.uid() as id) as actor
  left join private.email_notification_preferences as preference on preference.user_id = actor.id;
$$;

create function public.update_my_calendar_extra_time_preference(p_enabled boolean)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
begin
  if actor is null or not exists (
    select 1 from public.profiles
    where id = actor and player_id is not null and app_role in ('player', 'admin')
  ) then raise exception 'Kein Spielerkonto.' using errcode = '42501'; end if;

  insert into private.email_notification_preferences (user_id, calendar_extra_time_enabled)
  values (actor, coalesce(p_enabled, false))
  on conflict (user_id) do update set
    calendar_extra_time_enabled = excluded.calendar_extra_time_enabled, updated_at = now();
  return public.get_my_email_notification_preferences();
end;
$$;

revoke all on function public.update_my_calendar_extra_time_preference(boolean) from public, anon, authenticated;
grant execute on function public.update_my_calendar_extra_time_preference(boolean) to authenticated;

-- Save the duration at the first claim so delayed invitations use the latest
-- preference and retries keep their original duration under the same key.
create function private.set_calendar_notification_duration()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if old.attempt_count > 0 then
    -- An invitation already attempted before this migration used 60 minutes.
    new.calendar_duration_minutes := 60;
  elsif new.notification_type = 'calendar_invitation' then
    new.calendar_duration_minutes := case when exists (
      select 1 from private.email_notification_preferences as preference
      where preference.user_id = new.recipient_user_id and preference.calendar_extra_time_enabled
    ) then 75 else 60 end;
  else
    select invitation.calendar_duration_minutes into new.calendar_duration_minutes
    from private.email_notification_queue as invitation
    where invitation.recipient_user_id = new.recipient_user_id
      and invitation.match_id is not distinct from new.match_id
      and invitation.training_session_id is not distinct from new.training_session_id
      and invitation.source_match_at = new.source_match_at
      and invitation.notification_type = 'calendar_invitation'
      and invitation.status in ('processing', 'sent', 'failed')
      and invitation.id < new.id
    order by invitation.id desc
    limit 1;
    new.calendar_duration_minutes := coalesce(new.calendar_duration_minutes, 60);
  end if;
  return new;
end;
$$;

revoke all on function private.set_calendar_notification_duration() from public, anon, authenticated;

create trigger set_calendar_notification_duration
before update of status on private.email_notification_queue
for each row
when (
  old.status = 'pending' and new.status = 'processing'
  and new.notification_type in ('calendar_invitation', 'calendar_cancellation')
  and new.calendar_duration_minutes is null
)
execute function private.set_calendar_notification_duration();

drop function public.get_claimed_calendar_notifications(uuid);

create function public.get_claimed_calendar_notifications(p_claim_token uuid)
returns table (
  job_id bigint,
  calendar_uid text,
  calendar_sequence integer,
  event_start timestamptz,
  is_update boolean,
  duration_minutes smallint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' then
    raise exception 'Nicht erlaubt.';
  end if;

  return query
  select
    queue.id,
    concat(
      case
        when queue.training_session_id is not null then concat('training-', queue.training_session_id)
        else concat('match-', queue.match_id)
      end,
      '-', queue.recipient_user_id, '@padelliga'
    ),
    queue.calendar_sequence,
    queue.source_match_at,
    coalesce((
      select earlier.notification_type = 'calendar_invitation'
      from private.email_notification_queue as earlier
      where earlier.recipient_user_id = queue.recipient_user_id
        and earlier.match_id is not distinct from queue.match_id
        and earlier.training_session_id is not distinct from queue.training_session_id
        and earlier.notification_type in ('calendar_invitation', 'calendar_cancellation')
        and earlier.status = 'sent'
        and earlier.id < queue.id
      order by earlier.id desc
      limit 1
    ), false),
    coalesce(queue.calendar_duration_minutes, 60::smallint)
  from private.email_notification_queue as queue
  where queue.claim_token = p_claim_token
    and queue.status = 'processing'
    and queue.notification_type in ('calendar_invitation', 'calendar_cancellation');
end;
$$;

revoke all on function public.get_claimed_calendar_notifications(uuid) from public, anon, authenticated;
grant execute on function public.get_claimed_calendar_notifications(uuid) to service_role;

notify pgrst, 'reload schema';

commit;
