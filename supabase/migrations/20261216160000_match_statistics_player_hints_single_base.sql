begin;

-- Die Basisdaten der Partiestatistik werden in den Hüllen für "Fluch gebrochen"
-- und Spieltipps nur einmal berechnet; ohne materialized wertet PostgreSQL die
-- mehrfach genutzte Basisabfrage je Verwendung erneut aus und vervielfacht die
-- Ladezeit. Inhalt und Rechte bleiben unverändert.
create or replace function private.get_public_match_detail_without_player_hints(p_match_id text)
returns jsonb language sql stable security definer set search_path = '' as $$
  with base as materialized (
    select private.get_public_match_detail_without_curses(p_match_id) as payload
  )
  select case when base.payload ->> 'availability' in ('preview', 'analysis')
    then base.payload || jsonb_build_object('impacts',
      coalesce(base.payload -> 'impacts', '[]'::jsonb) || private.match_detail_curses(p_match_id))
    else base.payload end
  from base;
$$;
revoke all on function private.get_public_match_detail_without_player_hints(text) from public, anon, authenticated;

create or replace function public.get_public_match_detail(p_match_id text)
returns jsonb language sql stable security definer set search_path = '' as $$
  with base as materialized (
    select private.get_public_match_detail_without_player_hints(p_match_id) as payload
  )
  select case when base.payload ->> 'availability' = 'preview'
    then base.payload || jsonb_build_object('playerHints', private.match_detail_player_hints(p_match_id))
    else base.payload end
  from base;
$$;
revoke all on function public.get_public_match_detail(text) from public;
grant execute on function public.get_public_match_detail(text) to anon, authenticated;

notify pgrst, 'reload schema';
commit;
