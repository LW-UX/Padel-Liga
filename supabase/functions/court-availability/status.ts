// Records the outcome of real availability requests for the public status page.
// At most one write per minute and instance, except when the outcome changes.
// Only fixed failure categories are stored, never provider responses.
export function createAvailabilityStatusRecorder(
  record: (startedAt: string, failureReason: string | null) => Promise<void>,
  now: () => number = Date.now,
) {
  let last: { at: number; reason: string | null } | null = null;
  return (startedAt: string, failureReason: string | null) => {
    const at = now();
    if (last && last.reason === failureReason && at - last.at < 60_000) return Promise.resolve(false);
    last = { at, reason: failureReason };
    return record(startedAt, failureReason).then(() => true, () => {
      // A failed status write must never affect the visible availability.
      last = null;
      return false;
    });
  };
}
