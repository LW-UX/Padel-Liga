import { AccessCodeReadError } from "../_shared/playtomic-access-code.ts";
import { findPlaytomicBookingId, parsePlaytomicActivity } from "../_shared/playtomic-activity.ts";

export type LookupSlot = { booking_id: number; court_name: string; starts_at: string; ends_at: string };

// Supplies missing booking IDs of linked hall bookings, e.g. from a match
// invitation, before the hall code steps of the same run. One read of the
// overview serves all due bookings; without due bookings Playtomic is not called.
export async function resolveMissingBookingIds(deps: {
  claim: () => Promise<LookupSlot[]>;
  cookie: () => Promise<string | undefined>;
  read: (cookie: string) => Promise<string>;
  store: (slot: LookupSlot, providerId: string) => Promise<boolean>;
}) {
  const slots = await deps.claim();
  if (!slots.length) return { checked: 0, resolved: 0 };
  let html: string;
  try {
    const cookie = await deps.cookie();
    if (!cookie) return { checked: slots.length, resolved: 0, failure: "configuration" };
    html = await deps.read(cookie);
  } catch (error) {
    return { checked: slots.length, resolved: 0,
      failure: error instanceof AccessCodeReadError ? error.reason : "unavailable" };
  }
  const entries = parsePlaytomicActivity(html);
  let resolved = 0;
  for (const slot of slots) {
    const providerId = findPlaytomicBookingId(entries, {
      courtName: slot.court_name, startsAt: slot.starts_at, endsAt: slot.ends_at,
    });
    if (providerId && await deps.store(slot, providerId)) resolved++;
  }
  return { checked: slots.length, resolved };
}
