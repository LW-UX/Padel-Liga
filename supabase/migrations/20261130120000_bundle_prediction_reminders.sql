begin;

alter table private.email_notification_queue
  add column prediction_batch_id bigint;

-- Keep the old claim RPC available during the Edge Function rollout. The new
-- RPC limits deliveries, so all due jobs in a selected bundle are claimed together.
create function public.claim_due_email_notification_deliveries(
  p_claim_token uuid,
  p_limit integer default 25
)
returns table (
  job_id bigint,
  notification_type text,
  recipient_email text,
  recipient_name text,
  season_id text,
  season_label text,
  match_id text,
  match_label text,
  team_one_label text,
  team_two_label text,
  match_at timestamptz,
  actual_sets text,
  result_details text,
  idempotency_key text,
  training_participants text,
  match_has_preview boolean
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' then
    raise exception 'Nicht erlaubt.';
  end if;
  if p_claim_token is null then raise exception 'Claim-Token fehlt.'; end if;

  -- Serialize queue preparation and claiming. The lock ends before mail is sent.
  perform pg_advisory_xact_lock(20261130, 1200);
  perform private.queue_due_email_notifications();

  update private.email_notification_queue as queue
  set status = 'pending',
      claim_token = null,
      claimed_at = null,
      updated_at = now(),
      last_error = coalesce(queue.last_error, 'Abgebrochener Versand wird erneut versucht.')
  where queue.status = 'processing'
    and queue.claimed_at < now() - interval '15 minutes';

  update private.email_notification_queue as queue
  set status = 'cancelled',
      claim_token = null,
      claimed_at = null,
      updated_at = now()
  where queue.status = 'pending'
    and (
      not private.email_notification_enabled(queue.recipient_user_id, queue.notification_type)
      or (
        queue.notification_type = 'result_entry'
        and queue.training_session_id is null
        and not exists (
          select 1
          from public.matches as match
          where match.id = queue.match_id
            and match.match_at = queue.source_match_at
            and match.actual_sets is null
            and match.winner is null
            and match.cancelled_at is null
            and exists (
              select 1
              from public.profiles as profile
              join public.match_players as member on member.player_id = profile.player_id
              where profile.id = queue.recipient_user_id
                and member.match_id = match.id
            )
            and not exists (
              select 1
              from public.result_proposals as proposal
              where proposal.match_id = match.id
                and proposal.status = 'pending'
            )
        )
      )
      or (
        queue.notification_type = 'result_entry'
        and queue.training_session_id is not null
        and not exists (
          select 1
          from public.training_sessions as session
          join public.profiles as profile
            on profile.id = queue.recipient_user_id
           and profile.player_id = any(session.player_ids)
          where session.id = queue.training_session_id
            and session.status = 'scheduled'
            and private.training_session_at(session.played_on, session.display_time) = queue.source_match_at
        )
      )
      or (
        queue.notification_type = 'result_confirmation'
        and queue.training_session_id is null
        and not exists (
          select 1
          from public.result_proposals as proposal
          join public.matches as match on match.id = proposal.match_id
          join public.match_players as member
            on member.match_id = match.id
           and member.team <> proposal.proposed_by_team
          join public.profiles as profile
            on profile.player_id = member.player_id
           and profile.id = queue.recipient_user_id
          where proposal.id = queue.proposal_id
            and proposal.status = 'pending'
            and match.actual_sets is null
            and match.cancelled_at is null
        )
      )
      or (
        queue.notification_type = 'result_confirmation'
        and queue.training_session_id is not null
        and not exists (
          select 1
          from public.training_sessions as session
          join public.profiles as profile
            on profile.id = queue.recipient_user_id
           and profile.player_id = any(session.player_ids)
          where session.id = queue.training_session_id
            and session.status = 'pending'
            and session.created_by <> queue.recipient_user_id
        )
      )
      or (
        queue.notification_type = 'prediction_reminder'
        and not exists (
          select 1
          from public.matches as match
          join public.seasons as season on season.id = match.season_id
          where match.id = queue.match_id
            and match.match_at = queue.source_match_at
            and match.match_at > now()
            and match.match_at <= now() + interval '24 hours'
            and match.betting_open
            and match.actual_sets is null
            and match.winner is null
            and match.cancelled_at is null
            and private.match_forecast_mode(match.id) = 'preview'
            and (
              season.predictions_enabled
              or (not season.counts_for_profile and season.id in ('2026-test', 'test-2026'))
            )
            and (
              season.id not in ('2026-test', 'test-2026')
              or exists (
                select 1
                from public.profiles as profile
                where profile.id = queue.recipient_user_id
                  and profile.player_id in ('ludi_gmail', 'ludi_gmx', 'ludi_ionos', 'test_net')
              )
            )
            and not exists (
              select 1
              from public.profiles as profile
              join public.match_players as own_match on own_match.player_id = profile.player_id
              where profile.id = queue.recipient_user_id
                and own_match.match_id = match.id
            )
            and not exists (
              select 1
              from public.predictions as prediction
              where prediction.user_id = queue.recipient_user_id
                and prediction.match_id = match.id
            )
        )
      )
    );

  return query
  with due as (
    select queue.id, queue.source_match_at, queue.scheduled_for, queue.attempt_count,
           case when queue.notification_type = 'prediction_reminder' then queue.recipient_user_id end
             as prediction_recipient,
           case when queue.notification_type = 'prediction_reminder' then coalesce(queue.prediction_batch_id, 0)
                else queue.id end as delivery_group
    from private.email_notification_queue as queue
    where queue.status = 'pending'
      and queue.scheduled_for <= now()
      and (
        queue.notification_type <> 'prediction_reminder'
        or not exists (
          select 1
          from private.email_notification_queue as active
          where active.notification_type = 'prediction_reminder'
            and active.recipient_user_id = queue.recipient_user_id
            and active.status = 'processing'
        )
      )
  ), deliveries as (
    select due.prediction_recipient, due.delivery_group,
           array_agg(due.id order by due.id) as job_ids,
           min(due.id) as first_job_id,
           min(due.source_match_at) as first_match_at,
           min(due.scheduled_for) as scheduled_for,
           max(due.attempt_count) as attempt_count
    from due
    group by due.prediction_recipient, due.delivery_group
  ), ranked as (
    select deliveries.*,
           row_number() over (
             partition by deliveries.prediction_recipient
             order by deliveries.first_match_at, deliveries.first_job_id
           ) as recipient_position
    from deliveries
  ), selected as (
    select *
    from ranked
    where ranked.prediction_recipient is null or ranked.recipient_position = 1
    order by ranked.scheduled_for, ranked.first_job_id
    limit greatest(1, least(coalesce(p_limit, 25), 100))
  ), claimed as (
    update private.email_notification_queue as queue
    set status = 'processing',
        attempt_count = selected.attempt_count + 1,
        claim_token = p_claim_token,
        claimed_at = now(),
        updated_at = now(),
        last_error = null,
        prediction_batch_id = case when selected.prediction_recipient is not null
          then coalesce(queue.prediction_batch_id, selected.first_job_id) end
    from selected
    where queue.id = any(selected.job_ids)
      and queue.status = 'pending'
    returning queue.*
  ), batch_keys as (
    select claimed.prediction_batch_id,
           'prediction-reminders:' || md5(string_agg(claimed.id::text, ',' order by claimed.id)) as delivery_key
    from claimed
    where claimed.prediction_batch_id is not null
    group by claimed.prediction_batch_id
    having count(*) > 1
  )
  select
    claimed.id,
    claimed.notification_type,
    auth_user.email::text,
    profile.display_name,
    match.season_id,
    season.label,
    match.id,
    case
      when claimed.training_session_id is not null then 'Training'
      else coalesce(
        match.display_label,
        'Partie ' || coalesce(substring(match.id from '([0-9]+)$'), match.matchday::text)
      )
    end,
    match.team_one_label,
    match.team_two_label,
    coalesce(proposal.match_at, match.match_at, claimed.source_match_at),
    proposal.actual_sets,
    proposal.result_details,
    coalesce(batch_keys.delivery_key, claimed.dedupe_key),
    (
      select string_agg(
        coalesce(player.display_name, session.guest_names ->> participant.player_id),
        ', ' order by participant.position
      )
      from public.training_sessions as session
      cross join lateral unnest(session.player_ids) with ordinality as participant(player_id, position)
      left join public.players as player on player.id = participant.player_id
      where session.id = claimed.training_session_id
    ),
    coalesce(private.match_forecast_mode(match.id) = 'preview', false)
  from claimed
  left join batch_keys on batch_keys.prediction_batch_id = claimed.prediction_batch_id
  join auth.users as auth_user on auth_user.id = claimed.recipient_user_id
  join public.profiles as profile on profile.id = claimed.recipient_user_id
  left join public.matches as match on match.id = claimed.match_id
  left join public.seasons as season on season.id = match.season_id
  left join public.result_proposals as proposal on proposal.id = claimed.proposal_id
  order by claimed.scheduled_for, claimed.id;
end;
$$;

-- Record delivery or retry for all jobs in a bundle in one transaction.
create function public.complete_email_notification_delivery(
  p_job_ids bigint[],
  p_claim_token uuid,
  p_success boolean,
  p_provider_message_id text,
  p_error text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' then
    raise exception 'Nicht erlaubt.';
  end if;

  perform public.complete_email_notification(
    job.id, p_claim_token, p_success, p_provider_message_id, p_error
  )
  from unnest(p_job_ids) as job(id);
end;
$$;

revoke all on function public.claim_due_email_notification_deliveries(uuid, integer) from public, anon, authenticated;
grant execute on function public.claim_due_email_notification_deliveries(uuid, integer) to service_role;

revoke all on function public.complete_email_notification_delivery(bigint[], uuid, boolean, text, text) from public, anon, authenticated;
grant execute on function public.complete_email_notification_delivery(bigint[], uuid, boolean, text, text) to service_role;

commit;
