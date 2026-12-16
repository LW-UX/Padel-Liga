begin;

-- Abwesenheiten werden weiterhin für den Terminvorschlag abgefragt.
create or replace function private.schedule_match_with_court_booking(p_match_id text,
  p_match_at timestamp without time zone, p_court_booking_id bigint)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(20261127, 1600);
  perform private.schedule_match_before_overlap_check(p_match_id, p_match_at, p_court_booking_id);
  perform private.assert_manual_padel_schedule(p_match_id, null);
end;
$$;

commit;
