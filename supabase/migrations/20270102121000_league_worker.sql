-- Install after deploying league-draw. No outbound requests while the queue is empty.
select cron.schedule('league-draw','* * * * *',$job$
  select private.fill_league(season_id) from (
    select distinct season_id from private.league_entries where state='offered' and expires<=now()
  ) expired;
  select net.http_post(
    url:='https://ufpaeluwcqynzudhmrro.supabase.co/functions/v1/league-draw',
    headers:=jsonb_build_object('Content-Type','application/json','apikey',decrypted_secret,
      'Authorization','Bearer '||decrypted_secret),body:='{}'::jsonb,timeout_milliseconds:=15000)
  from vault.decrypted_secrets where name='send_match_notifications_service_key'
    and exists(select from private.league_draws where status in ('queued','paused')
      or (status='running' and updated_at<now()-interval '2 minutes'));
$job$);
