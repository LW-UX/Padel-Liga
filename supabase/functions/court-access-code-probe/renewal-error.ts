const maximumErrorBytes = 4096;
const allowedErrorCodes = new Set([
  "ACCESS_DENIED",
  "APP_ATTESTATION_REQUIRED",
  "EXPIRED_REFRESH_TOKEN",
  "INVALID_CLIENT",
  "INVALID_CREDENTIALS",
  "INVALID_GRANT",
  "INVALID_REFRESH_TOKEN",
  "INVALID_REQUEST",
  "INVALID_TOKEN",
  "INVALID_USER",
  "REFRESH_TOKEN_ALREADY_USED",
  "REFRESH_TOKEN_EXPIRED",
  "REFRESH_TOKEN_REUSED",
  "REFRESH_TOKEN_REVOKED",
  "UNAUTHENTICATED",
  "UNAUTHORIZED",
  "UNAUTHORIZED_CLIENT",
  "UNSUPPORTED_GRANT_TYPE",
  "USER_NOT_FOUND",
  "USER_NOT_FOUND_OR_INVALID",
]);

const allowedFieldNames = new Set([
  "code", "data", "description", "detail", "details", "error", "errorcode",
  "errordescription", "errorid", "errorkey", "errormessage", "errors", "exception",
  "id", "identifier", "key", "message", "msg", "name", "path", "reason", "requestid",
  "status", "statuscode", "timestamp", "title", "traceid", "type",
]);
const allowedHintWords = new Set([
  "access", "already", "app", "application", "attestation", "audience", "auth",
  "authentication", "authorization", "bearer", "blocked", "challenge", "client", "cookie",
  "credentials", "denied", "device", "disabled", "domain", "expired", "expiredtoken",
  "expiry", "failed", "forbidden", "format", "found", "grant", "header", "inactive",
  "invalid", "invalidtoken", "issuer", "jwt", "login", "malformed", "match", "missing",
  "not", "origin", "permission", "refresh", "refreshtoken", "rejected", "required",
  "request", "reuse", "reused", "revoked", "role", "scope", "session", "signature",
  "token", "unauthenticated", "unauthorized", "unsupported", "used", "user", "valid",
  "verification", "wrong",
]);

type RenewalRejection = {
  bodyType: string;
  rootFields: { name: string | null; type: string; errorCode?: string }[];
  errorCode: string | null;
  hints: string[];
};

function valueType(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (value === "") return "empty";
  return typeof value;
}

function knownErrorCode(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const identifier = value.trim().replace(/([a-z])([A-Z])/g, "$1_$2")
    .replace(/[\s-]+/g, "_").replace(/[.!]$/, "").toUpperCase();
  return allowedErrorCodes.has(identifier) ? identifier : undefined;
}

function summarizeRejection(body: unknown): RenewalRejection {
  const hints = new Set<string>();
  let errorCode: string | null = null;

  function inspect(value: unknown, depth: number) {
    if (depth > 4) return;
    if (typeof value === "string") {
      errorCode ??= knownErrorCode(value) ?? null;
      const words = value.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().match(/[a-z]+/g) ?? [];
      for (const word of words) {
        if (allowedHintWords.has(word)) hints.add(word);
      }
      return;
    }
    if (Array.isArray(value)) {
      for (const entry of value.slice(0, 4)) inspect(entry, depth + 1);
      return;
    }
    if (value && typeof value === "object") {
      for (const child of Object.values(value)) inspect(child, depth + 1);
    }
  }

  inspect(body, 0);
  const bodyType = valueType(body);
  const rootFields = bodyType === "object" ? Object.entries(body as object).slice(0, 12).map(([field, value]) => {
    const name = field.toLowerCase().replace(/_/g, "");
    return { name: allowedFieldNames.has(name) ? name : null, type: valueType(value), errorCode: knownErrorCode(value) };
  }) : [];
  return { bodyType, rootFields, errorCode, hints: [...hints] };
}

export async function readRenewalRejection(response: Response): Promise<RenewalRejection | null> {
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

    return summarizeRejection(JSON.parse(new TextDecoder().decode(bytes.subarray(0, length))));
  } catch {
    return null;
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
