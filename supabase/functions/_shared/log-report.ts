const MAX_MESSAGE_LENGTH = 4000;
const MAX_LOGS = 120;
const MAX_LOG_MESSAGE_LENGTH = 800;
const MAX_METADATA_KEYS = 40;
const MAX_CAPTURE_BODY_LENGTH = 32 * 1024;
const MAX_CAPTURE_HEADERS = 50;
const MAX_REQUEST_BYTES = 512 * 1024;
const REDACTED = "[REDACTED]";
const sensitiveKey =
  /token|secret|password|authorization|cookie|set-cookie|api[-_]?key|anon[-_]?key|service[-_]?role/i;

export function json(
  payload: unknown,
  status = 200,
  headers: Record<string, string> = {},
) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json", ...headers },
  });
}

export const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

function clamp(value: unknown, limit: number) {
  const text = String(value ?? "");
  return text.length > limit ? `${text.slice(0, limit)}…` : text;
}

function sanitizeCapture(value: unknown, depth = 0): unknown {
  if (depth > 20) return "[TRUNCATED]";
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return clamp(value, MAX_CAPTURE_BODY_LENGTH);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value))
    return value.slice(0, 100).map((item) => sanitizeCapture(item, depth + 1));
  if (typeof value === "object")
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .slice(0, MAX_CAPTURE_HEADERS)
        .map(([key, item]) => [
          key,
          sensitiveKey.test(key)
            ? REDACTED
            : sanitizeCapture(item, depth + 1),
        ]),
    );
  return clamp(value, MAX_CAPTURE_BODY_LENGTH);
}

export function sanitize(value: unknown, depth = 0): unknown {
  if (depth > 20) return "[TRUNCATED]";
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return clamp(value, MAX_LOG_MESSAGE_LENGTH);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value))
    return value.slice(0, MAX_LOGS).map((item) => sanitize(item, depth + 1));
  if (typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .slice(0, MAX_METADATA_KEYS)
        .map(([key, item]) => [
          key,
          sensitiveKey.test(key) ? REDACTED : sanitize(item, depth + 1),
        ]),
    );
  }
  return clamp(value, MAX_LOG_MESSAGE_LENGTH);
}

export function isUuid(value: unknown) {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      value,
    )
  );
}

export function reportCode() {
  const date = new Date().toISOString().slice(0, 10).replaceAll("-", "");
  const suffix = crypto
    .randomUUID()
    .replaceAll("-", "")
    .slice(0, 8)
    .toUpperCase();
  return `LK-${date}-${suffix}`;
}

export function normalizeRequest(input: Record<string, unknown>) {
  const message = String(input.message || "")
    .trim()
    .slice(0, MAX_MESSAGE_LENGTH);
  const allowedContext = sanitize(input.context) as Record<string, unknown>;
  const logs = Array.isArray(input.logs)
    ? input.logs.slice(-MAX_LOGS).map((item) => {
        const rawRecord = (item || {}) as Record<string, unknown>;
        const record = (sanitize(item) || {}) as Record<string, unknown>;
        const level = ["debug", "info", "warn", "error"].includes(
          String(record.level),
        )
          ? String(record.level)
          : "info";
        const parsedTimestamp = Date.parse(String(record.timestamp || ""));
        return {
          level,
          timestamp: Number.isNaN(parsedTimestamp)
            ? new Date().toISOString()
            : new Date(parsedTimestamp).toISOString(),
          scope: clamp(record.scope || "app", 80),
          message: clamp(record.message || "unknown", MAX_LOG_MESSAGE_LENGTH),
          metadata: sanitize(record.metadata || {}),
          event_type: ["console", "network", "app"].includes(
            String(rawRecord.eventType),
          )
            ? String(rawRecord.eventType)
            : rawRecord.scope === "network"
              ? "network"
              : "console",
          request_method: clamp(rawRecord.requestMethod || "", 12) || null,
          request_url: clamp(rawRecord.requestUrl || "", 4000) || null,
          status_code:
            typeof rawRecord.statusCode === "number"
              ? Math.trunc(rawRecord.statusCode)
              : null,
          duration_ms:
            typeof rawRecord.durationMs === "number"
              ? Math.max(0, Math.trunc(rawRecord.durationMs))
              : null,
          request_headers: sanitizeCapture(rawRecord.requestHeaders || {}),
          request_payload: sanitizeCapture(rawRecord.requestPayload),
          response_headers: sanitizeCapture(rawRecord.responseHeaders || {}),
          response_body: sanitizeCapture(rawRecord.responseBody),
          console_method:
            clamp(rawRecord.consoleMethod || record.level || "", 20) || null,
          console_args: sanitizeCapture(rawRecord.consoleArgs),
          stack: clamp(rawRecord.stack || "", 4000) || null,
          source: sanitizeCapture(rawRecord.source),
        };
      })
    : [];
  return {
    trace_id: clamp(input.traceId, 120),
    user_id: isUuid(input.userId) ? input.userId : null,
    message,
    app_version: clamp(input.appVersion || "unknown", 120),
    current_commit: clamp(input.currentCommit || "unknown", 120),
    update_commit: clamp(input.updateCommit || "", 120) || null,
    platform: clamp(input.platform || "unknown", 80),
    os_version: clamp(input.osVersion || "unknown", 180),
    device: clamp(input.device || "unknown", 180),
    page: clamp(input.page || "unknown", 240),
    context: allowedContext || {},
    storage: sanitizeCapture(input.storage || {}),
    logs,
  };
}

export function clientKey(request: Request) {
  return (
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown"
  );
}

export const limits = new Map<string, { startedAt: number; count: number }>();

export function allowRequest(key: string) {
  const now = Date.now();
  const current = limits.get(key);
  if (!current || now - current.startedAt > 60_000) {
    limits.set(key, { startedAt: now, count: 1 });
    return true;
  }
  if (current.count >= 5) return false;
  current.count += 1;
  return true;
}

export function supabaseHeaders(serviceKey: string) {
  return {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    "Content-Type": "application/json",
  };
}

export { MAX_MESSAGE_LENGTH, MAX_LOGS, MAX_REQUEST_BYTES };
