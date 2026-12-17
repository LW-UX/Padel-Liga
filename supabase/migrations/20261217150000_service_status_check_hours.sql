begin;

-- Feste Statusprüfung um 07, 11 und 15 Uhr Berliner Zeit (sommerzeitsicher).
-- cron.schedule ersetzt den bestehenden Job gleichen Namens.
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
  where extract(hour from now() at time zone 'Europe/Berlin') in (7, 11, 15);
  $cron$
);

commit;
