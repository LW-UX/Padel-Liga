begin;

-- Match invitations carry no Playtomic booking ID. A confirmation of the same
-- active slot from an authorized import path supplies the missing ID, which the
-- hall code lookup needs, independent of the event order. The private
-- confirmation importer never reaches this point for a known slot.
do $$
declare
  target constant regprocedure :=
    'public.record_court_booking(text,text,text,text,timestamptz,timestamptz,boolean,timestamptz,integer)'::regprocedure;
  definition text := pg_get_functiondef(target);
  anchor constant text := '  if existing_booking.id is null then' || chr(10) || '    insert into private.court_bookings (';
begin
  if (length(definition) - length(replace(definition, anchor, ''))) / length(anchor) <> 1 then
    raise exception 'Unexpected court booking function definition';
  end if;
  execute replace(definition, anchor,
    '  if existing_booking.id is not null and existing_booking.provider_booking_id is null' || chr(10)
    || '    and existing_booking.cancelled_at is null and not p_cancelled' || chr(10)
    || '    and nullif(trim(p_provider_booking_id), '''') is not null then' || chr(10)
    || '    update private.court_bookings' || chr(10)
    || '    set provider_booking_id = trim(p_provider_booking_id), updated_at = now()' || chr(10)
    || '    where id = existing_booking.id;' || chr(10)
    || '    existing_booking.provider_booking_id := trim(p_provider_booking_id);' || chr(10)
    || '  end if;' || chr(10) || chr(10)
    || anchor);
end;
$$;

commit;
