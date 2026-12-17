const maximumErrorBytes = 4096;
const allowedErrorCodes = new Set([
  "ACCESS_DENIED",
  "APP_ATTESTATION_REQUIRED",
  "EXPIRED_REFRESH_TOKEN",
  "INVALID_CLIENT",
  "INVALID_GRANT",
  "INVALID_REFRESH_TOKEN",
  "INVALID_REQUEST",
  "INVALID_TOKEN",
  "REFRESH_TOKEN_ALREADY_USED",
  "REFRESH_TOKEN_EXPIRED",
  "REFRESH_TOKEN_REUSED",
  "REFRESH_TOKEN_REVOKED",
  "UNAUTHENTICATED",
  "UNAUTHORIZED",
  "UNAUTHORIZED_CLIENT",
  "UNSUPPORTED_GRANT_TYPE",
]);

export async function readRenewalErrorCode(response: Response): Promise<string | null> {
  const reader = response.body?.getReader();
  if (!reader) return null;
  const bytes = new Uint8Array(maximumErrorBytes);
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (length + value.length > bytes.length) return null;
      bytes.set(value, length);
      length += value.length;
    }

    const body = JSON.parse(new TextDecoder().decode(bytes.subarray(0, length)));
    const candidates = [
      body?.error?.code, body?.error?.error_code, body?.error?.errorCode,
      body?.error_code, body?.errorCode, body?.code, body?.error,
    ];
    for (const candidate of candidates) {
      if (typeof candidate !== "string") continue;
      const code = candidate.toUpperCase();
      if (allowedErrorCodes.has(code)) return code;
    }
    return null;
  } catch {
    return null;
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
