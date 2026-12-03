begin;

-- Eigener Seitenaufrufzähler ohne Cookies und ohne Speicherzugriff im Browser.
-- Besucher werden nur innerhalb eines Kalendertags über einen gesalzenen Hash
-- unterschieden; das Tagessalz wird danach gelöscht, sodass sich weder Tage
-- verknüpfen noch Hashes auf IP-Adressen zurückführen lassen.

create schema if not exists private;

create table private.page_view_salts (
  day date primary key,
  salt text not null
);

create table private.page_view_daily (
  day date not null,
  area text not null check (area in ('liga', 'tipp')),
  season text not null check (season ~ '^([a-z]{2,4}[0-9]{2}|test)?$'),
  page text not null check (page ~ '^[a-z]{2,20}$'),
  visitor_hash text not null check (visitor_hash ~ '^[0-9a-f]{64}$'),
  views integer not null default 1 check (views > 0),
  primary key (day, area, season, page, visitor_hash)
);

alter table private.page_view_salts enable row level security;
alter table private.page_view_daily enable row level security;
revoke all on private.page_view_salts, private.page_view_daily from public, anon, authenticated;

create function public.record_page_view(p_area text, p_season text, p_page text, p_fingerprint text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_day date := (now() at time zone 'Europe/Berlin')::date;
  v_salt text;
begin
  if coalesce(p_fingerprint, '') !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid fingerprint';
  end if;

  delete from private.page_view_salts where day < v_day;
  insert into private.page_view_salts (day, salt)
  values (v_day, gen_random_uuid()::text || gen_random_uuid()::text)
  on conflict (day) do nothing;
  select salt into v_salt from private.page_view_salts where day = v_day;

  insert into private.page_view_daily (day, area, season, page, visitor_hash)
  values (v_day, p_area, coalesce(p_season, ''), p_page,
    encode(sha256(convert_to(v_salt || p_fingerprint, 'UTF8')), 'hex'))
  on conflict (day, area, season, page, visitor_hash)
  do update set views = private.page_view_daily.views + 1;
end;
$$;

revoke all on function public.record_page_view(text, text, text, text) from public, anon, authenticated;
grant execute on function public.record_page_view(text, text, text, text) to service_role;

-- Entfernt das Vortagssalz auch an Tagen ohne Seitenaufruf (00:05 UTC liegt nach Mitternacht in Berlin).
select cron.schedule(
  'delete-page-view-salts',
  '5 0 * * *',
  $cron$ delete from private.page_view_salts where day < (now() at time zone 'Europe/Berlin')::date $cron$
);

commit;
